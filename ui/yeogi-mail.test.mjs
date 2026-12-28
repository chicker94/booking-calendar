import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { parseBooking, scriptCode, scriptManifest } from "./yeogi-mail.js";

// 실제 메일과 같은 칸 구성에 지어낸 값을 넣었다.
const cells = (...values) => values.map((v) => `<td style="x">\r\n  <p>${v}</p></td>`).join("");
const mail = ({ start = "2026-12-28", end = "2026-12-29", nights = 1, guest = "홍길동", rooms = ["로즈마리"], code = "26121700000001YE1" } = {}) => `
<html><head><title>&nbsp;</title><style>td { x: y }</style></head><body><!-- 예약번호 : 0000000000 --><table>
<tr>${cells("예약 확정")}</tr>
<tr>${cells(`제휴점명 : <b>숲속 &amp; 펜션</b>`)}</tr><tr>${cells(`예약번호 : <b>${code}</b>`)}</tr>
<tr>${cells("결제일 : <b>2026-12-17 (목) 09:01:08</b>", "예약 내역")}</tr>
<tr>${cells("체크인", "체크아웃", "투숙기간", "고객명", "연락처", "외부연동시스템")}</tr>
<tr>${cells(`${start} (월)<br>15:00`, `${end} (화)<br>11:00`, `${nights}박`, guest, "05020000000", "-")}</tr>
<tr>${cells("객실 정보", "객실명")}</tr>${rooms.map((r) => `<tr>${cells(r, "잔여 객실 0개")}</tr>`).join("")}
<tr>${cells("객실 추가 정보", "-", "추가 옵션", "-")}</tr></table></body></html>`;

const booking = { code: "26121700000001YE1", place: "숲속 & 펜션", room: "로즈마리", start: "2026-12-28", end: "2026-12-29", guest: "홍길동" };

test("예약 확정 메일을 읽는다. 전화번호와 금액은 꺼내지 않는다", () => {
  assert.deepEqual(parseBooking(mail()), booking);
  assert.equal(parseBooking(mail({ start: "2026-12-30", end: "2027-01-02", nights: 3 })).end, "2027-01-02");
  assert.equal(parseBooking(mail({ guest: "-" })).guest, "");
});

test("어긋나는 메일은 등록하지 않는다", () => {
  assert.equal(parseBooking(mail({ nights: 2 })), null);
  assert.equal(parseBooking(mail({ rooms: ["로즈마리", "라벤더"] })), null);
  assert.equal(parseBooking("<p>예약 취소</p>"), null);
});

/** 만들어진 스크립트를 가짜 구글 서비스 위에서 그대로 실행한다. */
function run(mails, { status = 200, bytes = false } = {}) {
  const sent = [];
  const triggers = ["old"];
  const encode = (html) => bytes ? [...Buffer.from(html)] : Buffer.from(html).toString("base64url");
  const context = vm.createContext({
    console: { log() {} },
    Gmail: { Users: { Messages: {
      list: (_, options) => (sent.query = options.q, mails.length ? { messages: mails.map((_, id) => ({ id })) } : {}),
      get: (_, id) => ({
        internalDate: String(Date.now() - (mails[id].days ?? 0) * 86400000),
        payload: {
          mimeType: "multipart/alternative", body: {},
          headers: [{ name: "From", value: mails[id].from ?? "여기어때 <noreply@yeogi.com>" }, { name: "Subject", value: mails[id].subject }],
          parts: [{ mimeType: "text/plain", body: { data: encode("글") } }, { mimeType: "text/html", body: { data: encode(mails[id].html ?? "") } }],
        },
      }),
    } } },
    Utilities: {
      base64DecodeWebSafe: (s) => [...Buffer.from(s, "base64url")],
      newBlob: (b) => ({ getDataAsString: () => Buffer.from(b).toString("utf8") }),
    },
    UrlFetchApp: { fetch: (url, options) => {
      sent.push({ url, headers: options.headers, ...JSON.parse(options.payload) });
      return { getResponseCode: () => status, getContentText: () => '{"added":1}' };
    } },
    ScriptApp: {
      getProjectTriggers: () => [...triggers],
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (name) => ({ timeBased: () => ({ everyHours: (n) => ({ create: () => triggers.push(`${name}:${n}`) }) }) }),
    },
  });
  vm.runInContext(scriptCode({ server: "https://x.supabase.co", publicKey: "pk", calendarKey: "k" }), context);
  vm.runInContext("start()", context);
  return { sent, triggers };
}

test("만들어진 스크립트가 예약은 보내고 처리 못 한 메일은 알린다", () => {
  for (const bytes of [false, true]) {
    const { sent, triggers } = run([
      { subject: "[여기어때] 예약 확정 안내(2026.12.28, X)", html: mail() },
      { subject: "[여기어때] 예약 취소 안내(2026.12.28, 26121700000009YE1)", html: mail() },
      { subject: "[여기어때] 예약 취소 안내(2026.12.01, 26120100000008YE1)", days: 27 },
      { subject: "[여기어때] 예약 취소 안내", html: mail() },
      { subject: "[여기어때] 예약 확정 취소 안내", html: mail() },
      { subject: "[여기어때] 예약 확정 안내", html: "양식이 바뀜" },
      { subject: "[여기어때] 예약 취소 안내(오래됨)", days: 4 },
      { subject: "[여기어때] 예약 확정 안내", html: mail(), from: '"noreply@yeogi.com" <fake@evil.test>' },
    ], { bytes });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, "https://x.supabase.co/rest/v1/rpc/import_yeogi");
    assert.deepEqual(sent[0].items, [booking, { code: "26121700000009YE1", cancelled: true }, { code: "26120100000008YE1", cancelled: true }]);
    assert.deepEqual(sent[0].attention, ["[여기어때] 예약 취소 안내(2026.12.28, 26121700000009YE1)", "[여기어때] 예약 취소 안내", "[여기어때] 예약 확정 취소 안내", "[여기어때] 예약 확정 안내"]);
    assert.match(sent.query, /^from:noreply@yeogi\.com /);
    assert.deepEqual(triggers, ["checkMail:1"]);
  }
});

test("메일이 없어도 확인 기록을 남기고, 서버가 거부하면 실패로 끝난다", () => {
  assert.deepEqual(run([]).sent[0].items, []);
  assert.throws(() => run([], { status: 403 }), /403/);
});

test("메일은 읽기 권한만, 전송은 달력 서버로만 허용한다", () => {
  const manifest = JSON.parse(scriptManifest({ server: "https://x.supabase.co" }));
  assert.deepEqual(manifest.oauthScopes.filter((s) => s.includes("gmail") || s.includes("mail.google")), ["https://www.googleapis.com/auth/gmail.readonly"]);
  assert.deepEqual(manifest.urlFetchWhitelist, ["https://x.supabase.co/"]);
});
