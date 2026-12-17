// 2026-12-17 배포 뒤 기록에서 나온 회색 고침 시험: '▣ 전체 ▣' 줄, 표본 구성표 비율 칸, 같은 이름 칸('모름') 표 좁히기.
import assert from "node:assert/strict";
import { compareNumbers } from "../webservice/lib/numbers.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";
import { buildAiTables } from "../webservice/lib/aicells.mjs";

let k = 0;
const v = (title, row, column, value, page = 9) => ({ value, unit: "%", raw: String(value), context: `${title} / ${row} / ${column}`, table_title: title,
  row_label: row, column_label: column, page, rect: [k, k, k + 1, ++k], table_index: 0, source: "detected_table" });
const find = (fs, q) => fs.find(f => f.article?.quote === q);

// 1) 조원씨앤아이 '▣ 전체 ▣' 줄은 전체 줄이다: "지지 정당이 없거나 모른다는 응답은 13.2%" = 없음 12.7 + 모름 0.5.
{
  const st = { pages: [{ number: 9, text: "" }], table_values: ["더불어민주당:35.2", "국민의힘:43.5", "없음:12.7", "모름:0.5"].map(s => v("정당 지지도", "▣ 전체 ▣", ...[s.split(":")[0], Number(s.split(":")[1])])) };
  const fs = compareNumbers("국민의힘은 43.5%, 민주당은 35.2%로 집계됐다. 지지 정당이 없거나 모른다는 응답은 13.2%였다.", { statistics: st });
  assert.equal(find(fs, "13.2%").status, "충족·일치");
  assert.equal(find(fs, "43.5%").status, "충족·일치");
  const wrong = compareNumbers("지지 정당이 없거나 모른다는 응답은 13.9%였다.", { statistics: st });
  assert.notEqual(find(wrong, "13.9%").status, "충족·일치");
}

// 2) 표본 구성표(사례수·비율 칸뿐)의 '비율(%)' 100은 응답 결과가 아니다: "부정평가(60%)"를 100과 비교해 빨강·회색 만들지 않는다.
{
  const st = { pages: [{ number: 6, text: "" }, { number: 13, text: "" }], table_values: [
    { ...v("", "▣ 전체 ▣", "조사완료사례수(명)(A)", 1001, 6), unit: "명" }, v("", "▣ 전체 ▣", "비율(%)", 100, 6),
    v("주요 정책 과제 평가 - 부동산 정책", "전체", "잘하고있다", 30, 13), v("주요 정책 과제 평가 - 부동산 정책", "전체", "잘못하고있다", 60, 13)] };
  const fs = compareNumbers("부동산 정책은 부정평가(60%) 비율이 가장 높은 분야였다.", { statistics: st });
  assert.ok(!/불일치/.test(find(fs, "60%").status));
  assert.ok(!/비율\(%\)/.test(find(fs, "60%").detail || ""));
}

// 3) '모름'이 표마다 있으면, 앞 문장에 나온 다른 응답 이름(적합·부적합)이 가장 많은 표만 본다. 값이 다르면 회색.
{
  const stats = { table_values: [v("정당 지지도", "전체", "모름", 0.5, 9), v("장관 적합도", "전체", "적합", 19.7, 12), v("장관 적합도", "전체", "부적합", 75.8, 12),
    v("장관 적합도", "전체", "모름", 4.5, 12), v("촉법소년 찬반", "전체", "반대", 60, 13), v("촉법소년 찬반", "전체", "모름", 3.8, 13)] };
  for (const [quote, want] of [["4.5%", true], ["3.8%", false]]) {
    const text = `‘부적합하다’는 반대 의견이 75.8%로 ‘적합하다’ 19.7%를 압도했다. ‘모름’ ${quote}다.`;
    const at = text.indexOf(quote);
    const f = { id: "number-1", item: "기사 수치", status: "추가 확인 필요", article: { start: at, end: at + quote.length, quote }, pdf: null, detail: "", comparisonReason: "unresolved_cell" };
    greenNamedCells([f], stats, text);
    assert.equal(f.status === "충족·일치", want, quote);
  }
}
// 4) 한길리서치처럼 표 제목이 없거나 장 제목('통계표')뿐이면 AI에게는 표 위 질문('문1) …')을 표 이름으로 보여 준다.
{
  const q = { ...v("통계표", "전체", "+잘함%", 29.8, 5), table_question: "선생님은 이재명 대통령의 국정수행에 대해 어떻게 평가하십니까?", table_id: "5:0" };
  const p = { ...v("", "전체", "조국혁신당%", 5, 6), table_question: "선생님께서 지지하시는 당은 다음 중 어느 당입니까?", table_id: "6:0" };
  const r = { ...v("정당 지지도", "전체", "국민의힘", 43.5, 9), table_question: "무시할 질문", table_id: "9:0" };
  const titles = buildAiTables({ statistics: { table_values: [q, p, r] } }).map(t => t.title);
  assert.deepEqual(titles, ["선생님은 이재명 대통령의 국정수행에 대해 어떻게 평가하십니까?(5쪽)", "선생님께서 지지하시는 당은 다음 중 어느 당입니까?(6쪽)", "정당 지지도"]);
}
console.log("grayfollow_1217 ok");
