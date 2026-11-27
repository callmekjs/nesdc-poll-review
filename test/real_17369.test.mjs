// 한국갤럽 교차집계표(17369) 회귀 테스트(2026-11-24).
// 이 양식은 한 쪽에 '추이표'와 '교차표'가 좌우로 붙어 있고, 지역별·성별 같은 집단이 한 칸 안에 줄바꿈으로
// 쌓여 있으며, '지역별서울'처럼 분류 이름과 집단 이름이 한 낱말로 붙어 인쇄된다. 예전에는 집단별 값이
// 하나도 안 읽히고 줄 이름이 사례수('1,001')로 잡혀 기사 숫자 대부분이 회색이었다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";

const raw = readFileSync(join(import.meta.dirname, "fixtures", "17369", "17369_3.pdf"));
const result = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
  input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 100 * 1024 * 1024,
});
assert.equal(result.status, 0, result.stderr || result.stdout.slice(0, 300));
const statistics = JSON.parse(result.stdout);
const values = statistics.table_values;
const find = (page, title, row, column) => values.filter(v => v.page === page && v.table_title === title && v.row_label === row && v.column_label === column);

// 1) 교차표의 집단별 값을 줄마다 읽는다. 분류 이름('지역별'·'주요 지지 정당별')은 집단 이름에서 뺀다.
for (const [page, title, row, column, value] of [
  [10, "대통령 직무 수행 평가", "전체", "잘하고있다", 40],
  [10, "대통령 직무 수행 평가", "전체", "잘못하고있다", 49],
  [10, "대통령 직무 수행 평가", "서울", "잘하고있다", 34],
  [10, "대통령 직무 수행 평가", "더불어민주당", "잘하고있다", 77],
  [10, "대통령 직무 수행 평가", "국민의힘", "잘못하고있다", 87],
  [10, "대통령 직무 수행 평가", "무당층", "잘못하고있다", 55],   // '무당(無黨)층' → 한자 표기를 뺀다
  [10, "대통령 직무 수행 평가", "70대 이상", "잘하고있다", 38],
  [13, "정당 지지도 (현재 지지하는 정당)", "전체", "무당층", 28], // '무당층無黨層' 칸
  [13, "정당 지지도 (현재 지지하는 정당)", "긍정 평가자", "더불어민주당", 70],
  [13, "정당 지지도 (현재 지지하는 정당)", "부정 평가자", "개혁신당", 4],   // 앞 칸(진보당)이 빈칸이어도 밀리지 않는다
  [18, "향후 1년 경기 전망", "전체", "좋아질것", 26],                // '경기(景氣)' → 한자 표기를 뺀다
  [18, "향후 1년 살림살이 전망", "전체", "좋아질것", 20],             // 한 표로 붙어 잡힌 오른쪽 문항
  [18, "향후 1년 살림살이 전망", "서울", "나빠질것", 23],
  [14, "제23대 국회의원선거 결과 기대", "18~29세", "현정부지원여당다수당선", 19],
]) {
  const cells = find(page, title, row, column);
  assert.equal(cells.length, 1, `${page}쪽 ${title} / ${row} / ${column}: ${cells.length}개`);
  assert.equal(cells[0].value, value, `${page}쪽 ${row} / ${column}`);
  assert.ok(cells[0].rect?.[0] > 0, "칸 위치가 있어야 PDF에 네모를 그린다");
}
assert.equal(find(13, "정당 지지도 (현재 지지하는 정당)", "부정 평가자", "진보당").length, 0, "빈칸은 값이 없다");
// 사례수 칸은 줄 이름이 아니라 '명' 값이다.
assert.equal(find(10, "대통령 직무 수행 평가", "서울", "조사완료사례수")[0]?.value, 188);
// 아래 조건은 이 양식으로 읽는 쪽(10·13·14·18·19쪽)에만 건다. 5~7쪽(표본·표준오차 표)과 17쪽(추이 그래프)은
// 예전 방식 그대로라 이번 변경과 무관하다.
const crosstab = values.filter(v => [10, 13, 14, 18, 19].includes(v.page));
assert.ok(crosstab.length > 1500, `교차표 값 ${crosstab.length}개`);
assert.ok(!crosstab.some(v => /^[\d,\s]+$/.test(v.row_label)), "사례수가 줄 이름이 되면 안 된다");
assert.ok(!crosstab.some(v => /[㐀-鿿]/.test(v.row_label + v.column_label + v.table_title)), "한자 표기는 뺀다");
assert.ok(!crosstab.some(v => /^(?:지역별|성별|연령별|직업별|성향별|대통령|주요|지지|정당별|생활|수준별|평소|정치에|관심이)/.test(v.row_label)),
  "분류 이름이 집단 이름에 붙으면 안 된다");
// 2) 지난 주 추이표 값(5월 3주 64% 등)은 버린다. 이번 주 값과 섞이면 '어느 칸인지' 모호해진다.
assert.ok(!crosstab.some(v => /^\d{1,2}월\s*\d주/.test(v.row_label)), "추이표 주차 줄이 남으면 안 된다");
// 교차표가 없는 문항(14쪽 총선 결과 기대)은 추이표의 이번 주(11월 3주) 줄을 '전체'로 쓴다.
assert.equal(find(14, "제23대 국회의원선거 결과 기대", "전체", "정부견제야당다수당선")[0]?.value, 47);
// 3) 표준오차 표(6쪽)는 같은 추정치를 다시 싣으므로 % 값을 새로 읽지 않는다.
assert.equal(values.filter(v => v.page === 6 && v.unit === "%").length, 0);

