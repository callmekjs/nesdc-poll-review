// 2026-12-09 담당자 의견(18건) — 리얼미터 17393, 한국갤럽 17392, 여론조사꽃 17394·17395.
// 저장된 기사 글과 PDF 추출값으로 판정을 다시 돌려, 의견이 가리킨 숫자·항목이 바르게 나오는지 본다.
// 시험 자료: fixtures/feedback-1209 (조사별 PDF 추출값 pdfs-<번호>.json.gz, 기사 글 articles.json.gz)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";
import { markSiblingImageValues } from "../webservice/lib/aiimages.mjs";

const dir = join(import.meta.dirname, "fixtures", "feedback-1209");
const gz = name => JSON.parse(gunzipSync(readFileSync(join(dir, name))).toString("utf8"));
const articles = gz("articles.json.gz");
const pdfCache = new Map();
const pdfsOf = number => { if (!pdfCache.has(number)) pdfCache.set(number, gz(`pdfs-${number}.json.gz`)); return pdfCache.get(number); };
const load = name => { const a = articles[name]; return { article: a.article, pdfs: pdfsOf(a.number), sibling: a.sibling ? pdfsOf(a.sibling) : null }; };
const review = (c, text = c.article) => reviewSources({ article: { text }, pdfs: c.pdfs, kind: "citation",
  siblings: c.sibling ? [surveyProfile(c.sibling)] : [] });
// near 다음에 처음 나오는 quote의 판정
const at = (findings, text, near, quote) => {
  const from = text.indexOf(near);
  assert.ok(from >= 0, `기사에서 '${near}'를 찾지 못함`);
  const f = findings.find(x => x.article?.start === text.indexOf(quote, from));
  assert.ok(f, `'${near}' 뒤 ${quote} 판정 없음`);
  return f;
};
const check = (findings, id) => findings.find(f => f.id === `check-${id}`);
const GREEN = "충족·일치", RED = "수치 불일치";
const bump = (text, near, quote, to) => { const i = text.indexOf(quote, text.indexOf(near)); return text.slice(0, i) + to + text.slice(i + quote.length); };
const reds = findings => findings.filter(f => f.status === RED).length;

// 1) 톱스타(꽃 17395·17394): '11월 16일 발표 조사부터 47.0%→…'의 발표일은 조사일이 아니다. 끝 '조사개요'의 12월 4~5일이 조사일.
for (const name of ["top17395", "top17394"]) {
  const c = load(name), f = review(c), d = check(f, "date");
  assert.equal(d.status, GREEN, `${name}: ${d.detail}`);
  assert.equal(d.article.quote, "12월 4~5일");
  // 날짜를 바꾸면 초록이 아니다(빨강은 이번 조사 날짜를 정말 틀리게 쓴 경우에만)
  const t = c.article.replace("12월 4~5일", "12월 5~6일");
  assert.notEqual(check(review(c, t), "date").status, GREEN);
}

// 2) 데일리안(갤럽 17392): "중도 외연 확장 가능성이 높은 보수 성향의 정치지도자들인 한동훈 … 10%, 오세훈 … 8%"는 전체 줄 값이다.
{
  const c = load("dailian17392"), f = review(c);
  for (const [q, column] of [["10%", "한동훈"], ["8%", "오세훈"], ["1%", "이준석"]]) {
    const x = at(f, c.article, "보수 성향의 정치지도자들인", q);
    assert.equal(x.status, GREEN, `${q}: ${x.detail}`);
    assert.equal(x.pdf.row, "전체"); assert.equal(x.pdf.column, column);
  }
  const t = bump(c.article, "보수 성향의 정치지도자들인", "10%", "11%");
  assert.notEqual(at(review(c, t), t, "보수 성향의 정치지도자들인", "11%").status, GREEN);
}

