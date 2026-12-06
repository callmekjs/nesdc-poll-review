// 2026-12-03 담당자 의견 16건 회귀 시험(의견 꾸러미 auto-20261203-193511). 기사 본문은 fixtures/feedback-1203,
// 결과통계표는 17383·17385는 feedback-1202, 17378은 feedback-1203 폴더의 _3 PDF.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { aiConfirmTargets } from "../webservice/lib/aicells.mjs";

const FIX = join(import.meta.dirname, "fixtures", "feedback-1203"), OLD = join(import.meta.dirname, "fixtures", "feedback-1202");
const pdfPath = reg => reg === "17378" ? join(FIX, "17378_3.pdf") : ["17383", "17385"].includes(reg) ? join(OLD, `${reg}_3.pdf`) : null;
const cache = new Map();
function statistics(reg) {
  if (!pdfPath(reg)) return undefined;
  if (!cache.has(reg)) {
    const out = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
      input: JSON.stringify({ base64: readFileSync(pdfPath(reg)).toString("base64") }), encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });
    assert.equal(out.status, 0, out.stderr);
    cache.set(reg, JSON.parse(out.stdout));
  }
  return cache.get(reg);
}
const reviews = new Map();
function review(file) {
  if (!reviews.has(file)) {
    const reg = file.split("_")[0];
    const text = readFileSync(join(FIX, `${file}.txt`), "utf8").split("\r\n").join("\n");
    const pdfs = { registration: JSON.parse(readFileSync(join(FIX, `${reg}_registration.json`), "utf8")), questionnaire: { pages: [] }, statistics: statistics(reg) };
    reviews.set(file, { text, findings: reviewSources({ article: { text }, pdfs, kind: "citation" }) });
  }
  return reviews.get(file);
}
const GREEN = "충족·일치", RED = new Set(["수치 불일치", "내용 불일치"]);
// near: 기사 속 문장 조각, quote: 그 뒤 첫 숫자. id를 주면 그 항목(check-date 등).
function find({ file, near, quote, id }) {
  const { text, findings } = review(file);
  if (id) return findings.find(f => f.id === id);
  const at = text.indexOf(near);
  assert.ok(at >= 0, `${file}: 문장을 못 찾음 "${near}"`);
  const start = text.indexOf(quote, at);
  return findings.find(f => f.article?.start === start && f.article.quote === quote);
}
const WANT = {
  green: f => f?.status === GREEN,
  "not-red": f => !f || !RED.has(f.status),
  outside: f => f?.outsidePdf && !RED.has(f.status) && f.status !== GREEN,
  // 결과표 쪽이 그림이라(17383 5쪽 정당 지지도) 규칙만으로는 칸을 못 찾는다. 'AI 칸 확인' 대상에 들어가야 한다.
  ai: (f, file) => Boolean(f) && aiConfirmTargets(review(file).findings).includes(f),
};
const items = [
  // ① 거짓 빨강
  { file: "17383_6164846d", near: "응답률은 각각", quote: "2.6%", want: "outside" },
  { file: "17383_6164846d", near: "응답률은 각각", quote: "2.9%", want: "green" },
  { file: "17383_6164846d", near: "국정수행 지지도 조사의 표본오차는", quote: "2.0%포인트", want: "outside" },
  { file: "17383_6164846d", near: "정당 지지도 조사의 표본오차는", quote: "3.1%포인트", want: "green" },
  { file: "17390_db399c7b", id: "check-date", want: "green" },
  { file: "17385_889844e0", id: "check-date", want: "green" },
  { file: "17385_889844e0", near: "종전 최저치인", quote: "9월 11~12일", want: "outside" },
  // ③ 읽기 실수: ▲ 나열 기호, '달했다'
  { file: "17383_5eb8e034", near: "▲조국혁신당", quote: "8.5%", want: "green" }, // 12-06: ◈전체◈ 줄 인식으로 프로그램이 직접 초록
  { file: "17383_5eb8e034", near: "▲개혁신당", quote: "2.5%", want: "green" }, // 12-06: ◈전체◈ 줄 인식으로 프로그램이 직접 초록
  { file: "17383_5eb8e034", near: "▲진보당", quote: "2.0%", want: "green" }, // 12-06: ◈전체◈ 줄 인식으로 프로그램이 직접 초록
  { file: "17383_5eb8e034", near: "▲기타 정당", quote: "2.7%", want: "green" }, // 12-06: ◈전체◈ 줄 인식으로 프로그램이 직접 초록
  // 2026-12-04: "국민의힘과 민주당의 지지율 격차는 37.4%였다"는 두 값의 차이(30대 55.2-17.8)이지 칸 값이 아니다(거짓 빨강 방지)
  { file: "17383_a4d4a0a8", near: "지지율 격차는 37.4%", quote: "37.4%", want: "not-red" },
  { file: "17383_a4d4a0a8", near: "국민의힘은 55.9%", quote: "55.9%", want: "green" }, // 2026-12-04 리얼미터 뭉친 줄 나누기로 프로그램이 직접 읽음(18~29세 국민의힘 55.9)
  // 남은 빨강 재검토(2026-12-03)에서 찾은 거짓 빨강: 다른 기간 조사의 표본·표본오차, 날짜가 끼어 있는 'A%에서 … B%로'의 지난 값
  { file: "17383_5eb8e034", near: "23~27일", quote: "2504명", want: "not-red" },
  { file: "17383_5eb8e034", near: "자동응답(ARS) 방식", quote: "2.0%p", want: "not-red" },
  { file: "17378_ae1537f8", near: "지난 8월 10~11일", quote: "79.8%", want: "outside" },
  { file: "17383_aad75c14", near: "지난 8월 1주 차", quote: "75.5%", want: "outside" },
  // ⑦ 다른 조사(국정수행 23~27일·2504명)를 소개한 단락의 숫자는 이번 조사가 다시 나오기 전까지 '다른 조사'(연보라)
  { file: "17383_5eb8e034", near: "▲전남광주·전북", quote: "59.6%", want: "outside" },
  { file: "17383_5eb8e034", near: "▲강원", quote: "23.7%", want: "outside" },
  { file: "17383_5eb8e034", near: "반면 부정 평가는", quote: "60.6%", want: "outside" },
  { file: "17383_5eb8e034", near: "26일~27일", quote: "1003명", want: "green" },
];
const failures = [];
for (const item of items) {
  const f = find(item);
  const ok = WANT[item.want](f, item.file);
  console.log(`${ok ? "통과" : "실패"} ${item.file} ${item.id || item.quote} (${item.want}) · ${f?.status ?? "(없음)"}`);
  if (!ok) failures.push(`${item.file} ${item.id || item.quote}: ${f?.detail}`);
}
assert.deepEqual(failures, []);
console.log(`feedback_1203: ${items.length}개 통과`);
