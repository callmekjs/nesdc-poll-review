// 운영 서버 상태 경보(2026-12-18 담당자 요청). 평일 아침 예약 작업(nesdc-feedback-auto)이 의견 가져오기 전에 실행한다.
//   node scripts/health-check.mjs
// 확인하는 것: ① 남은 저장 공간(/healthz의 x-nesdc-disk) ② 지난 24시간 검토 오류 수·비율(/api/activity, 의견 전용 열쇠)
//             ③ 기사 못 읽음(사이트가 막음·본문 대신 메뉴 읽음·브라우저 멈춤) 비율 ④ 저장 공간 없음(ENOSPC) 오류 ⑤ 서버 오류 기록장(/api/errors)
// 기준을 넘으면 '경고:' 줄을 찍고, 결과를 feedback-inbox/health-날짜.txt에 남긴다. 마지막 줄은 HEALTH_WARN=경고 수.
// 서버에 연결하지 못하면 그것도 경고다. 설정: FEEDBACK_URL, FEEDBACK_TOKEN 또는 FEEDBACK_TOKEN_FILE, FEEDBACK_INBOX,
//   HEALTH_MIN_FREE_MB(100), HEALTH_MAX_ERRORS(10), HEALTH_MAX_ERROR_RATE(0.2), HEALTH_MAX_READ_FAIL_RATE(0.15), HEALTH_HOURS(24)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = (process.env.FEEDBACK_URL || "https://nesdc-poll-review-production.up.railway.app").replace(/\/+$/, "");
const inbox = process.env.FEEDBACK_INBOX || join(root, "feedback-inbox");
const tokenFile = process.env.FEEDBACK_TOKEN_FILE || join(inbox, ".token");
const num = (name, fallback) => { const v = Number(process.env[name]); return Number.isFinite(v) && process.env[name] !== "" ? v : fallback; };
const MIN_FREE_MB = num("HEALTH_MIN_FREE_MB", 100), MAX_ERRORS = num("HEALTH_MAX_ERRORS", 10);
const MAX_ERROR_RATE = num("HEALTH_MAX_ERROR_RATE", 0.2), MAX_READ_FAIL_RATE = num("HEALTH_MAX_READ_FAIL_RATE", 0.15);
const HOURS = num("HEALTH_HOURS", 24), MAX_SERVER_ERRORS = num("HEALTH_MAX_SERVER_ERRORS", 30);

const lines = [], warnings = [];
const say = line => { lines.push(line); console.log(line); };
const warn = line => { warnings.push(line); say("경고: " + line); };
const kst = ms => new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ");

