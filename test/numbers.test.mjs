// 기사 수치 ↔ PDF 대조(초록/빨강/회색) 회귀 테스트.
// 실제 기사 문장을 복사하지 않고, 2026-11-21 실기사(17358·17368) 검증에서 발견한 함정들을
// 재현하도록 직접 만든 문장과 표를 쓴다.
import assert from "node:assert/strict";
import { reviewSources } from "../webservice/lib/review.mjs";
import { compareNumbers } from "../webservice/lib/numbers.mjs";

let rect = 0;
const cell = (title, row, column, value, page = 5) => ({
  value, raw: `${value.toFixed(1)}%`, unit: "%", table_title: title, row_label: row, column_label: column,
  context: `${title} / ${row} / ${column}`, page, rect: [rect, 0, ++rect, 10], source: "detected_table", verified: false,
});
const PARTY = ["더불어민주당", "국민의힘", "조국혁신당", "개혁신당", "기타정당", "없음", "모름"];
const support = {
  합계: [35.3, 44.7, 6.4, 2.2, 1.9, 8.0, 0.5],
  남성: [35.4, 45.7, 7.5, 3.5, 1.1, 6.3, 0.0],
  여성: [35.2, 43.8, 5.3, 1.0, 2.7, 9.6, 1.0],
  "만18~29세": [22.7, 47.6, 5.0, 8.9, 2.7, 6.7, 3.5],
  "40대": [39.6, 33.6, 11.9, 0.0, 3.0, 9.9, 0.0],
  "70대이상": [37.5, 51.3, 2.1, 0.0, 2.3, 6.8, 0.0],
  "전남광주/전북/제주": [59.1, 27.6, 7.3, 0.0, 0.0, 6.0, 0.0],
  "대전/세종/충청/강원": [38.3, 49.1, 2.9, 3.5, 3.6, 2.5, 0.0],
  진보층: [68.7, 10.4, 14.7, 0.3, 0.8, 2.2, 0.9],
  조국: [52.4, 6.3, 39.6, 0.0, 0.9, 0.0, 0.0], // 지지후보별 행 — "조국혁신당" 열과 글자가 겹친다
};
const tableValues = [];
for (const [row, values] of Object.entries(support)) values.forEach((v, i) => tableValues.push(cell("정당 지지도", row, PARTY[i], v)));
// 같은 정당 열을 가진 다른 표(값이 다름) — 기사에서 언급한 "정당 지지도" 표를 골라야 한다.
[30.1, 40.2, 9.9, 3.3, 2.0, 12.0, 2.5].forEach((v, i) => tableValues.push(cell("제23대 총선 정당후보 투표", "합계", PARTY[i], v, 17)));
// 제목에 정당명("국민의힘")이 든 표 — 그 정당명이 기사에 나온다고 이 표를 고르면 안 된다.
[["장동혁", 30.0], ["적합후보없음", 27.2], ["잘모름", 5.2]].forEach(([c, v]) => tableValues.push(cell("국민의힘 당대표 적합도", "전체", c, v, 10)));

const registration = { pages: [{ number: 1, method: "text", words: [], text:
  "조사의뢰자 전국단위 신문 : 가상일보 조사기관명 (주)가상리서치 공동조사기관명 조사지역 전국 2026-11-16 14 시 00 분 ~ 20 시 00 분 조사일시 2026-11-17 10 시 00 분 ~ 12 시 00 분 조사일수 2일 " +
  "조사대상 전국 만 18세 이상 남녀 표본의 크기 구분 조사완료 사례수(명) 전체 1002 1002 조사방법 무선 ARS 조사방법 1 100 % " +
  "피조사자 선정방법 조사대상 전국 만 18세 이상 남녀 무선전화번호 추출틀 RDD 표본추출방법 RDD 피조사자 접촉현황 " +
  "유선 0% 무선 100% 전체 응답률 3.3% 표본오차 95% 신뢰수준에 ±3.1%P" }] };
const questionnaire = { pages: [{ number: 1, method: "text", words: [], text:
  "SQ1. [성별] 성별을 눌러주세요 Q1. [정당 지지도] 선생님께서 평소 마음이 가거나 조금 더 가깝게 느끼는 정당은 어디입니까? 더불어민주당이면 1번" }] };
const pdfs = { registration, questionnaire, statistics: { pages: [{ number: 5, method: "text", text: "", words: [] }], table_values: tableValues } };

const ARTICLE = [
  "가상일보 의뢰로 여론조사기관 가상리서치가 지난 16~17일 전국 만 18세 이상 남녀 1002명을 대상으로 정당 지지도를 물은 결과 국민의힘은 44.7%, 민주당은 35.3%였다. 두 정당의 격차는 9.4%p였다.",
  "이어 조국혁신당 6.4%, 개혁신당 2.2%, 기타 정당 1.9% 순이었다. 지지 정당이 없다는 응답은 8.0%, 모름은 0.5%였다.",
  "남성은 국민의힘 45.7%, 민주당 35.4%였고 여성도 국민의힘이 43.8%로 민주당(35.2%)보다 높았다.",
  "만 18세~20대에서는 국민의힘이 47.6%로 민주당(22.7%)을 앞섰다. 70대 이상은 국민의힘 51.3%, 민주당 37.5%였다.",
  "호남·제주에서는 민주당이 59.1%로 국민의힘(27.6%)을 앞섰고 충청·강원에서는 국민의힘 49.1%, 민주당 38.3%였다.",
  "진보층에서 민주당이 68.7%로 국민의힘(10.4%)을 압도했다. 조국혁신당도 14.7%를 기록했다.",
  "조국혁신당 지지율은 40대(11.9%), 70대 이상(2.1%)으로 나타났다.",
  "이번 조사는 무선 자동응답 방식(100%)으로 실시됐다. 응답률은 3.3%다. 표본오차는 95% 신뢰수준에서 ±3.1%p다.",
].join("\n\n");

function run(text) {
  const findings = reviewSources({ article: { text }, pdfs, kind: "initial" });
  const numbers = findings.filter(f => f.id.startsWith("number-"));
  return { findings, numbers, byQuote: q => numbers.filter(f => f.article.quote === q) };
}
{
  const statistics = { table_values: [cell("정당 지지도", "전체", "더불어민주당", 41.5)] };
  assert.equal(compareNumbers("정당 지지도에서 더불어민주당은 42%였다.", { statistics })[0].status, "충족·일치");
  assert.equal(compareNumbers("정당 지지도에서 더불어민주당은 41%였다.", { statistics })[0].status, "수치 불일치");
}
const mutate = (pairs) => pairs.reduce((t, [a, b]) => { assert.ok(t.includes(a), a); return t.replace(a, b); }, ARTICLE);

