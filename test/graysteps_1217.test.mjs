// 회색 3·4단계 시험(2026-12-17): 겹친 줄 표·같은 값 겹친 줄, 지난 값('○%에서 ○%p 올라'), '부적합'·'적합도', 격차(%p) 마지막 확인,
// 어느 조사인지 모르는 문장의 이름 칸, 개요 끝 심의위원회 안내.
import assert from "node:assert/strict";
import { greenGaps } from "../webservice/lib/gapgreens.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";
import { compareNumbers as reviewNumbers } from "../webservice/lib/numbers.mjs";

const quoteAt = (text, quote, nth = 0) => { let at = -1; for (let i = 0; i <= nth; i++) at = text.indexOf(quote, at + 1); return at; };
const green = (text, quote, row, column, value, nth = 0) => { const at = quoteAt(text, quote, nth);
  return { id: `number-g${at}`, status: "충족·일치", article: { start: at, end: at + quote.length, quote },
    pdf: { role: "statistics", page: 5, rect: [at, 0, at + 1, 1], quote: String(value), table: "정당 지지도", tableId: "5:0", row, column } }; };
const gray = (text, quote, nth = 0, extra = {}) => { const at = quoteAt(text, quote, nth);
  return { id: `number-${at}`, status: "추가 확인 필요", article: { start: at, end: at + quote.length, quote }, pdf: null,
    detail: "격차·증감폭(%p)으로 보이나 어떤 두 수치의 차이인지 확정하지 못했습니다.", comparisonReason: "unresolved_cell", ...extra }; };

