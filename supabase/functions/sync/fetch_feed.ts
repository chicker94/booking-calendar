// 에어비앤비 달력 주소만 안전하게 읽는다.
import { FeedError } from "./ics.ts";

const HOSTS = new Set(
  [
    "com", "co.kr", "jp", "ca", "co.uk", "com.au", "co.in", "co.nz", "ie",
    "de", "fr", "es", "it", "nl", "com.sg", "com.hk", "com.tw",
  ].flatMap((tld) => [`airbnb.${tld}`, `www.airbnb.${tld}`]),
);
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 2;

export function checkedUrl(value: string, base?: string): URL {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    throw new FeedError("달력 링크가 올바르지 않습니다");
  }
  const ok = url.protocol === "https:" && url.port === "" &&
    url.username === "" && url.password === "" &&
    HOSTS.has(url.hostname) &&
    /^\/calendar\/ical\/[^/]+\.ics$/.test(url.pathname);
  if (!ok) throw new FeedError("에어비앤비 달력 링크가 아닙니다");
  return url;
}

async function readLimited(res: Response): Promise<string> {
  if (!res.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new FeedError("달력 파일이 너무 큽니다");
    chunks.push(chunk);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export async function fetchFeed(
  link: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  let url = checkedUrl(link);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetcher(url, {
        redirect: "manual",
        signal,
        headers: { accept: "text/calendar" },
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        url = checkedUrl(res.headers.get("location") ?? "", url.href);
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new FeedError(`에어비앤비 응답 오류 (${res.status})`);
      }
      return await readLimited(res);
    }
    throw new FeedError("달력 링크가 계속 다른 곳으로 이동합니다");
  } catch (e) {
    if (e instanceof FeedError) throw e;
    // 원래 오류 문구에는 비밀 링크가 들어 있을 수 있어 그대로 남기지 않는다.
    throw new FeedError("에어비앤비에 연결하지 못했습니다");
  }
}
