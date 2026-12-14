// 2026-12-13 QA 2차: 회색·연보라로 남았지만 PDF로 확인할 수 있던 숫자들
// ① 그림 시점 값("정부·여당 지원론 8월 39.1"): AI가 표를 못 고르거나 엉뚱한 표를 골라도, 그 칸 이름과 시점 줄이 있는 표가 하나면 대조
// ② "긍정·부정 평가 간 격차는 24.8%p": 긍정 값이 앞 문단에 있어도 두 값 차이가 정확히 같으면 초록
// ③ "종전 최저치(24.7%)"·"기존 최저치(37.3%)": 지난 기록 값(연보라)
// ④ "18~29세(민주 24%·국힘 30%)와 30대(21%·30%)": 뒤 괄호는 앞 괄호의 정당 순서를 이어받음
// ⑤ 다른 조사(국정수행) 단락의 "'잘 모르겠다'고 평가한 응답은 3.1%": '모름' 칸 이름은 이번 조사 단서가 아님(연보라)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";
import { applyImageReadings } from "../webservice/lib/aiimages.mjs";

const load = name => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/qa2-1213/${name}`, import.meta.url))).toString());
const RED = new Set(["수치 불일치", "내용 불일치", "누락 의심"]);
const review = (c, text = c.text) => ({ text, findings: reviewSources({ article: { text }, pdfs: c.pdfs, kind: c.kind, siblings: c.sibling ? [surveyProfile(c.sibling)] : [] }) });
const at = ({ text, findings }, snippet, quote) => {
  const base = text.indexOf(snippet);
  assert.ok(base >= 0, `기사에 '${snippet}' 없음`);
  const f = findings.find(x => x.article && x.article.start >= base && x.article.start < base + snippet.length && x.article.quote === quote);
  assert.ok(f, `${quote} 판정 없음`);
  return f;
};

// ① 그림 시점 값
{
  const c = load("image-17388.json.gz");
  const run = mutate => {
    const answers = structuredClone(c.answers);
    for (const a of answers) for (const v of a.values) mutate(v);
    return applyImageReadings(structuredClone(c.images), answers, c.pdfs, c.text).findings;
  };
  const toMonth = v => { v.row = v.row.replace(/^2026년 (\d+월).*$/, "$1"); };
  // AI가 표 번호를 못 고름(-1) + 줄 이름 '8월'
  const lost = run(v => { v.table_id = -1; toMonth(v); });
  assert.equal(lost.length, 8);
  for (const f of lost) assert.equal(f.status, "충족·일치", f.detail);
  // AI가 다른 표(직무평가 등)를 고름
  for (const f of run(v => { v.table_id = 2; toMonth(v); })) assert.equal(f.status, "충족·일치", f.detail);
  // 값이 다르면 초록이 아니다(그림 숫자는 빨강도 아님)
  for (const f of run(v => { v.table_id = -1; toMonth(v); v.raw = (Number(v.raw) + 1).toFixed(1); })) {
    assert.notEqual(f.status, "충족·일치"); assert.ok(!RED.has(f.status));
  }
  // 결과표에 없는 시점(2025년 8월)은 초록이 아니다
  for (const f of run(v => { v.table_id = -1; v.row = "2025년 8월"; v.label = "2025년 8월"; })) assert.notEqual(f.status, "충족·일치", f.detail);
}

// ②·③ 이데일리 여론조사꽃 17385(같은 기사에 17384도 실림)
{
  const c = load("case-17385.json.gz");
  const r = review(c);
  assert.equal(at(r, "격차는 24.8%p", "24.8%p").status, "충족·일치");
  const wrong = review(c, c.text.replace("격차는 24.8%p", "격차는 24.6%p"));
  assert.notEqual(at(wrong, "격차는 24.6%p", "24.6%p").status, "충족·일치");
  for (const [snippet, quote] of [["종전 최저치(24.7%)", "24.7%"], ["기존 최저치(37.3%)", "37.3%"]]) {
    const f = at(r, snippet, quote);
    assert.equal(f.changeKind, "prior", `${quote}: ${f.detail}`);
    assert.ok(!RED.has(f.status));
  }
}

// ④ 노컷뉴스 갤럽 17392
{
  const c = load("case-17392.json.gz");
  const r = review(c);
  const s = "30대(21%·30%)";
  const dem = at(r, s, "21%"), ppp = at(r, s, "30%");
  assert.equal(dem.status, "충족·일치"); assert.equal(dem.pdf.column, "더불어민주당");
  assert.equal(ppp.status, "충족·일치"); assert.equal(ppp.pdf.column, "국민의힘");
  // 순서를 바꾸면(30%·21%) 초록이 아니다
  const swapped = review(c, c.text.replace(s, "30대(30%·21%)"));
  for (const q of ["30%", "21%"]) assert.notEqual(at(swapped, "30대(30%·21%)", q).status, "충족·일치", q);
}

// ⑤ 민주신문 리얼미터 17383
{
  const c = load("case-17383.json.gz");
  const f = at(review(c), "3.1%였다", "3.1%");
  assert.equal(f.comparisonReason, "other_survey", f.detail);
  assert.ok(!RED.has(f.status));
}
console.log("qa2_1213 ok");