{
  const title = "정책 찬반";
  const statistics = { table_values: [cell(title, "전체", "잘 모름 (3)", 9.1), cell(title, "전체", "무응답", 4.4)] };
  const findings = compareNumbers("정책 찬반에서 잘 모르겠다는 응답은 9.1%, 무응답은 4.4%였다.", { statistics });
  assert.deepEqual(findings.map(f => [f.status, f.pdf?.column]), [["충족·일치", "잘 모름 (3)"], ["충족·일치", "무응답"]]);
  const unsupported = compareNumbers("정책 찬반에서 무응답은 9.1%였다.", { statistics: { table_values: statistics.table_values.slice(0, 1) } });
  assert.equal(unsupported[0].status, "추가 확인 필요");
  const combined = compareNumbers("정책 찬반에서 무응답은 9.1%였다.", { statistics: { table_values: [cell(title, "전체", "모름/무응답", 9.1)] } });
  assert.equal(combined[0].status, "충족·일치");

  const untitled = { statistics: { table_values: [0, 1].map(i => ({ ...cell("", "전체", "잘 모름", 9.1), table_index: i })) } };
  const ambiguous = compareNumbers("잘 모르겠다는 응답은 9.1%였다.", untitled)[0];
  assert.equal(ambiguous.comparisonReason, "ambiguous_question");
  assert.match(ambiguous.detail, /5쪽 표 1.*5쪽 표 2/);
  const duplicateTitle = { statistics: { table_values: ["a", "b"].map(table_id => ({ ...cell(title, "전체", "잘 모름", 9.1), table_id })) } };
  assert.equal(compareNumbers("정책 찬반에서 잘 모름은 9.1%였다.", duplicateTitle)[0].status, "추가 확인 필요");
}

// 1) 원문 그대로: 모든 수치가 올바른 칸과 연결되어 초록이어야 한다(빨강·회색 0).
{
  const { numbers, findings } = run(ARTICLE);
  const notGreen = numbers.filter(f => f.status !== "충족·일치").map(f => `${f.article.quote}: ${f.status} ${f.detail}`);
  assert.deepEqual(notGreen, []);
  assert.equal(numbers.length, 30);
  const detail = q => run(ARTICLE).byQuote(q)[0].detail;
  assert.match(detail("6.4%"), /합계 \/ 조국혁신당/);           // "조국" 행으로 오인 금지
  assert.match(detail("59.1%"), /전남광주\/전북\/제주 \/ 더불어민주당/); // 호남·제주 별칭
  assert.match(detail("49.1%"), /대전\/세종\/충청\/강원 \/ 국민의힘/);   // 충청·강원(부분 표기)
  assert.match(detail("47.6%"), /만18~29세 \/ 국민의힘/);       // 만 18세~20대
  assert.match(detail("14.7%"), /진보층 \/ 조국혁신당.*이어받았습니다/); // 앞 문장 행 이어받기
  assert.match(detail("11.9%"), /40대 \/ 조국혁신당/);           // 열 이름 하나 + 행 나열
  assert.match(detail("2.1%"), /70대이상 \/ 조국혁신당/);
  assert.match(detail("8.0%"), /합계 \/ 없음/);
  assert.match(detail("1.9%"), /정당 지지도 \/ 합계 \/ 기타정당/); // 당대표 적합도·총선 표가 아님
  assert.match(detail("3.3%"), /등록현황 응답률/);
  assert.match(detail("3.1%p"), /등록현황 표본오차/);
  assert.match(detail("100%"), /등록현황 무선 비율/);
  assert.match(detail("9.4%p"), /44\.7%·35\.3%의 차이는 9\.4%p/);
  assert.ok(findings.some(f => f.article?.quote === "1002명"), "'1002명'을 '002명'으로 잘라 읽으면 안 됨");
  const date = findings.find(f => f.id === "check-date");
  assert.equal(date.article.quote, "지난 16~17일");
  assert.equal(date.status, "충족·일치");
}

// 2) 일부러 틀린 값: 확실히 같은 칸과 비교되는 경우만 빨강.
{
  const { byQuote, findings } = run(mutate([
    ["남성은 국민의힘 45.7%", "남성은 국민의힘 41.7%"],            // 차이 4.0 → 빨강
    ["국민의힘은 44.7%, 민주당은 35.3%", "국민의힘은 35.3%, 민주당은 44.7%"], // 두 정당 값 뒤바뀜
    ["조국혁신당도 14.7%", "조국혁신당도 16.7%"],                  // 차이 2 → 완벽 일치가 아니므로 빨강(2026-11-25)
    ["격차는 9.4%p", "격차는 8.4%p"],                                // 격차 불일치 → 회색(단정 안 함)
    ["응답률은 3.3%", "응답률은 3.8%"],                              // 등록현황과 다름 → 빨강
    ["±3.1%p", "±3.5%p"],
    ["1002명", "1000명"],
    ["지난 16~17일", "지난 15~16일"],
  ]));
  assert.equal(byQuote("41.7%")[0].status, "수치 불일치");
  assert.equal(byQuote("35.3%")[0].status, "수치 불일치");
  assert.match(byQuote("35.3%")[0].detail, /뒤바뀌었을 수 있음/);
  assert.equal(byQuote("16.7%")[0].status, "수치 불일치");
  assert.equal(byQuote("8.4%p")[0].status, "추가 확인 필요");
  assert.equal(byQuote("3.8%")[0].status, "수치 불일치");
  assert.equal(byQuote("3.5%p")[0].status, "수치 불일치");
  assert.equal(byQuote("1000명")[0].status, "수치 불일치");
  assert.equal(findings.find(f => f.id === "check-date").status, "수치 불일치");
  // 연도·월이 적힌 기사는 연도·월도 비교한다(2026-11-21 외부 검토 지적: 2025년도 "일치"로 나왔음)
  const dateOf = s => run(mutate([["지난 16~17일", s]])).findings.find(f => f.id === "check-date");
  assert.equal(dateOf("2026년 11월 16~17일").status, "충족·일치");
  assert.equal(dateOf("2025년 11월 16~17일").status, "수치 불일치");
  assert.match(dateOf("2025년 11월 16~17일").detail, /다른 부분: 연도/);
  assert.equal(dateOf("2026년 10월 16~17일").status, "수치 불일치");
  assert.match(dateOf("2026년 10월 16~17일").detail, /다른 부분: 월/);
}

