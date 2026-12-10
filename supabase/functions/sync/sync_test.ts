import { assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1";
import { FeedError, parseFeed } from "./ics.ts";
import { planSync, type StoredReservation, todayInSeoul } from "./merge.ts";
import { checkedUrl, fetchFeed } from "./fetch_feed.ts";

const event = (lines: string[]) =>
  ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const calendar = (...events: string[]) =>
  [
    "BEGIN:VCALENDAR",
    "PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN",
    "VERSION:2.0",
    ...events,
    "END:VCALENDAR",
    "",
  ].join("\r\n");
const booking = (code: string, start: string, end: string) =>
  event([
    `DTSTART;VALUE=DATE:${start}`,
    `DTEND;VALUE=DATE:${end}`,
    "SUMMARY:Reserved",
    `UID:${code}-uid@airbnb.com`,
    // 실제 파일처럼 긴 줄이 중간에서 접힌 경우
    "DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservati",
    ` ons/details/${code}\\nPhone Number (Last 4 Digits): 1234`,
  ]);
const stored = (over: Partial<StoredReservation>): StoredReservation => ({
  id: "r1",
  external_key: "code:HMAAA",
  source: "airbnb",
  start_date: "2026-12-20",
  end_date: "2026-12-22",
  status: "active",
  ...over,
});
const LINK = "https://www.airbnb.com/calendar/ical/123.ics?s=secret";

Deno.test("예약과 예약 불가 날짜를 구분하고 접힌 줄을 잇는다", () => {
  const feed = parseFeed(calendar(
    booking("HMABC123", "20261230", "20270102"),
    event([
      "DTSTART;VALUE=DATE:20270110",
      "DTEND;VALUE=DATE:20270111",
      "SUMMARY:Airbnb (Not available)",
      "UID:block-1@airbnb.com",
    ]),
  ));
  assertEquals(feed, [
    { key: "code:HMABC123", kind: "airbnb", start: "2026-12-30", end: "2027-01-02" },
    { key: "uid:block-1@airbnb.com", kind: "blocked", start: "2027-01-10", end: "2027-01-11" },
  ]);
});

Deno.test("전화번호 뒤 4자리는 결과에 남지 않는다", () => {
  const feed = parseFeed(calendar(booking("HMABC123", "20261230", "20270102")));
  assertEquals(JSON.stringify(feed).includes("1234"), false);
});

Deno.test("종료일이 없으면 1박으로 본다", () => {
  const feed = parseFeed(calendar(
    event(["DTSTART;VALUE=DATE:20261231", "SUMMARY:Reserved", "UID:a"]),
  ));
  assertEquals(feed[0].end, "2027-01-01");
});

Deno.test("빈 달력은 정상, 달력이 아니거나 잘렸거나 날짜가 틀리면 오류", () => {
  assertEquals(parseFeed(calendar()), []);
  const full = calendar(booking("HMABC123", "20261230", "20270102"));
  for (
    const bad of [
      "",
      "<html>blocked</html>",
      full.slice(0, -20),
      calendar(booking("HMX", "20261332", "20270102")),
      calendar(booking("HMX", "20261230", "20261230")),
    ]
  ) {
    assertThrows(() => parseFeed(bad), FeedError);
  }
});

Deno.test("새 예약과 날짜 변경만 저장 대상이 된다", () => {
  const feed = parseFeed(calendar(
    booking("HMAAA", "20261220", "20261222"),
    booking("HMBBB", "20261224", "20261227"),
    booking("HMCCC", "20261228", "20261229"),
  ));
  const plan = planSync(
    [
      stored({}),
      stored({ id: "r2", external_key: "code:HMBBB", start_date: "2026-12-24", end_date: "2026-12-26" }),
    ],
    feed,
    "2026-12-10",
  );
  assertEquals(plan.upserts.map((e) => e.key), ["code:HMBBB", "code:HMCCC"]);
  assertEquals(plan.cancelIds, []);
});

Deno.test("사라진 예약은 앞으로의 것만 취소하고 지난 기록은 남긴다", () => {
  const plan = planSync(
    [
      stored({ id: "future" }),
      stored({ id: "today", external_key: "k2", start_date: "2026-12-10", end_date: "2026-12-12" }),
      stored({ id: "staying", external_key: "k3", start_date: "2026-12-09", end_date: "2026-12-12" }),
      stored({ id: "past", external_key: "k4", start_date: "2026-11-01", end_date: "2026-11-03" }),
      stored({ id: "already", external_key: "k5", status: "cancelled" }),
      stored({ id: "block", external_key: "k6", source: "blocked" }),
    ],
    [],
    "2026-12-10",
  );
  assertEquals(plan.cancelIds, ["future", "today"]);
  assertEquals(plan.deleteIds, ["block"]);
});

Deno.test("취소됐던 예약이 다시 나타나면 되살린다", () => {
  const feed = parseFeed(calendar(booking("HMAAA", "20261220", "20261222")));
  const plan = planSync([stored({ status: "cancelled" })], feed, "2026-12-10");
  assertEquals(plan.upserts.length, 1);
});

Deno.test("오늘 날짜는 한국 시간 기준이다", () => {
  assertEquals(todayInSeoul(new Date("2026-12-31T15:00:00Z")), "2027-01-01");
});

Deno.test("에어비앤비 달력 주소만 허용한다", () => {
  assertEquals(checkedUrl(LINK).hostname, "www.airbnb.com");
  checkedUrl("https://www.airbnb.co.kr/calendar/ical/123.ics?s=a&locale=ko");
  for (
    const bad of [
      "http://www.airbnb.com/calendar/ical/1.ics",
      "https://www.airbnb.com.evil.com/calendar/ical/1.ics",
      "https://evil.com/calendar/ical/1.ics",
      "https://www.airbnb.com@evil.com/calendar/ical/1.ics",
      "https://www.airbnb.com:8443/calendar/ical/1.ics",
      "https://www.airbnb.com/rooms/1",
      "https://169.254.169.254/calendar/ical/1.ics",
      "hello",
    ]
  ) {
    assertThrows(() => checkedUrl(bad), FeedError);
  }
});

Deno.test("다른 곳으로의 이동, 오류 응답, 큰 파일을 막고 링크를 노출하지 않는다", async () => {
  const reply = (res: () => Response) => (() => Promise.resolve(res())) as typeof fetch;
  const cases = [
    reply(() => new Response(null, { status: 302, headers: { location: "https://evil.com/x" } })),
    reply(() => new Response(null, { status: 302, headers: { location: LINK } })),
    reply(() => new Response("no", { status: 403 })),
    reply(() => new Response(new Uint8Array(3 * 1024 * 1024))),
    (() => Promise.reject(new TypeError(`failed ${LINK}`))) as typeof fetch,
  ];
  for (const f of cases) {
    const err = await assertRejects(() => fetchFeed(LINK, f), FeedError);
    assertEquals(err.message.includes("secret"), false);
  }
  assertEquals(await fetchFeed(LINK, reply(() => new Response("ok"))), "ok");
});
