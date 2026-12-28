// 여기어때 예약 확정 메일을 읽는 구글 Apps Script를 만든다.
// 아래 함수들은 여기서 시험하고, 글자 그대로 스크립트에 넣는다. 그래서 바깥 값을 쓰지 않는다.

/** 예약 확정 메일의 HTML에서 예약을 읽는다. 하나라도 어긋나면 null (잘못 등록하느니 사람에게 알린다) */
export function parseBooking(html) {
  const lines = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const text = lines.join(" ");
  const code = /예약번호 ?: ?([A-Za-z0-9]{8,40})(?= |$)/.exec(text)?.[1];
  const place = /제휴점명 ?: ?(.+?) 예약번호/.exec(text)?.[1];

  const checkIn = lines.indexOf("체크인");
  const roomHead = lines.indexOf("객실명");
  if (!code || !place || checkIn < 0 || roomHead < checkIn) return null;

  const stay = lines.slice(checkIn, roomHead);
  const dates = stay.join(" ").match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  const nights = stay.findIndex((line) => /^\d+박$/.test(line));
  if (dates.length !== 2 || nights < 0) return null;
  const [start, end] = dates;
  if ((Date.parse(end) - Date.parse(start)) / 86400000 !== parseInt(stay[nights], 10)) return null;

  // 객실이 여러 개인 메일은 아직 본 적이 없어 자동으로 처리하지 않는다.
  const after = lines.slice(roomHead + 1);
  const tail = after.indexOf("객실 추가 정보");
  const rooms = after.slice(0, tail).filter((line) => !line.startsWith("잔여 객실"));
  if (tail < 0 || rooms.length !== 1) return null;

  const guest = stay[nights + 1] ?? "";
  return { code, place, room: rooms[0], start, end, guest: /^[-\d]*$/.test(guest) ? "" : guest };
}

/** Gmail API의 메일 본문에서 HTML을 꺼낸다. */
function htmlOf(part) {
  const data = part.body?.data;
  if (part.mimeType === "text/html" && data?.length) {
    // Apps Script는 이미 풀린 바이트 배열로 주기도 한다.
    const bytes = typeof data === "string" ? Utilities.base64DecodeWebSafe(data) : data;
    return Utilities.newBlob(bytes).getDataAsString("UTF-8");
  }
  for (const child of part.parts ?? []) {
    const html = htmlOf(child);
    if (html) return html;
  }
  return "";
}

function checkMail() {
  const items = [];
  const attention = [];
  const query = `from:${SENDER} subject:예약 newer_than:60d`;
  const found = Gmail.Users.Messages.list("me", { q: query, maxResults: 100 }).messages ?? [];
  for (const { id } of found) {
    const mail = Gmail.Users.Messages.get("me", id, { format: "full" });
    const header = (name) => mail.payload.headers.find((h) => h.name.toLowerCase() === name)?.value ?? "";
    if (!header("from").toLowerCase().includes(`<${SENDER}>`) && header("from").toLowerCase() !== SENDER) continue;
    const subject = header("subject");
    const cancelled = /예약 취소 안내\(.*, ?([A-Za-z0-9]{8,40})\)$/.exec(subject)?.[1];
    const confirmed = subject.includes("예약 확정") && !subject.includes("취소");
    const booking = confirmed ? parseBooking(htmlOf(mail.payload)) : null;
    if (cancelled) items.push({ code: cancelled, cancelled: true });
    if (booking) items.push(booking);
    // 읽지 못한 메일과, 달력에 없는 예약의 취소 메일은 사흘 동안 안내한다. 처리한 취소는 서버가 뺀다.
    else if (Date.now() - Number(mail.internalDate) < 3 * 86400000) attention.push(subject);
  }
  const response = UrlFetchApp.fetch(`${SERVER}/rest/v1/rpc/import_yeogi`, {
    method: "post",
    contentType: "application/json",
    headers: { apikey: PUBLIC_KEY },
    payload: JSON.stringify({ key: CALENDAR_KEY, items, attention }),
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 200) throw new Error(`달력에 보내지 못했습니다 (${response.getResponseCode()})`);
  console.log(`메일 ${found.length}통 확인, 예약과 취소 ${items.length}건 전달, 새로 등록 ${JSON.parse(response.getContentText()).added}건`);
}

/** 처음 한 번만 실행한다. 바로 확인하고, 이후 1시간마다 확인하게 한다. */
function start() {
  checkMail();
  for (const trigger of ScriptApp.getProjectTriggers()) ScriptApp.deleteTrigger(trigger);
  ScriptApp.newTrigger("checkMail").timeBased().everyHours(1).create();
  console.log("연결했습니다. 이제 1시간마다 자동으로 확인합니다.");
}

export function scriptCode({ server, publicKey, calendarKey }) {
  const constants = { SERVER: server, PUBLIC_KEY: publicKey, CALENDAR_KEY: calendarKey, SENDER: "noreply@yeogi.com" };
  return [
    "// 예약 달력: 여기어때 예약 메일을 달력에 등록한다.",
    "// CALENDAR_KEY를 아는 사람은 달력에 예약을 넣을 수 있으니 공유하지 마세요.",
    ...Object.entries(constants).map(([name, value]) => `const ${name} = ${JSON.stringify(value)};`),
    "", start, "", checkMail, "", htmlOf, "", parseBooking, "",
  ].join("\n");
}

/** 메일 읽기, 이 달력 서버로 보내기, 시간 예약만 허용한다. 메일을 보내거나 지울 수 없다. */
export function scriptManifest({ server }) {
  return JSON.stringify({
    timeZone: "Asia/Seoul",
    runtimeVersion: "V8",
    exceptionLogging: "STACKDRIVER",
    dependencies: { enabledAdvancedServices: [{ userSymbol: "Gmail", serviceId: "gmail", version: "v1" }] },
    oauthScopes: [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/script.external_request",
      "https://www.googleapis.com/auth/script.scriptapp",
    ],
    urlFetchWhitelist: [`${server}/`],
  }, null, 2);
}