// 3) 연결이 불확실하면 빨강으로 단정하지 않는다.
{
  // 행 이름 없이 하위집단 값(70대 이상의 51.3%)을 쓰면 합계 행과 비교되지만, 같은 열 다른 행 값과
  // 같으므로 "행 연결이 틀렸을 수 있음" → 회색.
  const { byQuote } = run(mutate([["70대 이상은 국민의힘 51.3%, 민주당 37.5%였다.", "민주당 37.5%였다."]]) + "\n\n국민의힘 51.3%로 집계됐다.");
  assert.equal(byQuote("51.3%")[0].status, "추가 확인 필요");
  assert.match(byQuote("51.3%")[0].detail, /행 연결이 틀렸을 수/);
  // 다른 선거 결과를 인용한 문장은 빨강 금지.
  const other = run(ARTICLE + "\n\n지난 총선에서 국민의힘은 30.0%를 얻었다.");
  assert.equal(other.byQuote("30.0%")[0].status, "추가 확인 필요");
  // 이전 조사 대비 증감폭(%p)은 이번 결과표에 없는 값 → "비해당"(대조 대상 아님, 빨강 금지).
  const change = run(ARTICLE + "\n\n지난 조사 대비 국민의힘은 2.1%p 상승했다.");
  assert.equal(change.byQuote("2.1%p")[0].status, "비해당");
}

// 4) 조사의뢰자·조사기관: (주) 등 법인 표기는 빼고 실제 이름을 대조한다.
{
  const check = (text, id) => run(text).findings.find(f => f.id === `check-${id}`);
  assert.equal(check(ARTICLE, "agency").status, "충족·일치");
  assert.equal(check(ARTICLE, "agency").article.quote, "가상리서치");
  assert.equal(check(ARTICLE, "requester").status, "충족·일치");
  assert.equal(check(ARTICLE, "requester").article.quote, "가상일보");
  // 다른 기관명이 적혀 있고 등록 기관명은 사진 설명에만 있으면 확정하지 않는다.
  const caption = mutate([["여론조사기관 가상리서치가", "여론조사기관 다른리서치가"]]) + "\n\n(가상리서치 제공)";
  assert.equal(check(caption, "agency").status, "추가 확인 필요");
  assert.match(check(caption, "agency").detail, /소개된 문장이 아닙니다/);
}

// 5) ③⑤⑥⑧⑪ 내용 대조, ⑦⑨⑩⑫ 수치 대조 연결 (2026-11-21)
{
  const WITH_RDD = mutate([["무선 자동응답 방식(100%)", "무선 RDD 자동응답 방식(100%)"],
    ["정당 지지도를 물은 결과", "'평소 마음이 가거나 조금 더 가깝게 느끼는 정당'을 물은 결과"]]);
  const checks = text => Object.fromEntries(run(text).findings.filter(f => f.id.startsWith("check-")).map(f => [f.id.slice(6), f]));
  const ok = checks(WITH_RDD);
  for (const id of ["region", "target", "method", "sample_size", "sampling_method", "response_rate", "margin_of_error", "questions", "wireless_rate"])
    assert.equal(ok[id].status, "충족·일치", `${id}: ${ok[id].detail}`);
  assert.equal(ok.target.article.quote, "전국 만 18세 이상 남녀");
  assert.equal(ok.method.article.quote, "자동응답");
  assert.equal(ok.margin_of_error.article.quote, "3.1%p");
  assert.equal(ok.questions.pdf.role, "questionnaire");
  // 원래 기사(질문 문구를 풀어 씀)는 ⑪ 회색, RDD가 없으면 ⑧ 누락 의심
  assert.equal(checks(ARTICLE).questions.status, "추가 확인 필요");
  assert.equal(checks(ARTICLE).sampling_method.status, "누락 의심");
  // 일부러 틀린 내용 → 해당 항목만 빨강(내용 불일치)
  const bad = (pairs, id) => checks(pairs.reduce((t, [a, b]) => { assert.ok(t.includes(a), a); return t.replace(a, b); }, WITH_RDD))[id];
  assert.equal(bad([["16~17일 전국 만 18세", "16~17일 부산 거주 만 18세"]], "region").status, "내용 불일치");
  assert.equal(bad([["전국 만 18세 이상", "전국 만 19세 이상"]], "target").status, "내용 불일치");
  assert.equal(bad([["RDD 자동응답", "RDD 전화면접"]], "method").status, "내용 불일치");
  assert.equal(bad([["무선 RDD", "유선 RDD"]], "method").status, "내용 불일치");
  assert.equal(bad([["무선 RDD", "무선 가상번호"]], "sampling_method").status, "내용 불일치");
  assert.equal(bad([["무선 RDD", "유·무선 RDD"]], "method").status, "추가 확인 필요"); // 일부만 일치
  assert.equal(bad([["95% 신뢰수준에서 ", ""]], "margin_of_error").status, "추가 확인 필요");
  assert.equal(bad([["응답률은 3.3%", "응답률은 3.8%"]], "response_rate").status, "수치 불일치");
  // 함정: 다른 조사 설명·홈페이지 안내 문장은 빨강을 만들지 않는다
  const para = s => `\n\n${s}`;
  const trap = checks(WITH_RDD + para("한편 지난 조사는 서울 거주 만 19세 이상 500명을 대상으로 유선 전화면접 방식, 가상번호로 진행됐다.") +
    para("자세한 내용은 중앙선거여론조사심의위원회 인터넷 홈페이지를 참조하면 된다."));
  for (const id of ["region", "target", "method", "sampling_method", "sample_size"]) assert.equal(trap[id].status, "충족·일치", `trap ${id}: ${trap[id].detail}`);
  assert.equal(run(WITH_RDD + para("한편 지난 조사는 서울 거주 만 19세 이상 500명을 대상으로 진행됐다.")).byQuote("500명")[0].status, "추가 확인 필요");
  // 조사방법 문장이 없고 홈페이지 안내만 있으면 누락 의심(인터넷조사로 오인 금지)
  const noMethod = checks(WITH_RDD.replace("이번 조사는 무선 RDD 자동응답 방식(100%)으로 실시됐다. ", "") + para("자세한 내용은 인터넷 홈페이지 참조."));
  assert.equal(noMethod.method.status, "누락 의심");
  assert.equal(noMethod.wireless_rate.status, "비해당"); // 무선 100% 전화조사 → ⑫ 기재 의무 없음
}