// 3) 뉴스앤조이(갤럽 17392): '민주당 정청래 의원과'의 소속 정당은 다음 문장의 집단이 아니다 → 이외 인물 10%·모름 13%는 전체 줄.
{
  const c = load("ngo17392"), f = review(c);
  for (const [near, q, column] of [["그 외 인물을", "10%", "이외인물"], ["(없다", "41%", "없음"], ["모름·응답 거절", "13%", "모름응답거절"]]) {
    const x = at(f, c.article, near, q);
    assert.equal(x.status, GREEN, `${q}: ${x.detail}`);
    assert.equal(x.pdf.row, "전체"); assert.equal(x.pdf.column, column);
  }
  const t = bump(c.article, "모름·응답 거절", "13%", "14%");
  const x = at(review(c, t), t, "모름·응답 거절", "14%");
  assert.notEqual(x.status, GREEN);
}

// 4) 파이낸셜뉴스·중앙이뉴스(리얼미터 17393): '대통령 국정수행 조사의 표본오차 ±2.0%p, 응답률 2.5%'는 함께 발표된 다른 조사(연보라).
//    정당 지지도 조사의 ±3.1%p·2.7%는 초록. '양당 격차는 10.5%p'는 앞 문장 42.7·32.2의 차이(초록).
for (const name of ["fn17393", "jae17393"]) {
  const c = load(name), f = review(c);
  for (const q of ["2.0%", "2.5%"]) {
    const x = f.find(y => y.article?.quote.startsWith(q) && y.article.start > c.article.indexOf("국정수행 조사의 표본오차"));
    assert.equal(x.status, "추가 확인 필요", `${name} ${q}: ${x.detail}`);
    assert.equal(x.outsidePdf, true); assert.equal(x.comparisonReason, "other_survey");
  }
  for (const q of ["3.1%", "2.7%"]) {
    const x = f.find(y => y.article?.quote.startsWith(q) && y.article.start > c.article.indexOf("정당 지지도 조사의 표본오차"));
    assert.equal(x.status, GREEN, `${name} ${q}: ${x.detail}`);
  }
  const gap = f.find(y => /^10\.5%/.test(y.article?.quote || "") && y.article.start > c.article.indexOf("양당"));
  assert.equal(gap.status, GREEN, `${name} 격차: ${gap.detail}`);
  // 정당 지지도 응답률을 틀리게 쓰면 여전히 빨강
  const k = c.article.indexOf("응답률은 2.7%", c.article.indexOf("정당 지지도 조사의 표본오차"));
  const t = c.article.slice(0, k) + "응답률은 2.9%" + c.article.slice(k + "응답률은 2.7%".length);
  const y = review(c, t).find(z => z.article?.quote === "2.9%");
  assert.equal(y.status, RED);
}
{
  // 격차 값을 바꾸면 초록이 아니고 빨강도 아니다
  const c = load("fn17393"), t = c.article.replace("양당 격차는 10.5%p", "양당 격차는 10.7%p");
  const x = review(c, t).find(y => y.article?.quote === "10.7%p");
  assert.notEqual(x.status, GREEN); assert.notEqual(x.status, RED);
}
{
  // 데일리안(리얼미터): 앞 문장의 두 수치로 격차 확인, 의뢰자 '아시아경제가 … 리얼미터에 의뢰해'
  const c = load("dailian17393"), f = review(c);
  const gap = f.find(y => /^10\.5%/.test(y.article?.quote || "") && y.article.start > c.article.indexOf("양당 간 격차"));
  assert.equal(gap.status, GREEN, gap.detail);
  assert.equal(check(f, "requester").status, GREEN, check(f, "requester").detail);
}

// 5) 뉴스핌(갤럽 17392): '해당 지지층 조사 응답자는 371명' = 민주당 지지층 가중값 사례수(초록), '±5%포인트'는 집단 표본오차(빨강 아님).
{
  const c = load("newspim17392"), f = review(c);
  const n = at(f, c.article, "해당 지지층 조사 응답자는", "371명");
  assert.equal(n.status, GREEN, n.detail);
  assert.equal(n.pdf.row, "더불어민주당");
  for (const [near, q] of [["해당 지지층 조사 응답자는", "5%포인트"], ["국민의힘 지지층 응답자는", "6%포인트"]]) {
    const m = at(f, c.article, near, q);
    assert.notEqual(m.status, RED, m.detail); assert.notEqual(m.status, GREEN);
  }
  // 사람 수를 바꾸면 초록이 아니고 빨강도 아니다
  const t = bump(c.article, "해당 지지층 조사 응답자는", "371명", "381명");
  const x = at(review(c, t), t, "해당 지지층 조사 응답자는", "381명");
  assert.notEqual(x.status, GREEN); assert.notEqual(x.status, RED);
}

