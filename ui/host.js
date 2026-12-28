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
    async email() {
      const { data } = await db.auth.getSession();
      return data.session?.user.email ?? "";
    },
    async setPassword(password, current_password) {
      const { error } = await db.auth.updateUser({ password, current_password });
      if (error) throw error;
    },
    /** 초기화 메일의 링크로 비밀번호만 바꾼다. 이 브라우저의 로그인 상태와 섞이지 않게 따로 연결한다. */
    async recover(access_token, refresh_token) {
      const once = window.supabase.createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
        auth: { detectSessionInUrl: false, persistSession: false, autoRefreshToken: false, storageKey: "recovery" },
      });
      const { data, error } = await once.auth.setSession({ access_token, refresh_token });
      if (error) throw error;
      return {
        email: data.user.email,
        async setPassword(password) {
          const { error } = await once.auth.updateUser({ password });
          if (error) throw error;
          await once.auth.signOut({ scope: "local" }).catch(() => {});
        },
      };
    },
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
