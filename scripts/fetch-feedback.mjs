// 새 의견 가져오기(2026-11-25): 매일 아침 자동 확인 작업이 실행한다. 사람이 직접 실행해도 된다.
//   node scripts/fetch-feedback.mjs
// 1) 운영 서버에 새 의견이 몇 개인지 묻는다(의견 전용 열쇠 사용, webservice/lib/feedbacktoken.mjs).
// 2) 있으면 새 의견 꾸러미를 feedback-inbox/auto-날짜-시각.zip 으로 받고 scripts/feedback-inbox.mjs 로 푼다.
// 마지막 줄은 항상 NEW_NOTES=<가져온 의견 수> (자동 작업이 읽는다). 실패하면 한국어 안내 후 종료 코드 1.
// 설정(보통은 건드릴 필요 없음): FEEDBACK_URL(서버 주소), FEEDBACK_TOKEN 또는 FEEDBACK_TOKEN_FILE(열쇠), FEEDBACK_INBOX(받을 폴더)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = (process.env.FEEDBACK_URL || "https://nesdc-poll-review-production.up.railway.app").replace(/\/+$/, "");
const inbox = process.env.FEEDBACK_INBOX || join(root, "feedback-inbox");
const tokenFile = process.env.FEEDBACK_TOKEN_FILE || join(root, "feedback-inbox", ".token");

function fail(message) { console.error(message); process.exit(1); }

let token = (process.env.FEEDBACK_TOKEN || "").trim();
if (!token) token = (await readFile(tokenFile, "utf8").catch(() => "")).trim();
if (!token) fail(`의견 전용 열쇠가 없습니다(${tokenFile}). Claude에게 "의견 자동 확인 열쇠를 다시 만들어 줘"라고 요청하세요.`);

async function call(path, init = {}) {
  try {
    return await fetch(server + path, { ...init, redirect: "manual", signal: AbortSignal.timeout(120000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers } });
  } catch (error) {
    fail(`서버(${server})에 연결하지 못했습니다. 인터넷 연결을 확인하세요. (${error.cause?.code || error.message})`);
  }
}
const keyProblem = response => response.status === 401 || response.status === 302 || response.status === 303
  || (response.headers.get("content-type") || "").includes("text/html");

const counts = await call("/api/notes/counts");
if (keyProblem(counts)) fail("서버가 의견 전용 열쇠를 받아 주지 않았습니다. 열쇠가 바뀌었거나 서버에 아직 배포되지 않았을 수 있습니다.");
if (!counts.ok) fail(`새 의견 수를 확인하지 못했습니다(서버 응답 ${counts.status}).`);
const { fresh = 0 } = await counts.json();
if (!fresh) {
  console.log("새 의견이 없습니다.");
  console.log("NEW_NOTES=0");
  process.exit(0);
}

const bundle = await call("/api/feedback-bundle", { method: "POST", body: JSON.stringify({ scope: "new" }) });
if (keyProblem(bundle)) fail("서버가 의견 전용 열쇠를 받아 주지 않았습니다.");
if (bundle.status === 404) { console.log("새 의견이 없습니다."); console.log("NEW_NOTES=0"); process.exit(0); }
if (!bundle.ok) fail(`새 의견 꾸러미를 받지 못했습니다(서버 응답 ${bundle.status}).`);
const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(/[-: ]/g, "").replace(/^(\d{8})(\d{6})$/, "$1-$2");
await mkdir(inbox, { recursive: true });
const zipPath = join(inbox, `auto-${stamp}.zip`);
await writeFile(zipPath, Buffer.from(await bundle.arrayBuffer()));
console.log(`새 의견 ${fresh}개를 받았습니다: ${zipPath}`);

const unpack = spawnSync(process.execPath, [join(root, "scripts", "feedback-inbox.mjs")], { env: { ...process.env, FEEDBACK_INBOX: inbox }, encoding: "utf8" });
process.stdout.write(unpack.stdout || "");
if (unpack.status !== 0) fail(`꾸러미를 풀지 못했습니다: ${unpack.stderr || unpack.stdout}`);
console.log(`NEW_NOTES=${fresh}`);
