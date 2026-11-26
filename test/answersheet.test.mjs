// 정답지(2026-11-26): _3이 없을 때 이미 확인한 같은 조사 기사(주소·사진)의 숫자를 정답으로 삼아 회색 % 수치를 대조한다.
// AI는 짝만 고르고 값 비교는 프로그램이 한다. 거짓 빨강을 막는 장치(사진 값·다른 곳 같은 값·덜 자세함·겹침)를 확인한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tagAnswerSheets, answerTargets, applyAnswerPicks } from "../webservice/lib/answersheet.mjs";
import { matchAnswerSheet } from "../webservice/lib/ai.mjs";
import { reviewSources } from "../webservice/lib/review.mjs";
import { computeAccuracy } from "../webservice/lib/accuracy.mjs";

// 1) 정답지 숫자에 번호를 붙인다(%·%p·퍼센트 구분)
const sheets = [
  { id: "s1", title: "천지일보 보도", parts: [{ origin: "text", label: "기사 글", text: "국민의힘 41.5%, 더불어민주당 33.2%였다. 무당층은 18%. 격차는 8.3%p로 벌어졌다. 응답률은 3.1%다." }] },
  { id: "s2", title: "사진 2장", parts: [{ origin: "image", label: "사진 1 (AI가 읽은 글자)", text: "정당 지지도 / 20대 / 국민의힘: 22.4%\n정당 지지도 / 20대 / 개혁신당: 9.9%" }] },
];
const { tagged, numbers } = tagAnswerSheets(sheets);
assert.deepEqual(numbers.map(n => [n.rid, n.raw, n.unit, n.origin]), [
  ["r1", "41.5%", "%", "text"], ["r2", "33.2%", "%", "text"], ["r3", "18%", "%", "text"], ["r4", "8.3%p", "%p", "text"],
  ["r5", "3.1%", "%", "text"], ["r6", "22.4%", "%", "image"], ["r7", "9.9%", "%", "image"],
]);
assert.match(tagged, /=== 정답지 1: 천지일보 보도 ===/);
assert.match(tagged, /국민의힘 \[\[r1\]\]41\.5%/);
assert.match(tagged, /개혁신당: \[\[r7\]\]9\.9%/);

// 2) 판정 바꾸기
const article = "국민의힘 41.5%, 민주당 33.9%, 무당층 18.2%, 국민의힘 20대 22.9%, 조국혁신당 3.1%, 격차 8.3%p, 개혁신당 9.9%, 기타 41.5%, 진보당 2.5%";
const grey = (quote, extra = {}) => {
  const start = article.indexOf(quote);
  return { id: `number-${start}`, item: "기사 수치", status: "추가 확인 필요", comparisonReason: "statistics_unavailable", detail: "결과통계표(_3)가 없어…",
    article: { start, end: start + quote.length, quote }, ...extra };
};
const lastIndex = quote => { const start = article.lastIndexOf(quote); return { start, end: start + quote.length, quote }; };
const findings = [
  grey("41.5%"), grey("33.9%"), grey("18.2%"), grey("22.9%"), grey("3.1%"), grey("8.3%p"), grey("9.9%"),
  { ...grey("41.5%"), id: "number-late", article: lastIndex("41.5%") }, grey("2.5%"),
  { ...grey("2.5%"), id: "number-other", scope: "other", comparisonReason: "other_survey", status: "비해당" },
  { id: "check-date", item: "② 조사일시", status: "충족·일치" },
];
const at = id => findings.find(f => f.id === id);
const id = quote => findings.find(f => f.article?.quote === quote).id;
assert.deepEqual(answerTargets(findings).map(f => f.article.quote), ["41.5%", "33.9%", "18.2%", "22.9%", "3.1%", "8.3%p", "9.9%", "41.5%", "2.5%"]);

