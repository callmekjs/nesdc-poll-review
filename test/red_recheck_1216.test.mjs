import assert from "node:assert/strict";
import { applyRedNumberPicks, applyRedMissingAnswers, redNumberTargets } from "../webservice/lib/aired.mjs";

const tables = [{ id: 0, key: "3:0", title: "정당 지지도", page: 3, rows: ["전체", "60대"], columns: ["더불어민주당", "국민의힘"],
  cells: [{ row: "전체", column: "더불어민주당", unit: "%", value: 31.5, page: 3 }, { row: "전체", column: "국민의힘", unit: "%", value: 45.0, page: 3 },
    { row: "60대", column: "더불어민주당", unit: "%", value: 28.1, page: 3 }] }];
const red = (id, quote, row, column) => ({ id, status: "수치 불일치", detail: "", article: { quote, start: 0, end: 5 },
  pdf: { role: "statistics", tableId: "table/3:0", row, column } });
{
  const f = [red("number-1", "31.5%", "60대", "더불어민주당"), red("number-2", "30.0%", "전체", "더불어민주당"), red("number-3", "29.0%", "전체", "국민의힘"), red("number-4", "40.0%", "전체", "국민의힘")];
  const stats = applyRedNumberPicks(f, [
    { id: "number-1", table_id: 0, row: "전체", column: "더불어민주당" }, // 다른 칸, 값 같음 → 회색
    { id: "number-2", table_id: 0, row: "전체", column: "더불어민주당" }, // 같은 칸 → 빨강 유지
    { id: "number-3", table_id: 0, row: "60대", column: "더불어민주당" }, // 다른 칸, 값 다름 → 빨강 유지
    { id: "number-4", table_id: -1, row: "", column: "" },                // 못 정함 → 빨강 유지
  ], tables);
  assert.deepEqual(f.map(x => [x.status, x.aiRedCheck]), [["추가 확인 필요", "lowered"], ["수치 불일치", "agree"], ["수치 불일치", "differ"], ["수치 불일치", "unsure"]]);
  assert.equal(stats.lowered, 1);
  // 등록현황 비교 빨강은 대상이 아니다
  assert.equal(redNumberTargets([{ ...red("number-9", "1.0%", "전체", "x"), pdf: { role: "registration" } }]).length, 0);
}
{
  const text = "리얼미터가 아시아경제 의뢰로 지난 7~11일 조사했다. 무선 자동응답 방식으로 진행됐다.";
  const grounded = (t, q) => { const c = s => s.replace(/\s+/g, ""); return c(t).includes(c(q)) ? q : null; };
  const f = [{ id: "check-method", item: "조사방법", status: "누락 의심", detail: "" }, { id: "check-response_rate", item: "응답률", status: "누락 의심", detail: "" },
    { id: "check-agency", item: "조사기관", status: "누락 의심", detail: "" }];
  applyRedMissingAnswers(f, [{ id: "check-method", quote: "무선 자동응답 방식" }, { id: "check-response_rate", quote: "응답률은 3.1%" }, { id: "check-agency", quote: "" }], text, grounded);
  assert.deepEqual(f.map(x => [x.status, x.aiRedCheck]), [["추가 확인 필요", "lowered"], ["누락 의심", "agree"], ["누락 의심", "agree"]]);
  assert.equal(text.slice(f[0].article.start, f[0].article.end), "무선 자동응답 방식");
}
console.log("red recheck ok");