// 6) 자동 찾기로 새 기사들을 돌려 보다 발견한 거짓 빨강(2026-11-21, 천지일보·에브리뉴스·미디어워치 후보 전체 검토)
{
  const EVAL = ["긍정평가(+)", "부정평가(+)", "매우잘함", "잘하는편", "잘못하는편", "매우잘못함"];
  const evalRows = { 전체: [35.0, 61.9, 25.5, 9.5, 10.6, 51.3], "30대": [24.6, 74.1, 14.0, 10.6, 12.0, 62.1], 민주당지지층: [86.7, 11.8, 28.1, 58.6, 5.0, 6.8] };
  const values = [...tableValues];
  for (const [row, vals] of Object.entries(evalRows)) vals.forEach((v, i) => values.push(cell("국정운영 평가", row, EVAL[i], v, 8)));
  [["신뢰", 35.8], ["불신", 61.7]].forEach(([c, v]) => values.push(cell("국정운영 신뢰", "합계", c, v, 15)));
  values.push(cell("표본설계", "합계", "오세훈", 232283, 3)); // 단위가 %로 잘못 붙은 사례 수 칸
  const pdfs2 = { ...pdfs, statistics: { ...pdfs.statistics, table_values: values } };
  const own = "가상일보 의뢰로 가상리서치가 지난 16~17일 전국 만 18세 이상 남녀 1002명을 대상으로 조사했다.";
  const run2 = text => {
    const findings = reviewSources({ article: { text: `${own}\n\n${text}` }, pdfs: pdfs2, kind: "initial" });
    const numbers = findings.filter(f => f.id.startsWith("number-"));
    return { findings, statusOf: q => numbers.find(f => f.article.quote === q)?.status };
  };
  // 괄호 속 세부 보기: 이름("긍정평가")과 숫자가 공백 없이 붙어도 다음 숫자로 이름이 넘어가면 안 됨 + '매우 잘하고 있다' 별칭
  let r = run2("국정운영평가는 긍정평가 35.0%('매우 잘하고 있다' 25.5% + '잘하는 편이다' 9.5%), 부정평가 61.9%('매우 잘못하고 있다' 51.3% + '잘못하는 편이다' 10.6%)였다.");
  for (const q of ["35.0%", "25.5%", "9.5%", "61.9%", "51.3%", "10.6%"]) assert.equal(r.statusOf(q), "충족·일치", q);
  // 뒤에 오는 이름이 자기 숫자를 가지면 그 이름은 앞 숫자의 것이 아님
  r = run2("세부적으로는 '아주 좋음' 25.5%, '잘하는 편' 9.5%였다.");
  assert.notEqual(r.statusOf("25.5%"), "수치 불일치");
  // 부정 표현("신뢰하지 않는다")은 '신뢰' 칸이 아님
  r = run2("국정운영 신뢰도는 신뢰한다는 응답이 35.8%, 신뢰하지 않는다는 응답은 61.7%였다.");
  assert.equal(r.statusOf("35.8%"), "충족·일치");
  assert.equal(r.statusOf("61.7%"), "충족·일치"); // "신뢰하지 않는다" → '불신' 칸
  // "국민 10명 중 6명"은 표본 수가 아님
  r = run2("국민 10명 중 6명 이상이 국정운영을 신뢰하지 않았다.");
  assert.notEqual(r.statusOf("10명"), "수치 불일치");
  assert.notEqual(r.findings.find(f => f.id === "check-sample_size").status, "수치 불일치");
  // 어림 표현은 정확한 값과 비교하지 않음(대조군: 정확한 값이 틀리면 빨강)
  assert.notEqual(run2("국정운영 평가에서 30대의 부정평가는 70%를 웃돌았다.").statusOf("70%"), "수치 불일치");
  assert.equal(run2("국정운영 평가에서 30대의 부정평가는 69.0%였다.").statusOf("69.0%"), "수치 불일치");
  // 100을 넘는 "%" 칸(표본설계 사례 수)과는 비교하지 않음
  assert.notEqual(run2("오세훈 19.6%로 집계됐다.").statusOf("19.6%"), "수치 불일치");
  // 행을 못 읽었는데 기사 값이 다른 행·다른 열에 그대로 있으면 단정하지 않음
  assert.notEqual(run2("국정운영 평가에서 긍정평가는 58.6%였다.").statusOf("58.6%"), "수치 불일치");
  // 여러 조사를 함께 다룬 기사: 다른 조사 문장은 빨강 금지, 이번 조사 문장의 틀린 값은 그대로 빨강
  r = run2([
    "먼저 <다른일보> 의뢰 리얼미터 조사(11월 12~13일, 1004명 대상)에서 국민의힘은 30.0%, 민주당은 50.0%였다. 응답률은 2.0%다.",
    "또 <가상일보> 의뢰 가상리서치 조사(11월 16~17일, 1002명 대상) 정당 지지도에서는 국민의힘이 40.0%로 민주당(35.3%)을 앞섰다.",
    "미디어토마토 조사에서 국민의힘은 39.4%였다.",
  ].join("\n\n"));
  for (const q of ["30.0%", "50.0%", "2.0%", "1004명", "39.4%"]) assert.notEqual(r.statusOf(q), "수치 불일치", q);
  { const x = r.findings.find(f => f.article?.quote === "40.0%"); assert.equal(x.status, "수치 불일치", x.detail); }
  assert.equal(r.statusOf("35.3%"), "충족·일치");
  const sample = r.findings.find(f => f.id === "check-sample_size");
  assert.equal(sample.status, "충족·일치", sample.detail);
}

