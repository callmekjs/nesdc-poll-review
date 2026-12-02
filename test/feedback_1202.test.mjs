// 2026-12-02 담당자 의견 56건(리서치뷰 17388·여론조사꽃 17385·17386·리얼미터 17383·갤럽 17380) 회귀 시험.
// expected.json의 항목마다 "고친 Task 번호"를 적어 두고, DONE 이하 Task의 항목만 반드시 맞아야 한다.
// 나머지는 현재 상태만 보여 준다(어느 단계에서 고쳐지는지 추적용).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";

const DONE = 9;
const FIX = join(import.meta.dirname, "fixtures", "feedback-1202");
const expected = JSON.parse(readFileSync(join(FIX, "expected.json"), "utf8"));
const pdfPath = reg => reg === "17380" ? join(import.meta.dirname, "fixtures", "17380", "17380_3.pdf") : join(FIX, `${reg}_3.pdf`);

const statsCache = new Map();
function statistics(reg) {
  if (!statsCache.has(reg)) {
    const raw = readFileSync(pdfPath(reg));
    const out = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
      input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });
    assert.equal(out.status, 0, out.stderr || out.stdout.slice(0, 300));
    statsCache.set(reg, JSON.parse(out.stdout));
  }
  return statsCache.get(reg);
}
const registration = reg => JSON.parse(readFileSync(join(FIX, `${reg}_registration.json`), "utf8"));
const pdfsOf = reg => ({ registration: registration(reg), questionnaire: { pages: [] }, statistics: statistics(reg) });

const reviews = new Map();
function review(file) {
  if (!reviews.has(file)) {
    const reg = file.split("_")[0];
    const text = readFileSync(join(FIX, `${file}.txt`), "utf8").split("\r\n").join("\n");
    const siblings = (expected.siblings[file] || []).map(other => surveyProfile({ registration: registration(other) }));
    reviews.set(file, { text, findings: reviewSources({ article: { text }, pdfs: pdfsOf(reg), kind: "citation", siblings }) });
  }
  return reviews.get(file);
}

const GREEN = "충족·일치", RED = new Set(["수치 불일치", "내용 불일치"]);
function judge(item) {
  const { text, findings } = review(item.file);
  const at = text.indexOf(item.near);
  assert.ok(at >= 0, `${item.file}: 문장을 못 찾음 "${item.near}"`);
  const start = text.indexOf(item.quote, at);
  const finding = findings.find(f => f.id.startsWith("number-") && f.article?.start === start);
  if (!finding) return { ok: item.want === "not-red" || item.want === "not-green", status: "(숫자로 안 읽음)" };
  const ok = { green: finding.status === GREEN, "not-red": !RED.has(finding.status), "not-green": finding.status !== GREEN,
    own: finding.scope !== "other" && finding.comparisonReason !== "other_survey",
    "not-own": finding.scope === "other" || finding.comparisonReason === "other_survey" }[item.want];
  return { ok, status: finding.status, detail: finding.detail };
}

const failures = [];
let pass = 0;
for (const item of expected.items) {
  const result = judge(item);
  if (result.ok) pass++;
  const line = `[Task ${item.task}] ${item.file} ${item.quote} (${item.want}) → ${result.ok ? "통과" : "실패"} · ${result.status}`;
  if (!result.ok && item.task <= DONE) failures.push(`${line}\n    ${result.detail}`);
  if (!result.ok && process.env.VERBOSE) console.log(line);
}
console.log(`feedback_1202: ${pass}/${expected.items.length} 통과 (Task ${DONE}까지 필수)`);
assert.equal(failures.length, 0, failures.join("\n"));

// Task 8: 리서치뷰 결과표는 표 제목("1. 이재명 대통령 직무평가 (%)")이 표 안 첫 칸에 있다. 끝의 "(%)"는 뺀다.
if (DONE >= 8) {
  const titleOf = page => [...new Set(statistics("17388").table_values.filter(v => v.page === page).map(v => v.table_title))];
  assert.deepEqual(titleOf(7), ["이재명 대통령 직무평가"]);
  assert.deepEqual(titleOf(11), ["2028총선 프레임 공감도"]);
  assert.deepEqual(titleOf(12), ["절대 찍고 싶지 않은 정당"]);
  console.log("feedback_1202 리서치뷰 표 제목 통과");
}

// D1(2026-12-02 담당자 결정 "새 색부터"): 지난 시점·다른 조사 숫자는 'PDF에 없는 정보'로 따로 표시한다(outsidePdf).
// 판정(status)은 그대로 두어 정확도 계산·담당자 수정은 바뀌지 않는다. 초록·빨강에는 절대 붙지 않는다.
{
  const findingAt = (file, near, quote) => {
    const { text, findings } = review(file);
    const start = text.indexOf(quote, text.indexOf(near));
    return findings.find(f => f.id.startsWith("number-") && f.article?.start === start);
  };
  for (const file of ["17388_c29013eb", "17388_eb1df2c1", "17388_68327c1c"]) {
    const f = findingAt(file, "10월 말(30.3%)", "30.3%");
    assert.equal(f?.outsidePdf, true, `${file} 30.3%: ${f?.status} ${f?.detail}`);
  }
  // 시점 단서가 있어도 이번 결과표에 같은 칸이 있는 숫자는 PDF에 있는 정보다.
  const honam = findingAt("17388_c29013eb", "호남은 긍정", "42.4%");
  assert.ok(honam && !honam.outsidePdf, `42.4%: ${honam?.detail}`);
  let tagged = 0;
  for (const { findings } of reviews.values()) for (const f of findings) {
    if (!f.outsidePdf) continue;
    tagged++;
    assert.ok(f.status !== GREEN && !RED.has(f.status), `${f.id} ${f.status}에 outsidePdf`);
    assert.ok(f.comparisonReason === "other_survey" || f.changeKind === "prior", `${f.id} ${f.comparisonReason}/${f.changeKind}`);
  }
  assert.ok(tagged > 0);
  console.log(`feedback_1202 PDF에 없는 정보 표시 통과 (${tagged}개)`);
}