// 6) 문화일보 '유보층(54%)' = 의견유보, 미디어스 "'없다'는 응답률은 41%" = 없음 칸(조사 응답률 10.3%와 비교하지 않음).
{
  const c = load("munhwa17392"), x = at(review(c), c.article, "유보층", "54%");
  assert.equal(x.status, GREEN, x.detail); assert.equal(x.pdf.column, "의견유보");
  const m = load("mediaus17392"), y = at(review(m), m.article, "'없다'는 응답률은", "41%");
  assert.equal(y.status, GREEN, y.detail); assert.equal(y.pdf.column, "없음");
  const t = bump(m.article, "'없다'는 응답률은", "41%", "42%");
  const z = at(review(m, t), t, "'없다'는 응답률은", "42%");
  assert.notEqual(z.status, GREEN);
}

// 7) 톱스타(리얼미터 17393): "정당 지지도는 12월 3일부터 4일까지 전국 만 18세 이상 1007명을 대상으로" — 조사일 초록.
{
  const c = load("top17393"), d = check(review(c), "date");
  assert.equal(d.status, GREEN, d.detail);
  assert.equal(d.article.quote, "12월 3일부터 4일까지");
}

// 8) TV조선(꽃 두 조사): "무선 전화면접 조사는 1005명, 무선 ARS 조사는 1003명 … 응답률은 각각 9.7%, 2.3%" — 차례대로 짝짓는다.
{
  const cati = load("tv17395"), ars = load("tv17394");
  const fc = review(cati), fa = review(ars);
  const c97 = at(fc, cati.article, "응답률은 각각", "9.7%"), c23 = at(fc, cati.article, "응답률은 각각", "2.3%");
  assert.equal(c97.status, GREEN, c97.detail); assert.notEqual(c23.status, GREEN); assert.notEqual(c23.status, RED);
  const a97 = at(fa, ars.article, "응답률은 각각", "9.7%"), a23 = at(fa, ars.article, "응답률은 각각", "2.3%");
  assert.equal(a23.status, GREEN, a23.detail); assert.notEqual(a97.status, GREEN); assert.notEqual(a97.status, RED);
}

// 9) 서울경제(갤럽 17392): "무선전화 가상번호에 전화해 조사원이 인터뷰하는 방식" = 전화면접.
{
  const c = load("sedaily17392"), m = check(review(c), "method");
  assert.equal(m.status, GREEN, m.detail);
}

// 10) 두 조사 그림: 한 탭이 이번 조사 줄만 읽었으면, 다른 탭이 초록으로 확인한 같은 그림 숫자를 연보라로 채운다(초록·빨강은 안 만듦).
{
  const img = (index, raw, label, status, extra = {}) => ({ id: `image-${index}-${raw}`, item: `그림 ${index + 1} 수치`, status, article: null, pdf: null, image: { index, raw, label }, ...extra });
  const cati = [img(0, "36.1", "CATI 민주당", GREEN), img(0, "36.6", "CATI 국민의힘", GREEN)];
  const ars = [img(0, "36.1", "CATI 민주당", "추가 확인 필요"), img(0, "36.4", "ARS 민주당", GREEN), img(0, "40.7", "ARS 국민의힘", GREEN)];
  markSiblingImageValues([{ findings: cati, number: "17395" }, { findings: ars, number: "17394" }]);
  const added = cati.filter(f => f.siblingCopy);
  assert.deepEqual(added.map(f => f.image.raw).sort(), ["36.4", "40.7"]);
  assert.ok(added.every(f => f.status === "추가 확인 필요" && f.outsidePdf && f.comparisonReason === "other_survey"));
  assert.equal(new Set(cati.map(f => f.id)).size, cati.length);
  // 이미 있던 숫자는 그대로(ARS 탭의 36.1은 다른 조사 값으로 연보라, 새로 더하지 않음)
  assert.equal(ars.find(f => f.image.raw === "36.1").outsidePdf, true);
  assert.equal(ars.filter(f => f.siblingCopy).length, 1); // 36.6만 더함
}

console.log("feedback_1209 ok");
