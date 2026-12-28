// 2026-12-28 친구 점검표(오류 추적): 서버 오류 기록장(lib/errorlog.mjs)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createErrorLog, codePlace, aiProblems } from "../webservice/lib/errorlog.mjs";

const dir = mkdtempSync(join(tmpdir(), "errlog-"));
try {
  let clock = Date.parse("2026-12-28T03:00:00Z");
  const printed = [];
  const file = join(dir, "errors.json");
  const log = createErrorLog(file, { now: () => clock, print: (...a) => printed.push(a.join(" ")) });
  log.add("article-images", new Error("net::ERR_ABORTED\n둘째 줄은 버림"), { url: "https://news.test/a" });
  assert.equal(printed[0], "[article-images] net::ERR_ABORTED", "화면에도 전처럼 찍음");
  clock += 60_000;
  log.add("article-images", new Error("net::ERR_ABORTED"));
  assert.equal(log.recent().length, 1, "10분 안에 같은 곳·같은 오류는 한 줄로 묶음");
  assert.equal(log.recent()[0].count, 2);
  clock += 11 * 60_000;
  log.add("article-images", new Error("net::ERR_ABORTED"));
  log.add("POST /api/reviews", "기사 본문을 읽지 못했습니다.", { review: "r1" });
  const recent = log.recent();
  assert.equal(recent.length, 3, "10분 지나면 새 줄");
  assert.equal(recent[0].where, "POST /api/reviews", "새것부터");
  assert.equal(recent[2].extra.url, "https://news.test/a");
  await log.flush();
  const again = createErrorLog(file, { now: () => clock, print: () => {} });
  assert.equal(again.recent().length, 3, "서버를 다시 켜도 남음");
  clock += 25 * 3600_000;
  assert.equal(again.recent(24).length, 0, "24시간 지나면 요약에서 빠짐");
  assert.ok(Array.isArray(JSON.parse(readFileSync(file, "utf8"))));
} finally { rmSync(dir, { recursive: true, force: true }); }

// 코드 위치: 우리 코드 줄만
const fake = new Error("x");
fake.stack = "Error: x\n    at f (C:\\NESDC_project\\webservice\\lib\\ai.mjs:10:5)\n    at g (C:\\NESDC_project\\node_modules\\x\\y.js:1:1)\n    at node:internal/process:1:1";
assert.deepEqual(codePlace(fake), ["webservice\\lib\\ai.mjs:10:5"]);

// 결과 속 AI 실패 찾기: 꺼 둠·규칙만 검토는 실패 아님
assert.deepEqual(aiProblems({ state: "skipped", reason: "rules_only" }), []);
assert.deepEqual(aiProblems({ state: "used", numberCheck: { state: "used", failed: 0 }, imageCheck: { state: "unavailable", reason: "시간 초과" }, redCheck: { numbers: { state: "used", failed: 2 } } }),
  [{ step: "imageCheck", reason: "시간 초과" }, { step: "redCheck.numbers", reason: "요청 2건 실패" }]);
assert.deepEqual(aiProblems(null), []);
console.log("errorlog_1228 ok");
