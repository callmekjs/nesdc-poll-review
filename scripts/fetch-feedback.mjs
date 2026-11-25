// 새 의견 가져오기(2026-11-25): 매일 아침 자동 확인 작업이 실행한다. 사람이 직접 실행해도 된다.
//   node scripts/fetch-feedback.mjs
// 1) 운영 서버에 새 의견이 몇 개인지 묻는다(의견 전용 열쇠 사용, webservice/lib/feedbacktoken.mjs).
// 2) 있으면 새 의견 꾸러미를 feedback-inbox/auto-날짜-시각.zip 으로 받고 scripts/feedback-inbox.mjs 로 푼다.
// 로컬에 저장하고 검증한 의견만 서버에 수신 확인한다. 중단되면 다음 실행에서 이어받는다.
// 설정(보통은 건드릴 필요 없음): FEEDBACK_URL(서버 주소), FEEDBACK_TOKEN 또는 FEEDBACK_TOKEN_FILE(열쇠), FEEDBACK_INBOX(받을 폴더)
import { readFile, writeFile, mkdir, readdir, rename, stat } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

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

const pendingName = /^auto-\d{8}-\d{6}-[0-9a-f]{8}\.zip$/;
const exists = path => stat(path).then(() => true, error => {
  if (error.code !== "ENOENT") throw error;
  return false;
});

const received = new Set();
async function receive(name) {
  const unpack = spawnSync(process.execPath, [join(root, "scripts", "feedback-inbox.mjs"), "--all", "--zip=" + name],
    { env: { ...process.env, FEEDBACK_INBOX: inbox }, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  if (unpack.status !== 0) throw new Error("꾸러미를 풀지 못했습니다. " + (unpack.stderr || unpack.error?.message || ""));
  const folder = join(inbox, name.slice(0, -4));
  const manifest = JSON.parse(await readFile(join(folder, "bundle.json"), "utf8"));
  if (!Array.isArray(manifest.notes) || !manifest.notes.length) throw new Error("꾸러미에 의견 목록이 없습니다.");
  const response = await call("/api/feedback-bundle/received", { method: "POST", body: JSON.stringify({ note_ids: manifest.notes }) });
  if (!response.ok || keyProblem(response)) throw new Error("의견 수신을 확인하지 못했습니다(서버 응답 " + response.status + ").");
  await writeFile(join(folder, ".received"), "", { flush: true });
  for (const id of manifest.notes) received.add(id);
  process.stdout.write(unpack.stdout || "");
}

try {
  await mkdir(inbox, { recursive: true });
  for (const name of (await readdir(inbox)).filter(name => pendingName.test(name)).sort()) {
    if (!(await exists(join(inbox, name.slice(0, -4), ".received")))) await receive(name);
  }

  const counts = await call("/api/notes/counts");
  if (keyProblem(counts)) throw new Error("서버가 의견 전용 열쇠를 받아 주지 않았습니다.");
  if (!counts.ok) throw new Error("새 의견 수를 확인하지 못했습니다(서버 응답 " + counts.status + ").");
  const { fresh = 0 } = await counts.json();
  if (fresh) {
    const bundle = await call("/api/feedback-bundle", { method: "POST", body: JSON.stringify({ scope: "new" }) });
    if (keyProblem(bundle)) throw new Error("서버가 의견 전용 열쇠를 받아 주지 않았습니다.");
    if (bundle.status !== 404) {
      if (!bundle.ok) throw new Error("새 의견 꾸러미를 받지 못했습니다(서버 응답 " + bundle.status + ").");
      const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(/[-: ]/g, "").replace(/^(\d{8})(\d{6})$/, "$1-$2");
      const name = "auto-" + stamp + "-" + randomUUID().slice(0, 8) + ".zip";
      const zipPath = join(inbox, name);
      await writeFile(zipPath + ".part", Buffer.from(await bundle.arrayBuffer()), { flush: true });
      await rename(zipPath + ".part", zipPath);
      await receive(name);
    }
  }
  if (!received.size) console.log("새 의견이 없습니다.");
  console.log("NEW_NOTES=" + received.size);
} catch (error) {
  fail(error.message);
}