// 7) 회색으로 남던 것 잡기(2026-11-21, 천지일보·에브리뉴스 후보 기사 전수 점검): 행 이름 뒤 숫자, 멀리 있는 행,
//    무당층·부동층·지지정당 모름 행, 자당, 성+직함 줄임, 제목 앞 수식어, 문장을 넘는 격차, 오차범위 밖 격차
{
  const PARTY2 = ["더불어민주당", "국민의힘", "없음"];
  const values = [...tableValues];
  const rows = [["합계", [31.5, 47.4, 6.4]], ["진보층", [70.0, 14.7, 3.0]], ["모름", [20.4, 51.9, 9.9]], ["더불어민주당", [83.0, 4.2, 2.0]],
    ["국민의힘", [1.0, 92.9, 1.5]], ["지지정당없음", [12.5, 35.8, 40.5]], ["모름", [10.0, 30.0, 50.0]], ["매우 잘함", [60.0, 20.0, 5.0]], ["모름", [33.0, 33.0, 30.0]]];
  for (const [row, vals] of rows) vals.forEach((v, i) => values.push(cell("총선 투표", row, PARTY2[i], v, 17)));
  const CANDS = ["오세훈", "한동훈", "한병도", "김민석"];
  [["합계", [20.0, 15.0, 3.0, 14.1]], ["남성", [24.1, 15.6, 2.0, 16.0]]].forEach(([row, vals]) => vals.forEach((v, i) => values.push(cell("차기 대선후보 적합도", row, CANDS[i], v, 9))));
  [["합계", [15.7, 10.5]]].forEach(([row, vals]) => vals.forEach((v, i) => values.push(cell("범여권 대선후보 적합도", row, ["김민석", "조국"][i], v, 11))));
  const EVAL = ["긍정평가(+)", "부정평가(+)"];
  [["전체", [35.0, 61.9]], ["30대", [24.6, 74.1]]].forEach(([row, vals]) => vals.forEach((v, i) => values.push(cell("국정운영 평가", row, EVAL[i], v, 8))));
  const pdfs3 = { ...pdfs, statistics: { ...pdfs.statistics, table_values: values } };
  const own = "가상일보 의뢰로 가상리서치가 지난 16~17일 전국 만 18세 이상 남녀 1002명을 대상으로 조사했다.";
  const status = (text, q) => reviewSources({ article: { text: `${own}\n\n${text}` }, pdfs: pdfs3, kind: "initial" })
    .find(f => f.id.startsWith("number-") && f.article.quote === q)?.status;
  const green = (text, ...qs) => qs.forEach(q => assert.equal(status(text, q), "충족·일치", `${q} | ${text}`));
  green("정당 지지도에서 조국혁신당은 남성 7.5%, 여성 5.3%였다.", "7.5%", "5.3%");                         // 행 이름 바로 뒤 숫자
  green("정당 지지도에서 만 18세~20대는 국민의힘 47.6%였다. 지지세가 가장 강했다. 개혁신당은 8.9%였다.", "8.9%"); // 두 문장 앞의 행
  green("총선 투표에서 이념 성향을 정하지 않은 부동층은 국민의힘 51.9%, 민주당 20.4%였다.", "51.9%", "20.4%");
  green("총선 투표에서 지지 정당이 없는 무당층은 투표할 후보가 없다는 응답이 40.5%였다. 국민의힘은 35.8%였다.", "40.5%", "35.8%");
  green("총선 투표에서 지지 정당을 모른다는 응답층은 국민의힘 30.0%였다.", "30.0%");
  green("총선 투표에서 무당층은 6.4%였다.", "6.4%");                                                    // 뒤에 열 이름이 없으면 '없음' 열
  green("총선 투표에서 국민의힘 지지층의 92.9%, 민주당 지지층의 83.0%가 자당 후보에게 투표하겠다고 했다.", "92.9%", "83.0%");
  green("차기 대선후보 적합도는 오세훈 서울시장 20.0%, 한동훈 무소속 의원 15.0%, 한병도 원내대표 3.0%였다. 남성에서는 오 시장 24.1%, 한 의원 15.6%, 한 원내대표 2.0%였다.",
    "24.1%", "15.6%", "2.0%");
  green("범여권 성향 차기 대선후보 적합도에서 김민석 대표는 15.7%, 조국 원장은 10.5%였다.", "15.7%");   // '차기 …' 표가 아니라 범여권 표
  green("국정운영 평가에서 30대는 부정평가가 74.1%로 가장 높았다. 긍정평가는 24.6%로 두 응답의 격차는 49.5%p였다.", "49.5%p");
  green("국정운영 평가에서 긍정평가 35.0%, 부정평가 61.9%였다. 부정평가가 긍정평가 대비 오차범위 밖 26.9%p 앞섰다.", "26.9%p");
  // 겹친 행('모름'이 여러 구분에)·멀리 이어받은 행은 값이 달라도 빨강으로 단정하지 않는다
  assert.notEqual(status("정당 지지도에서 만 18세~20대는 국민의힘 47.6%였다. 지지세가 가장 강했다. 개혁신당은 20.0%였다.", "20.0%"), "수치 불일치");
}

// 17361: 비슷한 두 표에서 제목으로 문항을 고르고 전체·지지층·교차집단을 구분한다.
{
  const title = "장동혁 체제의 차기 총선 전망";
  const other = "김민석 체제의 차기 총선 전망";
  const values = [
    cell(title, "전체", "낮다", 54.6, 33), cell(title, "전체", "높다", 31.8, 33),
    cell(title, "전체", "다소 높다", 12.2, 33),
    cell(title, "국민의힘", "낮다", 40.6, 34), cell(title, "30대남성", "낮다", 48.1, 33),
    cell(title, "30대남성", "높다", 48.1, 33), cell(other, "전체", "낮다", 60.6, 31),
  ];
  const sources = { ...pdfs, statistics: { ...pdfs.statistics, table_values: values } };
  const review = text => reviewSources({ article: { text }, pdfs: sources, kind: "initial" });
  const number = (findings, quote) => findings.find(f => f.id.startsWith("number-") && f.article?.quote === quote);
  const findings = review("장동혁 체제 국민의힘 총선 승리 가능성 낮다 54.6%.\n다소 높다 12.2%, 긍정적 전망 31.8%에 그쳐 낮다는 응답이 높다는 응답보다 22.8%포인트(p) 앞섰다.\n국민의힘 지지층은 낮다(40.6%)도 40% 상회했다.\n30대 남성선 48.1% 동률이었다. 지난 16일부터 17일까지 조사했다.");
  for (const [quote, page] of [["54.6%", 33], ["31.8%", 33], ["22.8%포인트(p)", 33], ["40%", 34], ["48.1%", 33]]) {
    const finding = number(findings, quote);
    assert.equal(finding.status, "충족·일치", finding.detail);
    assert.equal(finding.pdf.page, page, quote);
  }
  assert.equal(findings.find(f => f.id === "check-date").status, "충족·일치");
  assert.equal(number(review("장동혁 체제 국민의힘 총선 승리 가능성 낮다 60.6%."), "60.6%").status, "수치 불일치");
  assert.equal(number(review("장동혁 체제에서 낮다 54.6%, 높다 31.8%였다. 전주 대비 22.8%p 상승했다."), "22.8%p").status, "비해당");
}