// ① 남은 저장 공간
try {
  const response = await fetch(server + "/healthz", { redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) warn(`서버 상태 확인 주소가 ${response.status}로 답했습니다(서버가 꺼졌거나 다시 켜지는 중일 수 있음).`);
  const disk = response.headers.get("x-nesdc-disk") || "";
  const free = Number(disk.match(/free=(\d+)MB/)?.[1]), total = Number(disk.match(/total=(\d+)MB/)?.[1]);
  const revision = (response.headers.get("x-nesdc-revision") || "").slice(0, 7);
  if (Number.isFinite(free)) {
    say(`저장 공간: ${total}MB 중 ${free}MB 남음 (서버 판 ${revision || "?"})`);
    if (free < MIN_FREE_MB) warn(`저장 공간이 ${free}MB밖에 남지 않았습니다(기준 ${MIN_FREE_MB}MB). 꽉 차면 검토가 'ENOSPC'로 실패합니다.`);
  } else say(`저장 공간: 서버가 알려 주지 않음 (서버 판 ${revision || "?"})`);
} catch (error) {
  warn(`서버에 연결하지 못했습니다: ${error.message}`);
}

// ②~④ 지난 HOURS시간 행동 기록
const token = (process.env.FEEDBACK_TOKEN || "").trim() || (await readFile(tokenFile, "utf8").catch(() => "")).trim();
if (!token) warn(`의견 전용 열쇠가 없어 오류 기록을 확인하지 못했습니다(${tokenFile}).`);
else {
  try {
    const since = Date.now() - HOURS * 3600_000, items = [];
    for (let after = 0, guard = 0; guard < 100; guard++) {
      const response = await fetch(`${server}/api/activity?after=${after}`, { redirect: "manual", signal: AbortSignal.timeout(60_000), headers: { authorization: `Bearer ${token}` } });
      if (response.status === 401 || response.status === 403) throw new Error(`열쇠가 맞지 않습니다(서버 응답 ${response.status}).`);
      if (!response.ok) throw new Error(`서버 응답 ${response.status}`);
      const page = await response.json();
      items.push(...page.items.filter(item => Date.parse(item.at) >= since));
      if (!page.items.length || page.items.length < 500) break;
      after = page.last;
    }
    const done = items.filter(i => i.type === "review_done" && !i.detail?.preview).length;
    const errors = items.filter(i => i.type === "review_error");
    const message = i => String(i.detail?.message || "");
    const readFail = errors.filter(i => /HTTP 40[34]|본문 대신|Target crashed|Timeout|timed out|접근을 제한/i.test(message(i)));
    const noSpace = errors.filter(i => /ENOSPC|no space left/i.test(message(i)));
    const tried = done + errors.length;
    say(`지난 ${HOURS}시간(${kst(since)}~): 검토 ${done}건 끝남, 오류 ${errors.length}건(그중 기사 못 읽음 ${readFail.length}건, 저장 공간 없음 ${noSpace.length}건)`);
    if (noSpace.length) warn(`저장 공간이 없어(ENOSPC) 실패한 검토가 ${noSpace.length}건 있습니다. 바로 정리가 필요합니다.`);
    if (errors.length >= MAX_ERRORS) warn(`오류가 ${errors.length}건입니다(기준 ${MAX_ERRORS}건).`);
    if (tried >= 10 && errors.length / tried > MAX_ERROR_RATE) warn(`검토 ${tried}건 중 ${Math.round(errors.length / tried * 100)}%가 실패했습니다(기준 ${Math.round(MAX_ERROR_RATE * 100)}%).`);
    if (tried >= 10 && readFail.length / tried > MAX_READ_FAIL_RATE) warn(`검토 ${tried}건 중 ${Math.round(readFail.length / tried * 100)}%가 기사를 못 읽었습니다(기준 ${Math.round(MAX_READ_FAIL_RATE * 100)}%).`);
    // 어떤 오류가 많았는지 3가지까지(주소는 빼고 안내 문구 앞부분만).
    const kinds = {};
    for (const i of errors) { const k = message(i).replace(/https?:\S+/g, "").replace(/'\/data\/[^']*'/g, "").slice(0, 50).trim(); kinds[k] = (kinds[k] || 0) + 1; }
    for (const [k, n] of Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 3)) say(`  ${n}건 | ${k}`);
  } catch (error) {
    warn(`오류 기록을 읽지 못했습니다: ${error.message}`);
  }
}

// ⑤ 서버 오류 기록장(2026-12-28, webservice/lib/errorlog.mjs): 검토 화면에 안 보이는 서버 안 오류(AI 단계 실패·그림 받기·PDF 읽기·처리 못 한 오류 등)
if (token) {
  try {
    const response = await fetch(`${server}/api/errors?hours=${HOURS}`, { redirect: "manual", signal: AbortSignal.timeout(60_000), headers: { authorization: `Bearer ${token}` } });
    if (response.status === 404) say("서버 오류 기록장: 아직 이 기능이 없는 서버입니다(배포 전).");
    else if (!response.ok) throw new Error(`서버 응답 ${response.status}`);
    else {
      const { errors = [] } = await response.json();
      const total = errors.reduce((n, e) => n + (e.count || 1), 0);
      const crashes = errors.filter(e => e.where === "uncaught-exception" || e.where === "unhandled-rejection");
      say(`서버 오류 기록장: 지난 ${HOURS}시간 ${total}건`);
      const byPlace = {};
      for (const e of errors) { const k = e.where; (byPlace[k] ||= { n: 0, sample: e.message }).n += e.count || 1; }
      for (const [k, v] of Object.entries(byPlace).sort((a, b) => b[1].n - a[1].n).slice(0, 5)) say(`  ${v.n}건 | ${k} | ${v.sample.replace(/https?:\S+/g, "").slice(0, 60)}`);
      if (crashes.length) warn(`처리하지 못한 오류가 ${crashes.reduce((n, e) => n + (e.count || 1), 0)}건 있습니다(서버가 꺼졌을 수 있음): ${crashes[0].message.slice(0, 80)} @ ${crashes[0].place?.[0] || "?"}`);
      if (total >= MAX_SERVER_ERRORS) warn(`서버 오류가 ${total}건입니다(기준 ${MAX_SERVER_ERRORS}건).`);
    }
  } catch (error) { warn(`서버 오류 기록장을 읽지 못했습니다: ${error.message}`); }
}

say(warnings.length ? `서버 상태: 경고 ${warnings.length}건` : "서버 상태: 이상 없음");
try {
  await mkdir(inbox, { recursive: true });
  const day = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
  await writeFile(join(inbox, `health-${day}.txt`), lines.join("\n") + "\n");
} catch { /* 기록을 못 남겨도 결과는 화면에 있다 */ }
console.log(`HEALTH_WARN=${warnings.length}`);
