// 2026-12-06 담당자 결정 "1번 해줘": mini가 고른 뒤에도 회색인 숫자만 gpt-5에게 다시 묻는다. 다시 묻기 답은 초록만, 빨강 금지.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rescueModel } from "../webservice/lib/ai.mjs";
import { applyAiCellPicks } from "../webservice/lib/aicells.mjs";

// 2026-12-13: gpt-5 종료로 기본은 끔. 변수로 켤 수 있고, 종료된 모델 이름이면 켜지지 않는다.
delete process.env.NESDC_AI_RESCUE_MODEL;
assert.equal(rescueModel("gpt-5.4-mini"), "gpt-5.4", "기본은 gpt-5.4로 다시 묻기(12-15)");
process.env.NESDC_AI_RESCUE_MODEL = "gpt-5.5";
assert.equal(rescueModel("gpt-5.4-mini"), "gpt-5.5");
assert.equal(rescueModel("gpt-5.4"), null, "이미 큰 모델이면 다시 묻지 않음");
assert.equal(rescueModel("gpt-5.5"), null);
process.env.NESDC_AI_RESCUE_MODEL = "gpt-5";
assert.equal(rescueModel("gpt-5.4-mini"), null, "종료된 모델은 쓰지 않음");
process.env.NESDC_AI_RESCUE_MODEL = "0";
assert.equal(rescueModel("gpt-5.4-mini"), null, "끄기");
delete process.env.NESDC_AI_RESCUE_MODEL;

// allowRed:false면 빨강 근거가 있어도 빨강을 만들지 않는다(applyAiCellPicks 안에서 redAnchor를 부르지 않음).
const src = readFileSync(new URL("../webservice/lib/aicells.mjs", import.meta.url), "utf8");
assert.match(src, /const anchor = allowRed && !same/);
// 값이 같으면 초록 + aiRescued 표시
const text = "국정 평가에서 잘하고 있다는 응답은 41.2%였다.";
const start = text.indexOf("41.2%");
const findings = [{ id: "number-0", status: "추가 확인 필요", comparisonReason: "unresolved_cell", scope: "own",
  article: { start, end: start + 5, quote: "41.2%" }, detail: "" }];
const tables = [{ key: "t0", title: "국정운영 평가", page: 3, rows: ["전체"], columns: ["잘하고 있다"],
  cells: [{ row: "전체", column: "잘하고 있다", unit: "%", value: 41.2, raw: "41.2", page: 3, rect: [0, 0, 1, 1] }] }];
const stats = applyAiCellPicks(findings, [{ id: "number-0", table_id: 0, row: "전체", column: "잘하고 있다" }], tables, text, { allowRed: false, rescue: "gpt-5" });
assert.equal(stats.confirmed, 1, JSON.stringify(stats));
assert.equal(findings[0].status, "충족·일치");
assert.equal(findings[0].aiRescued, "gpt-5");
assert.match(findings[0].detail, /gpt-5, 다시 묻기/);
const server = readFileSync(new URL("../webservice/server.mjs", import.meta.url), "utf8");
assert.match(server, /applyAiCellPicks\(findings, again\.picks, again\.tables, article\.text, \{ allowRed: false, rescue, ownNames \}\)/);
console.log("ai_rescue_1206 ok");
