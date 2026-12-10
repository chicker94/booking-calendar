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

/**
 * 막대마다 숙소 이름을 쓸 자리를 정한다. 막대 안에 다 들어가지 않으면 같은 줄의 빈 곳에 쓴다.
 * 한 줄에는 한 숙소만 놓이므로 막대 옆에 써도 다른 숙소와 헷갈리지 않는다.
 * 길이는 모두 px이고 nameWidth는 막대의 이름 길이를 돌려준다. least보다 좁은 곳에는 줄여서도 쓰지 않는다.
 * 결과는 bars와 같은 순서의 { side: "in" | "right" | "left" | null, space }다.
 */
export function placeNames(bars, { column, padding, gap, least, nameWidth }) {
  const places = new Map();
  const ordered = [...bars].sort((a, b) => a.lane - b.lane || a.from - b.from);
  let taken = 0;
  ordered.forEach((bar, i) => {
    const next = ordered[i + 1];
    if (ordered[i - 1]?.lane !== bar.lane) taken = 0;
    const [left, right] = [bar.from * column, bar.to * column];
    const spots = [
      { side: "in", space: right - left - 2 * padding },
      { side: "right", space: (next?.lane === bar.lane ? next.from : 7) * column - right - 2 * gap },
      { side: "left", space: left - taken - 2 * gap },
    ];
    const width = nameWidth(bar);
    const widest = spots.reduce((a, b) => (b.space > a.space ? b : a));
    const spot = spots.find((s) => s.space >= width) ?? (widest.space >= least ? widest : { side: null, space: 0 });
    taken = right + (spot.side === "right" ? Math.min(width, spot.space) + gap : 0);
    places.set(bar, spot);
  });
  return bars.map((bar) => places.get(bar));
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

/** "F4B59F", "#fa0" 같은 입력을 "#rrggbb"로 맞춘다. 색상 코드가 아니면 null */
export function normalizeColor(input) {
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input.trim())?.[1].toLowerCase();
  if (!hex) return null;
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex}`;
}

const DARK_INK = "#1f2a2c";
const luminance = (color) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** 막대 색 위에서 더 잘 읽히는 글자색 (짙은 색 또는 흰색) */
export function inkFor(color) {
  const l = luminance(color);
  return (l + 0.05) / (luminance(DARK_INK) + 0.05) >= 1.05 / (l + 0.05) ? DARK_INK : "#ffffff";
}

/** 엑셀에서 바로 열리는 CSV. 수식으로 실행될 수 있는 값은 글자로 바꾼다. */
export function toCsv(rows) {
  const cell = (v) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
  };
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
