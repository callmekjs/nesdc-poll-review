// 2026-12-04 담당자 의견 14건 회귀 시험(의견 꾸러미 auto-20261204-193006, 모두 한국갤럽 17392).
// 기사 본문·등록현황은 fixtures/feedback-1204, 결과통계표는 같은 폴더의 17392_3.pdf를 다시 읽는다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";

const FIX = join(import.meta.dirname, "fixtures", "feedback-1204");
const out = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
  input: JSON.stringify({ base64: readFileSync(join(FIX, "17392_3.pdf")).toString("base64") }), encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });
assert.equal(out.status, 0, out.stderr);
const pdfs = { registration: JSON.parse(readFileSync(join(FIX, "17392_registration.json"), "utf8")), questionnaire: { pages: [] }, statistics: JSON.parse(out.stdout) };

const cases = new Map();
function review(id) {
  if (!cases.has(id)) {
    const text = readFileSync(join(FIX, `17392_${id}.txt`), "utf8").split("\r\n").join("\n");
    cases.set(id, { text, findings: reviewSources({ article: { text }, pdfs, kind: "citation" }) });
  }
  return cases.get(id);
}
const check = (id, item) => review(id).findings.find(f => f.id === `check-${item}`);
// 기사에서 before 바로 뒤에 오는 숫자(quote)의 판정
function number(id, before, quote) {
  const { text, findings } = review(id);
  const at = text.indexOf(before);
  assert.ok(at >= 0, `기사에 없음: ${before}`);
  const f = findings.find(x => x.id.startsWith("number-") && x.article?.quote === quote && x.article.start >= at + before.length && x.article.start <= at + before.length + 3);
  assert.ok(f, `숫자 없음: ${before}${quote}`);
  return f;
}
let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; };

// A. 공표 항목: '한국갤럽' ↔ 등록 '한국갤럽조사연구소', 자체 조사 의뢰자, '전화조사원 인터뷰', '1~3일'
for (const id of ["10849113", "a18bb52f", "e418b7a4", "f3343b6e", "9c85708e", "d287c15c"]) {
  for (const item of ["requester", "agency", "date", "method"]) ok(check(id, item).status === "충족·일치", `${id} ${item}: ${check(id, item).status}`);
}
ok(/자체 조사/.test(check("10849113", "requester").detail), "자체 조사 설명");
ok(check("e418b7a4", "date").article.quote === "1~3일", "신아일보 '지난 10(월)'이 아니라 '1~3일'");

// B. 집단 표본오차는 전체 표본오차와 비교하지 않음(거짓 빨강 제거)
ok(number("f3343b6e", "민주당 지지층(371명, ±", "5%포인트").status !== "수치 불일치", "371명 ±5%p 빨강 아님");
ok(number("f3343b6e", "국민의힘 지지층(280명, ±", "6%포인트").status !== "수치 불일치", "280명 ±6%p 빨강 아님");

// C. '중도층에서는 민주당 38%'(PDF 36%) 빨강, '특정 정당을 지지하지 않는 유권자가 38%' 초록
ok(number("2d16c07a", "중도층에서는 민주당 ", "38%").status === "수치 불일치", "공공뉴스 민주당 38% 빨강");
ok(number("9c85708e", "중도층에서는 민주당 ", "38%").status === "수치 불일치", "뷰스앤뉴스 민주당 38% 빨강");
ok(number("2d16c07a", "지지하지 않는 유권자가 ", "38%").status === "충족·일치", "무당층 38% 초록");
// '무당층에서 긍정 평가는 26%'는 정당 표 무당층 칸이 아니다
const partyless26 = number("2d16c07a", "무당(無黨)층에서 긍정 평가는 ", "26%");
ok(!(partyless26.status === "충족·일치" && /정당/.test(partyless26.pdf?.table || "")), "무당층 긍정 평가 26%를 정당 표에 붙이지 않음");

// D. 같은 문항 추이표(15쪽)와 겹친 숫자, 진보층·보수층, 이름 달린 앞 숫자
ok(number("f3343b6e", "중도층에서는 한동훈 13%, 오세훈 8%, 김민석 ", "4%").status === "충족·일치", "중도층 김민석 4%");
ok(number("f3343b6e", "김민석 4%, 조국 ", "4%").status === "충족·일치", "중도층 조국 4%");
ok(number("f3343b6e", "보수층에서는 한동훈 16% 오세훈 ", "14%").status === "충족·일치", "보수층 오세훈 14%");
ok(number("f3343b6e", "진보층에서는 조국 ", "14%").status === "충족·일치", "진보층 조국 14%");
ok(number("f3343b6e", "김민석 9%, 정청래 ", "5%").status === "수치 불일치", "진보층 정청래 5%는 PDF 4%(기사 오류)");

// E. 분야별 정책 평가
ok(number("80616677", "평가에 대해서는 복지(", "47%").status === "충족·일치", "복지 47%");
ok(number("80616677", "복지(47%:", "33%").status === "충족·일치", "복지 33%");
ok(number("d287c15c", "외교는 45%·", "35%").status === "충족·일치", "외교 35%");
ok(number("d287c15c", "부동산으로 51%에서 ", "24%").status === "충족·일치", "부동산 24%");

// F. 지난 시점 값은 추이 그림 쪽 안내(회색, 초록 아님)
const prior = number("d287c15c", "부동산으로 ", "51%");
ok(prior.status === "추가 확인 필요" && prior.comparisonReason === "trend_figure" && !prior.outsidePdf && prior.pdf?.page === 20, "51% → 20쪽 추이 그림 안내");

// G. 대통령 지지율·지지층
ok(number("80616677", "국정 지지율이 ", "40%").pdf?.table === "대통령 직무 수행 평가", "국정 지지율 40% 직무 평가 표");
ok(number("80616677", "더불어민주당 지지층(", "75%").status === "충족·일치", "민주당 지지층 75%");

console.log(`feedback_1204: ${passed}개 통과`);
