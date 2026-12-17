// 공용 화면을 배포용 폴더로 만든다.
// 사용: node scripts/build-ui.mjs <출력 폴더> [설정 파일]
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname ?? new URL("..", import.meta.url).pathname, import.meta.dirname ? ".." : ".");
const [out, configPath = join(root, "supabase-public.json")] = process.argv.slice(2);
if (!out) throw new Error("출력 폴더를 적어 주세요");

const { supabaseUrl, publishableKey } = JSON.parse(await readFile(configPath, "utf8"));
const url = new URL(supabaseUrl);
const local = ["127.0.0.1", "10.0.2.2"].includes(url.hostname);
if (url.origin !== supabaseUrl || (url.protocol !== "https:" && !local)) throw new Error("supabaseUrl이 올바르지 않습니다");
// 관리자 키가 실수로 화면에 들어가는 일을 막는다.
if (!/^sb_publishable_[\w-]+$/.test(publishableKey)) throw new Error("공개용(publishable) 키만 쓸 수 있습니다");

const target = resolve(out);
await rm(target, { recursive: true, force: true });
await mkdir(join(target, "vendor"), { recursive: true });
for (const f of ["style.css", "app.js", "calendar.js", "host.js", "theme.js", "yeogi-mail.js", "icon.svg", "manifest.webmanifest"]) {
  await cp(join(root, "ui", f), join(target, f));
}
const html = await readFile(join(root, "ui/index.html"), "utf8");
await writeFile(join(target, "index.html"), html.replace("__SUPABASE_URL__", supabaseUrl));
await writeFile(
  join(target, "config.js"),
  `export const SUPABASE_URL = ${JSON.stringify(supabaseUrl)};\nexport const PUBLISHABLE_KEY = ${JSON.stringify(publishableKey)};\n`,
);
await cp(join(root, "node_modules/@supabase/supabase-js/dist/umd/supabase.js"), join(target, "vendor/supabase.js"));
console.log(`화면 생성: ${target}`);