console.log("numbers tests passed");

// 2026-11-27 '숫자 바꿔 보기' 점검(17368): "18~20대 역시 부정평가가 71.3%"의 행은 이 문장의 '18~20대'다. 숫자만 바꾸면
// 앞 문장에서 이어받은 '30대' 행으로 근거가 넘어가던 문제(값으로 칸을 고름). 숫자가 달라도 근거 칸은 그대로여야 한다.
{
  const values = [["30대", 70.0, 73.5], ["만18~29세", 25.1, 71.3], ["전체", 40.2, 55.0]].flatMap(([row, good, bad]) =>
    [cell("이재명 대통령 국정수행평가", row, "긍정평가", good, 7), cell("이재명 대통령 국정수행평가", row, "부정평가", bad, 7)]);
  const own = { registration, questionnaire, statistics: { pages: [], table_values: values } };
  const text = "연령별로 보면 30대의 부정평가는 73.5%로 전 연령대 가운데 가장 높았다. 18~20대 역시 부정평가가 71.3%를 기록했다.";
  for (const [value, green] of [["71.3%", true], ["78.3%", false]]) {
    const t = text.replace("71.3%", value);
    const f = reviewSources({ article: { text: t }, pdfs: own, kind: "initial" }).find(x => x.article?.quote === value);
    assert.equal(f.status === "충족·일치", green, `${value}: ${f.status} ${f.detail}`);
    assert.equal(f.pdf?.row, "만18~29세", `${value}: ${f.pdf?.row} ${f.detail}`);
    assert.notEqual(f.status, "수치 불일치", `${value}: ${f.detail}`);
  }
}

// 2026-12-02 담당자 의견(리서치뷰 17388·여론조사꽃 17385): 무당층은 결과표에 따라 '없음'·'없음/모름'(합친 칸)·'없음+모름'(따로 있는 두 칸의 합)
// 어느 쪽일 수도 있다. 값이 같은 쪽이 있으면 초록, 없으면 회색이다(빨강 금지). 지지정당별 '없음/모름' 행도 무당층이다.
{
  const status = (values, text, quote) => {
    const f = compareNumbers(text, { statistics: { table_values: values } }).find(x => x.article?.quote === quote);
    return [f.status, f.detail];
  };
  const viewTitle = "정당지지도";
  const view = [["더불어민주당", 30.6], ["국민의힘", 34.9], ["없음", 17.2], ["모름", 1.1], ["없음/모름", 18.3]].map(([c, v]) => cell(viewTitle, "전 체", c, v, 8));
  const viewText = "정당 지지도는 민주당 30.6%, 국민의힘 34.9%, 무당층 18.3%로 나타났다.";
  assert.equal(status(view, viewText, "18.3%")[0], "충족·일치", status(view, viewText, "18.3%")[1]);
  assert.equal(status(view, viewText.replace("18.3%", "17.2%"), "17.2%")[0], "충족·일치");
  assert.notEqual(status(view, viewText.replace("18.3%", "19.4%"), "19.4%")[0], "수치 불일치");

  const flower = [["더불어민주당", 36.6], ["국민의힘", 41.8], ["진보당", 0.8], ["지지정당없음", 3.7], ["잘모름", 0.6]].map(([c, v]) => cell("정당지지도", "전체", c, v, 8));
  const flowerText = "정당 지지도는 국민의힘이 41.8%, 개혁신당은 2.8%, 진보당은 0.8%, 무당층은 4.3%로 조사됐다.";
  const [sum, sumDetail] = status(flower, flowerText, "4.3%");
  assert.equal(sum, "충족·일치", sumDetail);
  assert.match(sumDetail, /3\.7.*0\.6/);
  assert.equal(status(flower, flowerText.replace("4.3%", "3.7%"), "3.7%")[0], "충족·일치");
  assert.notEqual(status(flower, flowerText.replace("4.3%", "5.0%"), "5.0%")[0], "수치 불일치");

  const frame = "2028총선 프레임 공감도";
  const frameValues = [["2026년 11월(11/28~30)", 32.5, 56.4], ["중도", 35.2, 53.4], ["더불어민주당", 76.7, 16.6], ["국민의힘", 3.5, 90.3], ["없음/모름", 16.5, 59.1]]
    .flatMap(([row, a, b]) => [cell(frame, row, "정부·여당 지원론", a, 11), cell(frame, row, "정부·여당 심판론", b, 11)]);
  const frameText = "총선 프레임 공감도에서 중도층에서는 지원론 35.2%, 심판론 53.4%로 심판론이 높았다. 무당층에서도 지원론 16.5%, 심판론 59.1%로 조사됐다.";
  for (const q of ["16.5%", "59.1%"]) assert.equal(status(frameValues, frameText, q)[0], "충족·일치", `${q}: ${status(frameValues, frameText, q)[1]}`);
}
console.log("numbers 12-02 partyless tests passed");

