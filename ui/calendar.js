// 날짜 계산과 달력 배치. 화면과 무관한 순수 함수만 둔다.
const DAY = 86_400_000;
const ms = (date) => Date.parse(`${date}T00:00:00Z`);

export const addDays = (date, n) => new Date(ms(date) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
export const monthOf = (date) => date.slice(0, 7);
export const addMonths = (month, n) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
export const todayInSeoul = (now = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(now);

/** 일요일부터 시작하는 주 목록. 각 주는 날짜 7개다. */
export function monthWeeks(month) {
  const first = `${month}-01`;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  let day = addDays(first, -new Date(ms(first)).getUTCDay());
  const weeks = [];
  while (day <= last) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)));
    day = addDays(day, 7);
  }
  return weeks;
}

/**
 * 한 주에 그릴 막대를 정한다. 체크인 날의 가운데에서 체크아웃 날의 가운데까지 잇기 때문에
 * 같은 날 나가고 들어오는 예약이 한 줄에 나란히 놓인다.
 * from, to는 칸 단위(0~7), lane은 위에서부터의 줄 번호다.
 */
export function weekBars(week, reservations, listingIds) {
  const bars = [];
  let base = 0;
  for (const listingId of listingIds) {
    const laneEnds = [];
    const mine = reservations
      .filter((r) => r.listing_id === listingId && r.start_date <= week[6] && r.end_date >= week[0])
      .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.end_date.localeCompare(b.end_date));
    for (const r of mine) {
      const start = daysBetween(week[0], r.start_date) + 0.5;
      const end = daysBetween(week[0], r.end_date) + 0.5;
      let lane = laneEnds.findIndex((e) => e <= start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = end;
      bars.push({
        reservation: r,
        lane: base + lane,
        from: Math.max(0, start),
        to: Math.min(7, end),
        opensHere: start >= 0,
        closesHere: end <= 7,
      });
    }
    base += laneEnds.length;
  }
  return { bars, lanes: base };
}

/** 그날 체크인, 체크아웃, 숙박 중인 예약 */
export function dayEntries(date, reservations) {
  const kind = (r) =>
    r.end_date === date ? "out" : r.start_date === date ? "in" : r.start_date < date && date < r.end_date ? "stay" : null;
  const order = { out: 0, in: 1, stay: 2 };
  return reservations
    .map((reservation) => ({ reservation, kind: kind(reservation) }))
    .filter((e) => e.kind)
    .sort((a, b) => order[a.kind] - order[b.kind]);
}

/** 엑셀에서 바로 열리는 CSV. 수식으로 실행될 수 있는 값은 글자로 바꾼다. */
export function toCsv(rows) {
  const cell = (v) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
  };
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
