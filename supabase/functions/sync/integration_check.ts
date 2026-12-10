// 로컬 Supabase에 대고 sync 함수 전체 흐름을 확인한다. 에어비앤비 응답만 가짜로 바꾼다.
// 실행: npm run test:integration (먼저 npx supabase start)
import { assert, assertEquals } from "jsr:@std/assert@1";
import { createClient } from "@supabase/supabase-js";

const API = Deno.env.get("SUPABASE_URL")!;
if (!API.startsWith("http://127.0.0.1:")) throw new Error("로컬에서만 실행합니다");
const PUB = Deno.env.get("PUBLISHABLE_KEY")!;
const TOKEN = crypto.randomUUID() + crypto.randomUUID();
Deno.env.set("SYNC_TOKEN", TOKEN);
Deno.env.set("DENO_SERVE_ADDRESS", "tcp:127.0.0.1:8099");

let feed = () => new Response("");
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  return new URL(url).hostname === "www.airbnb.com" ? Promise.resolve(feed()) : realFetch(input, init);
};
await import("./index.ts");

const ics = (rows: [string, string, string][]) => () =>
  new Response(
    ["BEGIN:VCALENDAR", ...rows.flatMap(([code, s, e]) => [
      "BEGIN:VEVENT", `DTSTART;VALUE=DATE:${s}`, `DTEND;VALUE=DATE:${e}`, `UID:${code}`,
      ...(code.startsWith("HM")
        ? ["SUMMARY:Reserved", `DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/details/${code}`]
        : ["SUMMARY:Airbnb (Not available)"]),
      "END:VEVENT",
    ]), "END:VCALENDAR"].join("\r\n"),
  );

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(API, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, opts);
const email = `check-${crypto.randomUUID()}@example.test`;
const password = crypto.randomUUID();
const { data: made, error: makeErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
if (makeErr) throw makeErr;
const userId = made.user.id;

try {
  const me = createClient(API, PUB, opts);
  const signUp = await me.auth.signUp({ email: `x-${email}`, password });
  assert(signUp.error, "가입이 막혀 있어야 한다");
  const { data: login } = await me.auth.signInWithPassword({ email, password });
  const jwt = login.session!.access_token;

  const call = async (headers: Record<string, string>) => {
    const r = await realFetch("http://127.0.0.1:8099", { method: "POST", headers });
    return { status: r.status, body: await r.json() };
  };
  const wait = () => admin.from("listings").update({ last_attempt_at: null }).eq("user_id", userId);
  const rows = async () => {
    const { data, error } = await me.from("reservations")
      .select("id, source, start_date, end_date, guest_name, status").order("start_date");
    if (error) throw error;
    return data;
  };

  assertEquals((await call({})).status, 401);
  assertEquals((await call({ authorization: "Bearer nope" })).status, 401);
  assertEquals((await call({ "x-sync-token": "wrong" })).status, 401);
  assertEquals((await call({ authorization: `Bearer ${PUB}` })).status, 401);

  const add = await me.from("listings").insert({
    name: "시험 숙소", color: "#112233", ical_url: "https://www.airbnb.com/calendar/ical/1.ics?s=x",
  });
  assertEquals(add.error, null);

  feed = ics([["HMA", "20991220", "20991223"], ["HMB", "20991225", "20991226"], ["block", "20991228", "20991229"]]);
  assertEquals((await call({ authorization: `Bearer ${jwt}` })).body, { synced: 1, failed: 0, skipped: 0 });
  let r = await rows();
  assertEquals(r.map((x) => x.source), ["airbnb", "airbnb", "blocked"]);
  assertEquals((await call({ authorization: `Bearer ${jwt}` })).body.skipped, 1, "연속 호출은 건너뛴다");

  await me.from("reservations").update({ guest_name: "김손님" }).eq("id", r[0].id);
  await wait();
  feed = ics([["HMA", "20991221", "20991224"]]);
  await call({ "x-sync-token": TOKEN });
  r = await rows();
  assertEquals(r.map((x) => [x.start_date, x.guest_name, x.status]), [
    ["2099-12-21", "김손님", "active"], ["2099-12-25", "", "cancelled"],
  ]);

  for (const bad of [() => new Response("no", { status: 429 }), () => new Response("<html>")]) {
    await wait();
    feed = bad;
    assertEquals((await call({ "x-sync-token": TOKEN })).body.failed, 1);
    assertEquals(await rows(), r, "실패해도 예약은 그대로다");
  }
  const { data: l } = await me.from("listings").select("last_error, last_success_at").single();
  assert(l!.last_error && l!.last_success_at);

  const beat = await createClient(API, PUB, opts).rpc("heartbeat");
  assertEquals(beat.error, null);
  console.log("전체 흐름 확인 완료");
} finally {
  await admin.auth.admin.deleteUser(userId);
}
Deno.exit(0);
