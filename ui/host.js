// 웹과 갤럭시 앱의 차이를 감춘다.
// 웹: supabase-js가 로그인 상태를 관리한다.
// 앱: 네이티브가 로그인 상태를 암호화해 보관하고, 화면은 짧게 쓰는 토큰만 받는다.
import { PUBLISHABLE_KEY, SUPABASE_URL } from "./config.js";

const native = window.NativeHost;

function bridge() {
  let next = 1;
  const waiting = new Map();
  native.onmessage = (event) => {
    const { id, ok, value } = JSON.parse(event.data);
    const job = waiting.get(id);
    waiting.delete(id);
    if (ok) job?.resolve(value);
    else job?.reject(new Error(value));
  };
  return (op, args = {}) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      native.postMessage(JSON.stringify({ id, op, ...args }));
    });
}

function webHost() {
  const db = window.supabase.createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { detectSessionInUrl: false },
  });
  return {
    db,
    isApp: false,
    async signedIn() {
      const { data } = await db.auth.getSession();
      return Boolean(data.session);
    },
    async login(email, password) {
      const { error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.code === "invalid_credentials" ? "credentials" : "network");
    },
    logout: () => db.auth.signOut({ scope: "local" }),
    changed() {},
    themeChanged() {},
  };
}

function appHost() {
  const call = bridge();
  const db = window.supabase.createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    accessToken: () => call("token"),
  });
  return {
    db,
    isApp: true,
    signedIn: () => call("signedIn"),
    login: (email, password) => call("login", { email, password }),
    logout: () => call("logout"),
    /** 예약이 바뀌었으니 위젯을 다시 그리라고 알린다. */
    changed: () => void call("changed").catch(() => {}),
    /** 상태 표시줄과 위젯도 같은 테마로 맞춘다. */
    themeChanged: (theme) => void call("theme", { theme }).catch(() => {}),
  };
}

export const host = native ? appHost() : webHost();