// 2026-12-02 담당자 의견(리서치뷰 17388): 기사가 숫자 앞에 다른 시점("2016년 10월 말(30.3%)", "9월 39.0%")을 적으면 이번 조사 값과
// 비교해 빨강을 내면 안 된다. 결과표에 'YYYY년 M월(m/d~d)' 월별 줄이 있으면 그 줄과 대조해 같을 때만 초록이고, 이번 조사 줄은 전체 줄로 쓴다.
{
  const reg = { pages: [{ number: 1, method: "text", words: [], text: "조사기관명 (주)리서치뷰 조사지역 전국 조사일시 2026-11-28 11 시 00 분 ~ 21 시 00 분 2026-11-30 11 시 00 분 ~ 21 시 00 분 조사일수 3일" }] };
  const title = "이재명 대통령 직무평가";
  const rows = [["2025년 8월(8/29~31)", 53.1, 43.9], ["2026년 8월(8/29~31)", 36.2, 61.1], ["2026년 9월(9/28~30)", 37.6, 60.3],
    ["2026년 10월(11/07~08)", 34.7, 62.8], ["2026년 11월(11/28~30)", 34.0, 63.2], ["18/20대", 20.7, 74.2]];
  const trend = rows.flatMap(([row, a, b]) => [cell(title, row, "잘함", a, 7), cell(title, row, "잘못함", b, 7)]);
  const party = [["더불어민주당", 30.6], ["국민의힘", 34.9]].map(([c, v]) => cell("정당지지도", "전 체", c, v, 8));
  const judge = (text, quote, values = trend) => {
    const f = compareNumbers(text, { registration: reg, statistics: { table_values: values } }).find(x => x.article?.quote === quote);
    return { status: f.status, row: f.pdf?.row, detail: f.detail };
  };
  const green = (text, quote, row, values) => { const r = judge(text, quote, values); assert.equal(r.status, "충족·일치", `${quote}: ${r.detail}`); if (row) assert.equal(r.row, row, `${quote}: ${r.detail}`); };
  const notRed = (text, quote, values) => { const r = judge(text, quote, values); assert.notEqual(r.status, "수치 불일치", `${quote}: ${r.detail}`); assert.notEqual(r.status, "충족·일치", `${quote}: ${r.detail}`); };
  green("대통령 직무 긍정평가는 8월 36.2%로 주저앉았다.", "36.2%", "2026년 8월(8/29~31)");
  green("대통령 직무 긍정평가는 지난해 8월 53.1%였다.", "53.1%", "2025년 8월(8/29~31)");
  notRed("대통령 직무 긍정평가는 8월 50.0%로 주저앉았다.", "50.0%");
  green("대통령 직무 긍정평가는 이번 조사에서 34.0%였다.", "34.0%");
  green("대통령 직무 긍정평가는 지난달 초 34.7%를 거쳐 이번에 34.0%까지 내려왔다.", "34.7%", "2026년 10월(11/07~08)");
  green("대통령 직무 긍정평가는 11월 초 34.7%, 11월 말 34.0%였다.", "34.7%", "2026년 10월(11/07~08)");
  green("대통령 직무 긍정평가는 11월 초 34.7%, 11월 말 34.0%였다.", "34.0%");
  notRed("대통령 직무 긍정평가는 2016년 10월 말(30.3%) 이후 가장 낮다.", "30.3%");
  const both = [...trend, ...party];
  notRed("국민의힘 지지율은 9월 39.0%, 11월 초 36.9%, 11월 말 34.9%로 낮아졌다.", "39.0%", both);
  notRed("국민의힘 지지율은 9월 39.0%, 11월 초 36.9%, 11월 말 34.9%로 낮아졌다.", "36.9%", both);
  green("국민의힘 지지율은 9월 39.0%, 11월 초 36.9%, 11월 말 34.9%로 낮아졌다.", "34.9%", null, both);
  notRed("민주당 지지율은 2016년 10월 말(30.3%) 이후 10년 만의 최저다.", "30.3%", both);
}
console.log("numbers 12-02 period tests passed");

// 2026-12-02 담당자 의견(리서치뷰 17388, 17386): "민주당·조국혁신당·진보당의 지지율 합계는 41.1%"(30.6+9.0+1.5),
// "'적합한 후보가 없다'와 '잘 모르겠다'를 합친 응답은 12.0%"(8.7+3.3)는 칸 여러 개의 합이다. 더해서 같으면 초록, 다르면 회색(빨강 금지).
{
  const party = [["더불어민주당", 30.6], ["국민의힘", 34.9], ["조국혁신당", 9.0], ["진보당", 1.5]].map(([c, v]) => cell("정당지지도", "전 체", c, v, 8));
  const candidates = [["오세훈", 18.2], ["적합후보없음", 8.7], ["잘모르겠음", 3.3]].map(([c, v]) => cell("차기 대선 후보 적합도", "전체", c, v, 23));
  const values = [...party, ...candidates];
  const judge = (text, quote) => compareNumbers(text, { statistics: { table_values: values } }).find(x => x.article?.quote === quote);
  const sum = judge("그러나 민주당·조국혁신당·진보당의 지지율 합계는 41.1%로 2024년 4월 이후 최저였다.", "41.1%");
  assert.equal(sum.status, "충족·일치", sum.detail);
  assert.match(sum.detail, /30\.6\+9\.0\+1\.5/);
  const wrong = judge("그러나 민주당·조국혁신당·진보당의 지지율 합계는 45.1%로 2024년 4월 이후 최저였다.", "45.1%");
  assert.notEqual(wrong.status, "수치 불일치", wrong.detail);
  const both = judge("차기 대선 후보 적합도에서 '적합한 후보가 없다'와 '잘 모르겠다'를 합친 응답은 12.0%였다.", "12.0%");
  assert.equal(both.status, "충족·일치", both.detail);
  // 합계 낱말이 있어도 칸 하나와 같으면 그대로 초록(기존 판정 유지).
  const single = judge("국민의힘 지지율은 34.9%로 양당 지지율을 합친 것보다 낮았다.", "34.9%");
  assert.equal(single.status, "충족·일치", single.detail);
}
console.log("numbers 12-02 sum tests passed");

