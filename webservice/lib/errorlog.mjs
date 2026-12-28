// 서버 오류 기록장(2026-12-28, 친구 점검표 R-06 '오류 추적 및 대응 체계').
// 전에는 서버 안 오류가 console.error로 화면에 잠깐 찍히고 사라져, 나중에 "언제·어디서·무엇이" 실패했는지 알 수 없었다.
// 이제 오류마다 { 시각, 어디(단계 이름), 메시지, 코드 위치, 덧붙임 } 한 줄을 /data/errors.json에 남긴다(최근 1,000개, 서버를 다시 켜도 이어짐).
// 같은 오류가 짧은 사이에 되풀이되면 한 줄로 묶고 횟수(count)만 올린다 — 기록장이 한 가지 오류로 넘치지 않게.
// 읽기: GET /api/errors(의견 전용 열쇠) → scripts/health-check.mjs가 아침마다 요약·경고.
// 기록장 자체가 실패해도 서버 일은 멈추지 않는다(화면 출력만 남음).
import { readFileSync } from "node:fs";
import { writeFile, rename } from "node:fs/promises";

const KEEP = 1000;
const MERGE_MS = 10 * 60 * 1000; // 10분 안에 같은 곳·같은 메시지면 묶음

/** 오류의 코드 위치: 우리 코드(webservice/·engine/) 안의 첫 세 줄만. node_modules·node 내부는 뺀다. */
export function codePlace(error) {
  const stack = String(error?.stack || "").split("\n").slice(1);
  return stack.map(line => line.trim().replace(/^at\s+/, ""))
    .filter(line => /(webservice|engine)[\\/]/.test(line) && !/node_modules/.test(line))
    .slice(0, 3).map(line => line.replace(/^.*?((?:webservice|engine)[\\/])/, "$1").replace(/\)$/, ""));
}

export function createErrorLog(file, { now = () => Date.now(), print = (...args) => console.error(...args) } = {}) {
  let entries = [];
  try { const saved = JSON.parse(readFileSync(file, "utf8")); if (Array.isArray(saved)) entries = saved.slice(-KEEP); } catch { /* 처음이거나 깨졌으면 새로 */ }
  let writing = Promise.resolve(), timer = null;
  const save = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const text = JSON.stringify(entries);
      writing = writing.then(async () => { await writeFile(`${file}.tmp`, text); await rename(`${file}.tmp`, file); })
        .catch(error => print("[error-log] 기록장 저장 실패:", error.message));
    }, 500);
    timer.unref?.();
  };
  return {
    /** where: 단계 이름(예: "article-images", "POST /api/reviews"). extra: 검토 id·주소 같은 덧붙임(짧게). */
    add(where, error, extra = null) {
      const message = String(error?.message ?? error ?? "").split("\n")[0].slice(0, 300);
      print(`[${where}]`, message);
      try {
        const at = now();
        const last = entries.findLast(e => e.where === where && e.message === message);
        if (last && at - Date.parse(last.last_at || last.at) < MERGE_MS) {
          last.count = (last.count || 1) + 1; last.last_at = new Date(at).toISOString();
        } else {
          entries.push({ at: new Date(at).toISOString(), where, message, place: codePlace(error),
            ...(extra && Object.keys(extra).length ? { extra: JSON.parse(JSON.stringify(extra, (_k, v) => typeof v === "string" ? v.slice(0, 200) : v)) } : {}) });
          if (entries.length > KEEP) entries = entries.slice(-KEEP);
        }
        save();
      } catch (failure) { print("[error-log]", failure.message); }
    },
    /** 최근 hours시간 기록(새것부터) */
    recent(hours = 24) {
      const since = now() - hours * 3600_000;
      return entries.filter(e => Date.parse(e.last_at || e.at) >= since).slice().reverse();
    },
    flush: async () => { if (timer) { clearTimeout(timer); timer = null; const text = JSON.stringify(entries); writing = writing.then(async () => { await writeFile(`${file}.tmp`, text); await rename(`${file}.tmp`, file); }); } return writing; },
  };
}

/** 검토 결과의 ai 묶음에서 '실패'로 적힌 AI 단계를 찾는다(예외는 아니지만 추적할 실패).
 * state "unavailable"(요청 실패·시간 초과 등)이나 failed>0(일부 요청 실패)인 곳. 꺼 둠·규칙만 검토·대상 없음은 실패가 아니다.
 * 반환: [{ step, reason }] — step은 aibudget.mjs처럼 결과 속 이름(numberCheck·imageCheck·redCheck.numbers 등). */
export function aiProblems(ai) {
  const problems = [];
  const walk = (node, step) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    if (node.state === "unavailable" && node.reason !== "rules_only") problems.push({ step, reason: String(node.reason || "AI 요청 실패").slice(0, 200) });
    else if (Number(node.failed) > 0) problems.push({ step, reason: `요청 ${node.failed}건 실패${node.reason ? `: ${String(node.reason).slice(0, 150)}` : ""}` });
    for (const [key, child] of Object.entries(node)) {
      if (["usage", "suggestions", "items", "findings"].includes(key)) continue;
      if (child && typeof child === "object") walk(child, step === "ai" ? key : `${step}.${key}`);
    }
  };
  walk(ai, "ai");
  return problems;
}
