// 2026-12-22 담당자 의견(17412 중앙신문·위키트리, 17418 디지털타임스·톱스타뉴스, 17419 한길리서치, 17412 에너지경제).
import assert from "node:assert/strict";
import { compareNumbers, articlePeriod } from "../webservice/lib/numbers.mjs";
import { checkMethod } from "../webservice/lib/fields.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";

const cell = (title, row, column, value, page = 7, extra = {}) => ({ value, unit: "%", raw: String(value), table_title: title, row_label: row, column_label: column,
  context: `${title} / ${row} / ${column}`, page, rect: [page, value, page + 1, value + 1], source: "detected_table", table_id: `${page}:0`, ...extra });

// ① 기준선 표현: "70%를 웃돈"·"70% 선을 넘겼다"는 40대 71.5%와 비교해 빨강으로 단정하지 않는다.
const approval = { table_values: [cell("국정 평가", "전체", "부정평가", 70.4), cell("국정 평가", "40대", "부정평가", 71.5), cell("국정 평가", "40대", "긍정평가", 28.5)] };
for (const text of ["특히 40대에서 부정평가가 70%를 웃돈 데 이어 여러 곳에서 높았다.", "40대마저 부정평가 70% 선을 넘겼다.", "40대 부정평가가 70%를 웃도는 수준이다."]) {
  const f = compareNumbers(text, { statistics: approval }).find(x => x.article?.quote === "70%");
  assert.notEqual(f.status, "수치 불일치", text);
}
// 기준선 표현이 아닌 같은 숫자는 예전대로 빨강(거짓 초록 방지 확인).
assert.equal(compareNumbers("40대 부정평가는 70%였다.", { statistics: approval }).find(x => x.article?.quote === "70%").status, "수치 불일치");

// ② 지난 시점: '한 주 전에는'·'지난주 긍정평가'·'2주 전(180차 조사)'은 지난 값, '지난주와 동일한'은 이번 값.
const own = { dates: [{ year: 2026, month: 12, day: 18 }, { year: 2026, month: 12, day: 19 }] };
assert.equal(articlePeriod("호남·제주에서도 부정평가가 절반을 웃돌았다. 한 주 전에는 긍정 ", own)?.current, false);
assert.equal(articlePeriod("지난주 긍정평가 ", own)?.current, false);
assert.equal(articlePeriod("2주 전(180차 조사) 찬성 ", own)?.current, false);
assert.equal(articlePeriod("부정평가는 지난주와 동일한 ", own), null);
assert.equal(articlePeriod("지난주보다 ", own), null);
const region = { table_values: [cell("국정 평가", "전남광주/전북/제주", "긍정평가", 45.2), cell("국정 평가", "전남광주/전북/제주", "부정평가", 54.8)] };
const registration = { pages: [{ text: "조사일시 2026-12-18 2026-12-19 조사일수 2일" }] };
const past = compareNumbers("호남·제주는 한 주 전에는 긍정 48.9%, 부정 48.8%로 막상막하였다.", { statistics: region, registration });
assert.ok(past.filter(x => /48\.[89]%/.test(x.article?.quote)).every(x => x.status !== "수치 불일치"), JSON.stringify(past.map(x => x.status)));

// ③ 한길리서치: 표 제목 없이 질문만 있고 칸 이름에 단위 '%'가 붙은 표("국민의힘후보%").
const q = (question, row, column, value, page) => cell("", row, `${column}%`, value, page, { table_question: question, table_id: `${page}:0` });
const hangil = { table_values: [
  q("이번 국회의원 보궐선거에서 다음 중 어느 당 후보를 지지하시겠습니까?", "전체", "더불어민주당후보", 25.9, 8),
  q("이번 국회의원 보궐선거에서 다음 중 어느 당 후보를 지지하시겠습니까?", "전체", "국민의힘후보", 62.6, 8),
  q("이번 국회의원 보궐선거에서 다음 중 어느 당 후보를 지지하시겠습니까?", "전체", "잘모름", 3.1, 8),
  q("귀하가 지지하시는 정당은 어느 당입니까?", "전체", "더불어민주당", 24.9, 10),
  q("귀하가 지지하시는 정당은 어느 당입니까?", "전체", "국민의힘", 54.2, 10),
  q("귀하가 지지하시는 정당은 어느 당입니까?", "전체", "잘모름", 4.4, 10),
] };
const hangilText = "'어느 정당 후보를 지지하겠느냐'는 질문에 민주당 후보 25.9%, 국민의힘 후보 62.6%로 나타났다.";
const hf = compareNumbers(hangilText, { statistics: hangil }).filter(x => x.article);
assert.ok(hf.every(x => x.status !== "수치 불일치"), JSON.stringify(hf.map(x => x.status)));
assert.ok(hf.some(x => x.status === "충족·일치"), JSON.stringify(hf.map(x => x.detail)));

// ④ "더불어민주당 지지층의 긍정 평가는 … ARS 82.1%": 정당 이름 + '지지층'은 집단(줄)이다(정당 지지도 표의 칸으로 보지 않음).
const kkot = { table_values: [cell("국정운영 평가", "더불어민주당", "잘하고있다", 82.1, 12), cell("국정운영 평가", "전체", "잘하고있다", 31.2, 12),
  cell("정당 지지도", "전체", "더불어민주당", 36.4, 14), cell("정당 지지도", "국민의힘", "더불어민주당", 1.0, 14)] };
const kkotText = "다만 더불어민주당 지지층의 긍정 평가는 ARS 82.1%로 여전히 80%대를 유지했다.";
const kf = compareNumbers(kkotText, { statistics: kkot });
greenNamedCells(kf, kkot, kkotText);
assert.equal(kf.find(x => x.article?.quote === "82.1%").status, "충족·일치");

// ⑤ 조사방법: 이번 조사 설명에 '무선 RDD 100%'만 있으면 누락 의심(주황)이 아니라 회색(직접 판단).
const reg = { method: { raw: "무선 ARS", modes: new Set(["ARS"]), channels: new Set(["무선"]) } };
const m = checkMethod("천지일보 의뢰로 코리아정보리서치가 1001명을 대상으로 실시한 조사(무선 RDD 100%·응답률 4.2%)다.", reg, "코리아정보리서치");
assert.equal(m.status, null);
assert.ok(!m.missing && /무선 RDD/.test(m.article?.quote || ""), JSON.stringify(m));
// 아무것도 없으면 예전대로 누락 의심.
assert.equal(checkMethod("코리아정보리서치가 1001명을 대상으로 실시했다.", reg, "코리아정보리서치").missing, true);
console.log("feedback_1222b ok");