const picks = [
  { id: id("41.5%"), ref: "r1" },        // 같은 값 → 초록
  { id: id("33.9%"), ref: "r2" },        // 기사 글 정답지와 다름, 정답지 어디에도 33.9% 없음 → 빨강
  { id: id("18.2%"), ref: "r3" },        // 정답지(18%)가 기사(18.2%)보다 덜 자세함 → 회색
  { id: id("22.9%"), ref: "r6" },        // 사진에서 읽은 값과 다름 → 회색(빨강 금지)
  { id: id("3.1%"), ref: "r2" },         // AI가 엉뚱한 숫자와 짝지음: 이름(조국혁신당 ↔ 더불어민주당)이 안 겹침 → 회색
  { id: id("8.3%p"), ref: "[[r4]]" },    // 표시 그대로 적어도 받아들인다 → 초록
  { id: id("9.9%"), ref: "r7" },         // 사진 값과 같음 → 초록
  { id: "number-late", ref: "r1" },      // 앞의 41.5%와 같은 정답지 숫자(300자 안) → 둘 다 단정 안 함
  { id: id("2.5%"), ref: "r4" },         // 단위가 다름(% ↔ %p) → 그대로
  { id: "number-other", ref: "r1" },     // 다른 조사 숫자 → 대상 아님
  { id: "check-date", ref: "r1" },       // 기재사항 → 대상 아님
  { id: id("41.5%"), ref: "r2" },        // 같은 숫자에 두 번째 답 → 무시
  { id: "number-none", ref: "r1" },      // 없는 숫자 → 무시
];
const stats = applyAnswerPicks(findings, picks, sheets, numbers, article);
const first = findings.find(f => f.article?.quote === "41.5%" && f.id !== "number-late");
assert.equal(first.status, "추가 확인 필요", "가까운 두 숫자가 같은 정답지 숫자를 가리키면 초록으로 두지 않는다");
assert.equal(at("number-late").status, "추가 확인 필요");
assert.match(at("number-late").detail, /가까운 다른 숫자도/);
const red = findings.find(f => f.article?.quote === "33.9%");
assert.equal(red.status, "수치 불일치");
assert.equal(red.answerConfirmed, true);
assert.equal(red.expected, "33.2%");
assert.match(red.detail, /정답지와 다름: 기사 33\.9% ↔ 정답지 「천지일보 보도」/);
assert.equal(red.comparisonReason, undefined);
const coarse = findings.find(f => f.article?.quote === "18.2%");
assert.equal(coarse.status, "추가 확인 필요");
assert.match(coarse.detail, /덜 자세합니다/);
const photo = findings.find(f => f.article?.quote === "22.9%");
assert.equal(photo.status, "추가 확인 필요");
assert.match(photo.detail, /사진에서 읽었으므로/);
assert.equal(photo.answerDiffers, true);
const elsewhere = findings.find(f => f.article?.quote === "3.1%");
assert.equal(elsewhere.status, "추가 확인 필요");
assert.match(elsewhere.detail, /같은 항목 이름이 보이지 않아/);
const gap = findings.find(f => f.article?.quote === "8.3%p");
assert.equal(gap.status, "충족·일치");
assert.equal(gap.answerConfirmed, true);
assert.match(gap.detail, /정답지 일치: 기사 8\.3%p/);
assert.equal(findings.find(f => f.article?.quote === "9.9%").status, "충족·일치", "사진 값과 같으면 초록");
assert.equal(findings.find(f => f.id === id("2.5%")).status, "추가 확인 필요");
assert.equal(findings.find(f => f.id === id("2.5%")).answer, undefined);
assert.equal(at("number-other").status, "비해당");
assert.equal(at("check-date").status, "충족·일치");
assert.deepEqual(stats, { confirmed: 2, mismatched: 1, held: 3, unusable: 1, duplicate: 2 });
// 화면이 정답지 글에서 숫자를 찾아 표시할 수 있게 위치를 남긴다.
assert.deepEqual({ ...gap.answer, snippet: undefined }, { sheetId: "s1", rid: "r4", part: 0, start: sheets[0].parts[0].text.indexOf("8.3%p"),
  end: sheets[0].parts[0].text.indexOf("8.3%p") + 5, quote: "8.3%p", snippet: undefined, origin: "text", title: "천지일보 보도" });

// 3) 반올림 표기: 정답지 18.4%, 기사 18% → 초록 / 정답지 18.6%, 기사 18% → 빨강
{
  const text = "무당층 18%";
  const sheet = [{ id: "a", title: "정답", parts: [{ origin: "text", text: "무당층은 18.4%였다. 기타 18.6%." }] }];
  const tag = tagAnswerSheets(sheet);
  const make = () => [{ id: "number-4", item: "기사 수치", status: "추가 확인 필요", comparisonReason: "statistics_unavailable", detail: "", article: { start: 4, end: 7, quote: "18%" } }];
  const ok = make(); applyAnswerPicks(ok, [{ id: "number-4", ref: "r1" }], sheet, tag.numbers, text);
  assert.equal(ok[0].status, "충족·일치", "반올림 표기 차이는 일치");
  const bad = make(); applyAnswerPicks(bad, [{ id: "number-4", ref: "r2" }], sheet, tag.numbers, text);
  assert.equal(bad[0].status, "추가 확인 필요", "기타 18.6%는 이름(기타 ↔ 무당층)이 달라 빨강으로 단정하지 않는다");
  assert.ok(text);
}