// 4) 기사 대조: 갤럽은 칸 이름이 '잘하고 있다'이고 기사는 "긍정 평가·지지율"로 쓴다.
const pdfs = { registration: { pages: [] }, questionnaire: { pages: [] }, statistics };
const judge = (text, quote) => reviewSources({ article: { text }, pdfs, kind: "citation" }).find(f => f.article?.quote === quote);
const GREEN = "충족·일치";
for (const [text, quote, row, column] of [
  ["이 대통령의 직무수행에 대한 긍정 평가는 전주 조사 대비 1%포인트(p) 상승한 40%를 기록했다.", "40%", "전체", "잘하고있다"],
  ["이재명 대통령 지지율이 40%를 기록했다.", "40%", "전체", "잘하고있다"],
  ["부정평가는 1%p 하락한 49%였다.", "49%", "전체", "잘못하고있다"],
  ["지지 정당이 없는 무당층에서는 긍정 평가가 26%, 부정 평가가 55%로 집계됐다.", "55%", "무당층", "잘못하고있다"],
  ["이 대통령이 '잘하고 있다'라는 평가는 더불어민주당 지지층(77%)에서 많았다.", "77%", "더불어민주당", "잘하고있다"],
  ["'정부 지원론' 37%·'정부 견제론' 47%로 나타났다.", "47%", "전체", "정부견제야당다수당선"],
  ["지지하는 정당이 없는 무당층은 28%였다.", "28%", "전체", "무당층"],
]) {
  const found = judge(text, quote);
  assert.equal(found.status, GREEN, `${text} → ${found.detail}`);
  assert.equal(found.pdf.row, row, text);
  assert.equal(found.pdf.column, column, text);
}
// 같은 뜻 단어로 연결한 값은 틀려도 빨강이 아니라 회색이다(거짓 빨강 방지). 초록은 절대 안 된다.
for (const [text, quote] of [
  ["이 대통령의 직무수행에 대한 긍정 평가는 전주 조사 대비 1%포인트(p) 상승한 46%를 기록했다.", "46%"],
  ["지지 정당이 없는 무당층에서는 부정 평가가 61%로 집계됐다.", "61%"],
]) assert.notEqual(judge(text, quote).status, GREEN, text);
// 증감 값이 아닌 다른 숫자가 사이에 끼면 같은 뜻 단어로 연결하지 않는다.
assert.notEqual(judge("긍정 평가는 서울 34%, 전국 40%였다.", "40%")?.pdf?.row, "서울");
// 5) 기사 숫자는 PDF와 완벽히 일치해야 한다(2026-11-25 사용자 정정: ±4 규칙은 조사완료 응답자 특성용).
// 연합인포맥스 기사(idxno=4445718)의 실제 오류 3건: 무당층 26%(실제 28%), 개혁신당·조국혁신당 3%/2% 뒤바뀜(실제 2%/3%).
// 정수 표라 26%·2%가 다른 줄·다른 표에도 우연히 있지만, 같은 문장·앞 문장의 진보당 1%가 같은 표·같은 행과 정확히 맞아 표가 확정된다.
{
  const text = "정당 지지도는 민주당과 국민의힘이 각각 36%, 28%를 기록했다.\n\n민주당은 전주 대비 3%p 하락했고, 국민의힘은 2%p 상승했다.\n\n"
    + "이어 개혁신당 3%, 조국혁신당 2%, 진보당 1% 순이었다. 무당층은 26%였다.";
  const findings = reviewSources({ article: { text }, pdfs, kind: "initial" });
  const at = (quote, from = 0) => findings.find(f => f.article?.quote === quote && f.article.start === text.indexOf(quote, from));
  const list = text.indexOf("이어 개혁신당");
  for (const [quote, column, expected] of [["3%", "개혁신당", "2%"], ["2%", "조국혁신당", "3%"], ["26%", "무당층", "28%"]]) {
    const f = at(quote, list);
    assert.equal(f.status, "수치 불일치", `${quote} → ${f.detail}`);
    assert.equal(f.pdf.column, column);
    assert.equal(f.expected, expected);
  }
  assert.match(at("3%", list).detail, /뒤바뀌었을 수 있음/);
  assert.equal(at("1%", list).status, GREEN);
  // 바로잡은 기사는 모두 초록
  const fixed = reviewSources({ article: { text: text.replace("개혁신당 3%, 조국혁신당 2%", "개혁신당 2%, 조국혁신당 3%").replace("26%", "28%") }, pdfs, kind: "initial" });
  assert.equal(fixed.filter(f => f.status === "수치 불일치").length, 0);
  // 이웃 수치가 없으면(무당층 문장만 따로) 우연히 같은 값 때문에 표를 확정하지 못해 회색으로 둔다.
  const alone = reviewSources({ article: { text: "무당층은 26%였다." }, pdfs, kind: "initial" }).find(f => f.article?.quote === "26%");
  assert.notEqual(alone.status, "수치 불일치");
}
// 6) 2026-11-27: 11쪽 이유 목록을 프로그램이 읽게 된 뒤에도, 이유를 말하지 않는 문장의 '잘못한다'는 이유 항목
// '전반적으로 잘못한다'가 아니라 직무 평가 칸이다(저장 검토 회귀 점검에서 66%·87%가 회색으로 바뀐 문제).
{
  const text = "이 대통령이 '잘하고 있다'라는 평가는 더불어민주당 지지층(77%)·성향 진보층(66%)에서, '잘못한다'는 국민의힘 지지층(87%)·보수층(79%)에 많았다.";
  for (const [quote, column] of [["77%", "잘하고있다"], ["66%", "잘하고있다"], ["87%", "잘못하고있다"], ["79%", "잘못하고있다"]]) {
    const found = judge(text, quote);
    assert.equal(found.status, GREEN, `${quote} → ${found.detail}`);
    assert.equal(found.pdf.column, column, quote);
  }
}
console.log("17369 Gallup crosstab regression passed");