// 2026-12-02 담당자 의견(리서치뷰 17388 11쪽): 줄 이름 "18/20대"·"70대+"를 기사 "20대"·"18·20대"·"70대 이상"과 맞추고,
// "경기·인천 역시 심판론 59.4%, 지원론 29.3%"처럼 '역시' 뒤 숫자도 같은 집단(경기/인천)으로 본다.
{
  const title = "총선 프레임 공감도";
  const rows = [["전체", 56.4, 32.5], ["서울", 60.4, 32.1], ["경기/인천", 59.4, 29.3], ["18/20대", 68.2, 15.2], ["30대", 68.0, 23.2],
    ["60대", 52.4, 34.9], ["70대+", 50.3, 36.8]];
  const values = rows.flatMap(([row, a, b]) => [cell(title, row, "정부·여당심판론", a, 11), cell(title, row, "정부·여당지원론", b, 11)]);
  const judge = (text, quote) => compareNumbers(text, { statistics: { table_values: values } }).find(x => x.article?.quote === quote);
  const green = (text, quote, row) => { const f = judge(text, quote); assert.equal(f.status, "충족·일치", `${quote}: ${f.detail}`); assert.equal(f.pdf.row, row, `${quote}: ${f.detail}`); };
  const t1 = "서울은 심판론 60.4%, 지원론 32.1%로 각각 나타났다. 또 경기·인천 역시 심판론 59.4%, 지원론 29.3%로 각각 나타났다.";
  green(t1, "29.3%", "경기/인천");
  const t2 = "특히 20대(지원론 15.2% vs 심판론 68.2%)는 심판론이 무려 4배 이상, 30대(지원론 23.2% vs 심판론 68.0%)는 3배 정도 앞섰다. 70대 이상(지원론 36.8% vs 심판론 50.3%)도 심판론이 높았다.";
  green(t2, "15.2%", "18/20대");
  green(t2, "68.2%", "18/20대");
  green(t2, "36.8%", "70대+");
  green(t2, "50.3%", "70대+");
  const wrong = judge("특히 20대(지원론 19.2% vs 심판론 68.2%)는 심판론이 무려 4배 이상이었다.", "19.2%");
  assert.notEqual(wrong.status, "충족·일치", wrong.detail);
}
console.log("numbers 12-02 row label tests passed");

// 2026-12-02 담당자 의견(여론조사꽃 17385): "권역별 긍정·부정평가는 서울 31.6%·67.9%, 인천·경기 36.5%·62.9%"는 앞의 응답 이름 두 개와
// 집단마다 '·'로 이은 숫자 두 개를 순서대로 짝짓는다. 값이 같을 때만 초록이고, 다르면 회색(빨강 금지).
// 안전장치: 앞 문장 행을 이어받았는데 이 문장에 다른 지역 낱말이 있으면 빨강을 내지 않는다.
{
  const title = "국정운영 평가";
  const values = [["전체", 37.4, 62.2], ["서울", 31.6, 67.9], ["인천·경기", 36.5, 62.9], ["대전·세종·충청", 42.8, 57.2]]
    .flatMap(([row, a, b]) => [cell(title, row, "잘하고있다", a, 12), cell(title, row, "잘못하고있다", b, 12)]);
  const judge = (text, quote) => compareNumbers(text, { statistics: { table_values: values } }).find(x => x.article?.quote === quote);
  const text = "권역별 긍정·부정평가는 서울 31.6%·67.9%, 인천·경기 36.5%·62.9%, 대전·세종·충청 42.8%·57.2%였다.";
  for (const [quote, row, column] of [["31.6%", "서울", "잘하고있다"], ["67.9%", "서울", "잘못하고있다"], ["62.9%", "인천·경기", "잘못하고있다"], ["42.8%", "대전·세종·충청", "잘하고있다"]]) {
    const f = judge(text, quote);
    assert.equal(f.status, "충족·일치", `${quote}: ${f.detail}`);
    assert.equal(f.pdf.row, row, f.detail);
    assert.match(f.detail, new RegExp(column));
  }
  const wrong = judge(text.replace("62.9%", "66.9%"), "66.9%");
  assert.notEqual(wrong.status, "수치 불일치", wrong.detail);
  assert.notEqual(wrong.status, "충족·일치", wrong.detail);
  const guard = judge("서울의 부정평가는 67.9%였다. 인천쪽 부정평가는 60.9%였다.", "60.9%");
  assert.notEqual(guard.status, "수치 불일치", guard.detail);
}
console.log("numbers 12-02 paired list tests passed");

// 2026-12-02 회귀 점검(갤럽 17380 AI 요약 기사): 본문 끝 "출처" 아래 번호 붙은 다른 기사 제목("尹 지지율 … 국힘 32% [한국갤럽]")의
// 숫자는 이 기사 수치가 아니다. 대조하지 않는다.
{
  const values = [cell("정당지지도", "전체", "국민의힘", 30, 13)];
  const text = "정당 지지도는 국민의힘 30%로 집계됐다고 합니다.\n출처\n1.\n‘순방 중’ 尹 지지율 1%p 내린 30%…민주 37%, 국힘 32% [한국갤럽]\n2.\n尹 지지도 34.5% 최대현안은 '경제'";
  const f = compareNumbers(text, { statistics: { table_values: values } });
  assert.ok(!f.some(x => x.article?.quote === "32%" && x.status === "수치 불일치"), JSON.stringify(f.map(x => [x.article?.quote, x.status])));
  assert.equal(f.find(x => x.article?.quote === "30%").status, "충족·일치");
}
console.log("numbers 12-02 source list tests passed");

// 2026-12-02 리서치뷰 17388 추이 서술: 시점만 있고 응답 이름이 없는 숫자("그러나 8월 36.2%로 다시 주저앉았다")는 같은 문단 앞 문장의
// 응답 이름('긍정평가')을 이어받아 그 시점 줄과 비교한다. 값이 다르면 회색(빨강 금지).
{
  const reg = { pages: [{ number: 1, method: "text", words: [], text: "조사일시 2026-11-28 11 시 00 분 ~ 21 시 00 분 2026-11-30 11 시 00 분 ~ 21 시 00 분" }] };
  const title = "이재명 대통령 직무평가";
  const values = [["2026년 8월(8/29~31)", 36.2, 61.1], ["2026년 9월(9/28~30)", 37.6, 60.3], ["2026년 11월(11/28~30)", 34.0, 63.2]]
    .flatMap(([row, a, b]) => [cell(title, row, "잘함", a, 7), cell(title, row, "잘못함", b, 7)]);
  const judge = (text, quote) => compareNumbers(text, { registration: reg, statistics: { table_values: values } }).find(x => x.article?.quote === quote);
  const text = "대통령 직무 긍정평가는 7월 44.6%로 소폭 반등했다. 그러나 8월 36.2%로 다시 주저앉았다.";
  const f = judge(text, "36.2%");
  assert.equal(f.status, "충족·일치", f.detail);
  assert.equal(f.pdf.row, "2026년 8월(8/29~31)");
  const g = judge(text.replace("36.2%", "39.2%"), "39.2%");
  assert.notEqual(g.status, "수치 불일치", g.detail);
}
console.log("numbers 12-02 trend column tests passed");