// 3-1) 2026-11-26 실측 거짓 빨강: 국제신문 본문 아래 다른 뉴스 제목의 숫자를 AI가 정답지의 '의견 유보 10%'와 짝지었다.
// 기사 숫자 앞뒤와 정답지 숫자 앞뒤에 같은 낱말이 없으면 빨강으로 단정하지 않는다. 같은 낱말이 있으면 빨강.
{
  const sheet = [{ id: "k", title: "경기일보", parts: [{ origin: "text", text: "부정평가는 49%였으며 응답자의 10%는 의견을 유보한 것으로 조사됐다. 무당층은 28%로 나타났다." }] }];
  const tag = tagAnswerSheets(sheet);
  const text = "■ 숙박할인권 효과? 경남 내국인 관광소비 11% 늘었다 ■ 동남권 … 지지하는 정당 없는 무당(無黨)층 26%로 나타났다.";
  const make = quote => { const start = text.indexOf(quote); return { id: `number-${start}`, item: "기사 수치", status: "추가 확인 필요",
    comparisonReason: "statistics_unavailable", detail: "", article: { start, end: start + quote.length, quote } }; };
  const list = [make("11%"), make("26%")];
  const checked = applyAnswerPicks(list, [{ id: list[0].id, ref: "r2" }, { id: list[1].id, ref: "r3" }], sheet, tag.numbers, text);
  assert.equal(list[0].status, "추가 확인 필요");
  assert.match(list[0].detail, /같은 항목 이름이 보이지 않아/);
  assert.equal(list[1].status, "수치 불일치", "무당층 26% ↔ 정답지 무당층 28%는 빨강(완벽 일치 원칙)");
  assert.deepEqual([checked.mismatched, checked.held], [1, 1]);
}

// 4) AI 요청: 열쇠가 없으면 판정을 바꾸지 않고, 있으면 정답지 글과 숫자 문맥만 보낸다
{
  const previousKey = process.env.OPENAI_API_KEY, previousFetch = globalThis.fetch;
  delete process.env.OPENAI_API_KEY;
  const targets = answerTargets([grey("33.9%")]);
  const none = await matchAnswerSheet({ text: article }, targets, tagged);
  assert.equal(none.state, "unavailable");
  assert.deepEqual(none.picks, []);
  process.env.OPENAI_API_KEY = "test-key";
  let sent = null;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    return { ok: true, json: async () => ({ usage: { prompt_tokens: 10, completion_tokens: 2 }, choices: [{ message: { content: JSON.stringify({ answers: [
      { id: targets[0].id, ref: "r2" }, { id: "number-unknown", ref: "r1" }] }) } }] }) };
  };
  const used = await matchAnswerSheet({ text: article }, targets, tagged);
  assert.equal(used.state, "used");
  assert.deepEqual(used.picks, [{ id: targets[0].id, ref: "r2" }]);
  const body = JSON.parse(sent.messages[1].content);
  assert.equal(body.answer_sheet, tagged);
  assert.deepEqual(Object.keys(body.tasks[0]), ["id", "before", "target", "after"]);
  assert.equal(body.tasks[0].target, "33.9%");
  assert.match(sent.messages[0].content, /항목이 같은지로 고르세요/);
  globalThis.fetch = previousFetch;
  if (previousKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previousKey;
}

// 5) 실제 등록자료(17358, _3 없이)로 만든 회색 수치에 정답지를 적용하면 정확도 계산에 들어간다
{
  const directory = join(import.meta.dirname, "fixtures", "17358");
  const extract = number => {
    const raw = readFileSync(join(directory, `17358_${number}.pdf`));
    const result = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
      input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 50 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const pdfs = { registration: extract(1), questionnaire: extract(2) };
  const text = "에브리뉴스 의뢰로 에브리리서치가 2026년 11월 13일 ~ 14일(양일간) 전국 1,000명을 대상으로 실시했다. "
    + "표본오차는 95% 신뢰수준에서 ±3.1%p다. 정당 지지도는 국민의힘 41.5%, 더불어민주당 35.0%였다.";
  const real = reviewSources({ article: { text }, pdfs, kind: "initial", wirelessPercentage: 100 });
  const targets = answerTargets(real);
  assert.deepEqual(targets.map(f => f.article.quote), ["41.5%", "35.0%"]);
  const sheet = [{ id: "x", title: "에브리뉴스 원 보도", parts: [{ origin: "text", text: "국민의힘은 41.5%, 더불어민주당은 36.0%로 나타났다." }] }];
  const tag = tagAnswerSheets(sheet);
  const checked = applyAnswerPicks(real, [{ id: targets[0].id, ref: "r1" }, { id: targets[1].id, ref: "r2" }], sheet, tag.numbers, text);
  assert.equal(checked.confirmed, 1);
  assert.equal(checked.mismatched, 1);
  assert.equal(real.find(f => f.article?.quote === "41.5%").status, "충족·일치");
  assert.equal(real.find(f => f.article?.quote === "35.0%").status, "수치 불일치");
  // 표본 수·표본오차 등 등록현황 대조 결과는 그대로
  assert.equal(real.find(f => f.article?.quote === "1,000명").status, "충족·일치");
  const accuracy = computeAccuracy([{ id: "r", registration_number: "17358", completed_at: "2026-11-26", missed_count: 0, result: { findings: real } }], []);
  assert.equal(accuracy.cases[0].total, real.filter(f => !["statistics_unavailable", "other_survey"].includes(f.comparisonReason)).length);
}

console.log("answersheet tests passed");
