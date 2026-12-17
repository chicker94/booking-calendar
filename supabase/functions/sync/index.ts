// 숙소별 에어비앤비 달력을 읽어 예약 테이블에 반영한다.
// 호출 방법은 둘뿐이다: 예약 작업(x-sync-token) 또는 로그인한 사용자(Bearer 토큰).
import { createClient } from "@supabase/supabase-js";
import { fetchFeed } from "./fetch_feed.ts";
import { FeedError, parseFeed } from "./ics.ts";
import { planSync, type StoredReservation, todayInSeoul } from "./merge.ts";

const MIN_INTERVAL_MS = 60_000;
const CORS = {
  // 쿠키가 아닌 Bearer 토큰으로만 인증하므로 출처를 제한하지 않아도 된다.
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};

function secretKey(): string {
  const named = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = named ? JSON.parse(named).default : undefined;
  const found = key ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!found) throw new Error("서버 키가 없습니다");
  return found;
}

const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

interface Listing {
  id: string;
  user_id: string;
  ical_url: string;
  last_attempt_at: string | null;
}

async function sameToken(given: string, expected: string): Promise<boolean> {
  const digest = async (s: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** 전체 동기화면 "all", 한 사용자면 그 id, 권한이 없으면 null */
async function caller(req: Request): Promise<string | null> {
  const token = req.headers.get("x-sync-token");
  if (token) {
    const expected = Deno.env.get("SYNC_TOKEN");
    return expected && expected.length >= 32 && await sameToken(token, expected) ? "all" : null;
  }
  const jwt = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!jwt) return null;
  const { data, error } = await admin.auth.getUser(jwt);
  return error ? null : data.user.id;
}

function check(result: { error: { message: string } | null }) {
  if (result.error) throw new Error(result.error.message);
}

async function applyFeed(listing: Listing) {
  const feed = parseFeed(await fetchFeed(listing.ical_url));
  const { data, error } = await admin.from("reservations")
    .select("id, external_key, source, start_date, end_date, status")
    .eq("listing_id", listing.id).in("source", ["airbnb", "blocked"]);
  if (error) throw new Error(error.message);

  const plan = planSync(data as StoredReservation[], feed, todayInSeoul());
  if (plan.upserts.length) {
    // 이름과 메모 열은 일부러 보내지 않는다. 그래야 직접 적은 내용이 보존된다.
    check(
      await admin.from("reservations").upsert(
        plan.upserts.map((e) => ({
          user_id: listing.user_id,
          listing_id: listing.id,
          external_key: e.key,
          source: e.kind,
          start_date: e.start,
          end_date: e.end,
          status: "active",
        })),
        { onConflict: "listing_id,external_key" },
      ),
    );
  }
  if (plan.cancelIds.length) {
    check(await admin.from("reservations").update({ status: "cancelled" }).in("id", plan.cancelIds));
  }
  if (plan.deleteIds.length) {
    check(await admin.from("reservations").delete().in("id", plan.deleteIds));
  }
}

async function syncListing(listing: Listing): Promise<boolean> {
  const now = new Date().toISOString();
  let message: string | null = null;
  try {
    await applyFeed(listing);
  } catch (e) {
    message = e instanceof FeedError ? e.message : "예약을 저장하지 못했습니다";
    console.error(`listing ${listing.id}: ${(e as Error).message}`);
  }
  check(
    await admin.from("listings").update({
      last_attempt_at: now,
      last_error: message,
      ...(message ? {} : { last_success_at: now }),
    }).eq("id", listing.id),
  );
  return message === null;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: CORS });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const who = await caller(req);
    if (!who) return json({ error: "unauthorized" }, 401);

    let query = admin.from("listings")
      .select("id, user_id, ical_url, last_attempt_at").not("ical_url", "is", null);
    if (who !== "all") query = query.eq("user_id", who);
    const { data, error } = await query;
    if (error) throw new Error(error.message);

    const due = (data as Listing[]).filter((l) =>
      !l.last_attempt_at || Date.now() - Date.parse(l.last_attempt_at) >= MIN_INTERVAL_MS
    );
    const results = await Promise.all(due.map(syncListing));
    return json({
      synced: results.filter(Boolean).length,
      failed: results.filter((ok) => !ok).length,
      skipped: data.length - due.length,
    });
  } catch (e) {
    console.error((e as Error).message);
    return json({ error: "server" }, 500);
  }
});