// 1) 격차: 확인된 두 숫자의 차이와 정확히 같으면 초록, 다르면 그대로(빨강 없음), 증감 문장은 보지 않음.
{
  const text = "더불어민주당 35%, 국민의힘 26%로 두 당의 격차는 9%p였다. 민주당은 3%p 하락했다.";
  const fs = [green(text, "35%", "전체", "더불어민주당", 35), green(text, "26%", "전체", "국민의힘", 26), gray(text, "9%p"), gray(text, "3%p")];
  greenGaps(fs, text);
  assert.equal(fs[2].status, "충족·일치");
  assert.ok(fs[2].gapCheck && /차이와 정확히 같습니다/.test(fs[2].detail));
  assert.equal(fs[3].status, "추가 확인 필요");
  const wrong = "더불어민주당 35%, 국민의힘 26%로 두 당의 격차는 8%p였다.";
  const ws = [green(wrong, "35%", "전체", "더불어민주당", 35), green(wrong, "26%", "전체", "국민의힘", 26), gray(wrong, "8%p")];
  greenGaps(ws, wrong);
  assert.equal(ws[2].status, "추가 확인 필요");
}
// 2) 근처 초록이 셋 이상이면 우연히 맞는 짝을 고를 수 있어 보지 않는다(갤럽 17392 "각각 8%, 13%, 16% … 차이는 3%포인트").
{
  const text = "오세훈은 각각 8%, 13%, 16%였다. 한동훈의 두 집단 간 선호도 차이는 3%포인트였다.";
  const fs = [green(text, "8%", "중도", "오세훈", 8), green(text, "13%", "약간 보수적", "오세훈", 13), green(text, "16%", "매우 보수적", "오세훈", 16), gray(text, "3%포인트")];
  greenGaps(fs, text);
  assert.equal(fs[3].status, "추가 확인 필요");
}
// 3) 어느 조사 문장인지 모르는 제목 숫자: 이번 조사 문장에서 확인된 같은 칸·같은 값일 때만 초록.
{
  let k = 0;
  const cell = (row, column, value) => ({ value, unit: "%", raw: String(value), table_title: "대통령 국정 평가", row_label: row, column_label: column, page: 10, rect: [k, k, k + 1, ++k], table_id: "10:0" });
  const st = { table_values: [cell("▣ 전체 ▣", "긍정(합)", 29.4), cell("▣ 전체 ▣", "부정(합)", 68.3)] };
  const text = "대통령 긍정평가 29.4% 첫 20%대. 조원씨앤아이 조사에서 긍정평가는 29.4%였다. 한편 리얼미터 조사에서 부정평가는 68.3%였다.";
  const own = { ...gray(text, "29.4%", 1), scope: "own" };
  const head = { ...gray(text, "29.4%", 0), scope: "unclear" };
  const other = { ...gray(text, "68.3%", 0), scope: "other" };
  greenNamedCells([head, own, other], st, text);
  assert.equal(own.status, "충족·일치");
  assert.equal(head.status, "충족·일치");
  assert.equal(head.scope, "own");
  assert.equal(other.status, "추가 확인 필요");
  const alone = { ...gray(text, "29.4%", 0), scope: "unclear" };
  greenNamedCells([alone], st, text);
  assert.equal(alone.status, "추가 확인 필요"); // 이번 조사 문장에서 확인된 칸이 없으면 그대로
}
// 4) 규칙: '부적합' ↔ '비적합(합)', '적합도'는 응답이 아님, '○%에서 ○%p 올라'의 앞 값은 지난 값.
{
  let k = 0;
  const v = (title, row, column, value, page = 12) => ({ value, unit: "%", raw: String(value), context: `${title} / ${row} / ${column}`, table_title: title,
    row_label: row, column_label: column, page, rect: [k, k, k + 1, ++k], table_index: 0, source: "detected_table", verified: false });
  const statistics = { pages: [{ number: 12, text: "" }, { number: 10, text: "" }], table_values: [
    v("한준호 행안부 장관 적합도", "▣ 전체 ▣", "적합(합)", 19.7), v("한준호 행안부 장관 적합도", "▣ 전체 ▣", "비적합(합)", 75.8),
    v("대통령 국정 평가", "▣ 전체 ▣", "긍정(합)", 29.4, 10), v("대통령 국정 평가", "▣ 전체 ▣", "부정(합)", 68.3, 10)] };
  const text = "장관직을 수행하기 부적합하다는 반대 의견이 75.8%로 나타났다. 보수 진영 후보 적합도 총합은 48.7%였다. 부정평가는 61.4%에서 6.9%p 상승했다.";
  const findings = reviewNumbers(text, { statistics });
  const of = q => findings.find(f => f.article?.quote === q);
  assert.notEqual(of("75.8%").status, "수치 불일치"); // '적합(합)' 19.7과 비교해 빨강이 되지 않는다(실제 PDF에선 비적합 75.8 초록)
  assert.ok(!/적합\(합\)/.test(of("75.8%").detail) || /비적합/.test(of("75.8%").detail));
  assert.notEqual(of("48.7%").status, "수치 불일치");
  assert.notEqual(of("61.4%").status, "수치 불일치");
}
// 5) 합계: 바로 앞에 나온 이름만 모두 더한다(갤럽 17392 "범야권 4인(…) 합계는 23%로, 범여권 4인(조국·김민석·강훈식·정청래) 합계인 13%").
{
  let k = 0;
  const v = (column, value) => ({ value, unit: "%", raw: `${value}%`, context: `장래 정치 지도자 선호도 / 전체 / ${column}`, table_title: "장래 정치 지도자 선호도",
    row_label: "전체", column_label: column, page: 14, rect: [k, k, k + 1, ++k], table_index: 0, source: "detected_table", verified: false });
  const statistics = { pages: [{ number: 14, text: "" }], table_values: [v("한동훈", 10), v("오세훈", 8), v("조국", 6), v("김민석", 4), v("장동혁", 4), v("강훈식", 2), v("정청래", 1), v("이준석", 1)] };
  const text = "범야권 4인(한동훈·오세훈·장동혁·이준석)의 선호도 합계는 23%로, 범여권 4인(조국·김민석·강훈식·정청래) 합계인 13%를 앞섰다.";
  const findings = reviewNumbers(text, { statistics });
  const thirteen = findings.find(f => f.article?.quote === "13%");
  assert.equal(thirteen.status, "충족·일치");
  assert.match(thirteen.detail, /6\+4\+2\+1/);
  const wrong = reviewNumbers(text.replace("합계인 13%", "합계인 14%"), { statistics }).find(f => f.article?.quote === "14%");
  assert.notEqual(wrong.status, "충족·일치");
}
console.log("graysteps_1217 ok");
