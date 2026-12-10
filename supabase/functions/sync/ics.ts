// 에어비앤비가 내보내는 .ics 달력을 해석한다.

export type FeedKind = "airbnb" | "blocked";

export interface FeedEvent {
  key: string;
  kind: FeedKind;
  /** 체크인 날짜 (YYYY-MM-DD) */
  start: string;
  /** 체크아웃 날짜 (YYYY-MM-DD) */
  end: string;
}

export class FeedError extends Error {}

interface RawEvent {
  uid?: string;
  summary?: string;
  description?: string;
  url?: string;
  start?: string;
  end?: string;
  status?: string;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function toDate(value: string): string | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})(T\d{6}Z?)?$/.exec(value.trim());
  if (!m) return undefined;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== iso
    ? undefined
    : iso;
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function readEvents(text: string): RawEvent[] {
  const lines = unfold(text);
  const filled = lines.map((l) => l.trim()).filter(Boolean);
  // 끝이 잘린 응답을 정상으로 받아들이면 멀쩡한 예약이 취소로 바뀔 수 있다.
  if (filled[0] !== "BEGIN:VCALENDAR" || filled.at(-1) !== "END:VCALENDAR") {
    throw new FeedError("올바른 달력 형식이 아닙니다");
  }

  const events: RawEvent[] = [];
  let current: RawEvent | undefined;
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).split(";")[0].trim().toUpperCase();
    const value = line.slice(colon + 1).trim();

    if (name === "BEGIN" && value === "VEVENT") current = {};
    else if (name === "END" && value === "VEVENT") {
      if (current) events.push(current);
      current = undefined;
    } else if (current) {
      if (name === "UID") current.uid = value;
      else if (name === "SUMMARY") current.summary = value;
      else if (name === "DESCRIPTION") current.description = value;
      else if (name === "URL") current.url = value;
      else if (name === "STATUS") current.status = value.toUpperCase();
      else if (name === "DTSTART") current.start = value;
      else if (name === "DTEND") current.end = value;
    }
  }
  return events;
}

export function parseFeed(text: string): FeedEvent[] {
  const byKey = new Map<string, FeedEvent>();

  for (const raw of readEvents(text)) {
    if (raw.status === "CANCELLED") continue;

    const start = raw.start && toDate(raw.start);
    if (!start) throw new FeedError("날짜를 읽을 수 없는 일정이 있습니다");
    const end = raw.end ? toDate(raw.end) : nextDay(start);
    if (!end || end <= start) {
      throw new FeedError("날짜를 읽을 수 없는 일정이 있습니다");
    }

    const code = /\/reservations\/details\/([A-Za-z0-9]+)/.exec(
      `${raw.description ?? ""} ${raw.url ?? ""}`,
    )?.[1];
    const reserved = Boolean(code) || /^reserved\b/i.test(raw.summary ?? "");
    const key = code
      ? `code:${code.toUpperCase()}`
      : `uid:${raw.uid || `${start}_${end}`}`;

    // 한 예약이 여러 일정으로 나뉘어 오면 하나의 기간으로 합친다.
    const same = byKey.get(key);
    byKey.set(key, {
      key,
      kind: reserved ? "airbnb" : "blocked",
      start: same && same.start < start ? same.start : start,
      end: same && same.end > end ? same.end : end,
    });
  }
  return [...byKey.values()];
}
