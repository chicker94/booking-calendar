// 저장된 예약과 새로 받은 달력을 비교해 무엇을 바꿀지 정한다.
import type { FeedEvent, FeedKind } from "./ics.ts";

export interface StoredReservation {
  id: string;
  external_key: string;
  source: FeedKind;
  start_date: string;
  end_date: string;
  status: "active" | "cancelled";
}

export interface SyncPlan {
  /** 새로 추가하거나 날짜, 상태를 갱신할 예약. 이름과 메모는 건드리지 않는다. */
  upserts: FeedEvent[];
  /** 취소됨으로 바꿀 예약 id */
  cancelIds: string[];
  /** 지울 예약 불가 날짜 id */
  deleteIds: string[];
}

export function planSync(
  stored: StoredReservation[],
  feed: FeedEvent[],
  today: string,
): SyncPlan {
  const storedByKey = new Map(stored.map((r) => [r.external_key, r]));
  const feedKeys = new Set(feed.map((e) => e.key));

  const upserts = feed.filter((e) => {
    const old = storedByKey.get(e.key);
    return !old || old.status !== "active" || old.source !== e.kind ||
      old.start_date !== e.start || old.end_date !== e.end;
  });

  const cancelIds: string[] = [];
  const deleteIds: string[] = [];
  for (const r of stored) {
    if (feedKeys.has(r.external_key)) continue;
    if (r.source === "blocked") {
      deleteIds.push(r.id);
    } else if (r.status === "active" && r.start_date >= today) {
      // 이미 체크인했거나 지난 예약은 달력에서 빠져도 기록으로 남긴다.
      cancelIds.push(r.id);
    }
  }
  return { upserts, cancelIds, deleteIds };
}

export function todayInSeoul(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" })
    .format(now);
}
