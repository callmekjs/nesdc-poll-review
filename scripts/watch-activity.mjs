// 담당자 행동 실시간 지켜보기(2026-12-08). 담당자가 "지켜봐줘"라고 하면 Claude가 이 프로그램을 감시 도구(Monitor)로 띄운다.
//   node scripts/watch-activity.mjs
// 3초마다 운영 서버의 행동 기록을 읽어 한 줄씩 한국어로 출력한다. 검토가 끝나면(review_done) 그 검토 꾸러미를
// feedback-inbox/live-날짜-시각-번호/ 에 받아 풀고 위치를 출력한다. 30분 동안 새 기록이 없으면 스스로 끝난다.
// 처음 켤 때는 지난 기록을 건너뛰고 지금부터 본다(이어 읽을 위치는 feedback-inbox/.activity-cursor).
// 설정: FEEDBACK_URL, FEEDBACK_TOKEN 또는 FEEDBACK_TOKEN_FILE, FEEDBACK_INBOX, WATCH_INTERVAL_MS(3000), WATCH_IDLE_MS(1800000)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { describeEvent } from "../webservice/lib/activity.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = (process.env.FEEDBACK_URL || "https://nesdc-poll-review-production.up.railway.app").replace(/\/+$/, "");
const inbox = process.env.FEEDBACK_INBOX || join(root, "feedback-inbox");
const tokenFile = process.env.FEEDBACK_TOKEN_FILE || join(inbox, ".token");
const cursorFile = join(inbox, ".activity-cursor");
const interval = Number(process.env.WATCH_INTERVAL_MS || 3000), idleLimit = Number(process.env.WATCH_IDLE_MS || 30 * 60_000);

let token = (process.env.FEEDBACK_TOKEN || "").trim() || (await readFile(tokenFile, "utf8").catch(() => "")).trim();
if (!token) { console.error(`의견 전용 열쇠가 없습니다(${tokenFile}).`); process.exit(1); }
const call = (path, init = {}) => fetch(server + path, { ...init, redirect: "manual", signal: AbortSignal.timeout(60_000),
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers } });
const say = line => process.stdout.write(line + "\n");
const stamp = () => { const d = new Date(Date.now() + 9 * 3600_000).toISOString(); return d.slice(0, 10).replace(/-/g, "") + "-" + d.slice(11, 19).replace(/:/g, ""); };

async function readAfter(after) {
  const response = await call(`/api/activity?after=${after}`);
  if (response.status === 401 || response.status === 403) throw Object.assign(new Error("열쇠가 맞지 않습니다(서버 응답 " + response.status + ")."), { fatal: true });
  if (!response.ok) throw new Error("서버 응답 " + response.status);
  return response.json();
}
async function fetchBundle(ids, number) {
  const response = await call("/api/review-bundle", { method: "POST", body: JSON.stringify({ ids: ids.slice(0, 10) }) });
  if (!response.ok) return say(`  (검토 꾸러미를 받지 못했습니다: 서버 응답 ${response.status})`);
  const name = `live-${stamp()}-${String(number || ids[0]).replace(/[^\w-]/g, "").slice(0, 12)}.zip`;
  await mkdir(inbox, { recursive: true });
  await writeFile(join(inbox, name), Buffer.from(await response.arrayBuffer()));
  const unpack = spawnSync(process.execPath, [join(root, "scripts", "feedback-inbox.mjs"), "--all", "--zip=" + name],
    { env: { ...process.env, FEEDBACK_INBOX: inbox }, encoding: "utf8" });
  say(unpack.status === 0 ? `  꾸러미: ${join(inbox, name.slice(0, -4))}` : `  (꾸러미를 풀지 못했습니다: ${(unpack.stderr || "").slice(0, 200)})`);
}

let cursor = Number((await readFile(cursorFile, "utf8").catch(() => "")).trim());
if (!Number.isFinite(cursor) || cursor <= 0) {
  // 처음: 지난 기록은 건너뛰고 지금부터 본다.
  cursor = 0;
  for (;;) { const page = await readAfter(cursor); if (!page.items.length) break; cursor = page.last; if (page.items.length < 500) break; }
}
say(`지켜보기 시작 (${server}, 기록 ${cursor}번 다음부터, ${Math.round(interval / 1000)}초 간격, ${Math.round(idleLimit / 60000)}분 쉬면 끝)`);
let lastActivity = Date.now(), warned = false;
for (;;) {
  try {
    const page = await readAfter(cursor);
    warned = false;
    for (const item of page.items) {
      say(describeEvent(item));
      if (item.type === "review_done" && !item.detail?.preview && Array.isArray(item.detail?.ids) && item.detail.ids.length) await fetchBundle(item.detail.ids, item.detail.number);
    }
    if (page.items.length) { cursor = page.last; lastActivity = Date.now(); await writeFile(cursorFile, String(cursor)); }
  } catch (error) {
    if (error.fatal) { say(error.message); process.exit(1); }
    if (!warned) say(`(서버에 연결하지 못했습니다: ${error.cause?.code || error.message} — 계속 다시 시도합니다)`);
    warned = true;
  }
  if (Date.now() - lastActivity >= idleLimit) { say(`${Math.round(idleLimit / 60000)}분 동안 새 활동이 없어 지켜보기를 마칩니다.`); process.exit(0); }
  await new Promise(resolve => setTimeout(resolve, interval));
}
