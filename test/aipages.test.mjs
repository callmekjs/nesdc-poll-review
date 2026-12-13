// 'AI 쪽 읽기'(lib/aipages.mjs) 시험(2026-11-24). 실제 AI는 부르지 않고, 17369 결과표 11쪽(긍정·부정 평가 이유 목록)을
// gpt-5가 옮겨 적은 답(fixtures/17369/aipage11.json)을 그대로 쓴다. 프로그램 확인 규칙이 맞는 칸만 받아들이는지,
// 기사 숫자와 값이 정확히 같을 때만 초록이 되는지, 빨강은 절대 안 생기는지 본다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { addAiPageCells, pagesNeedingAi, verifyPageTables } from "../webservice/lib/aipages.mjs";

process.env.OPENAI_API_KEY ||= "test-key";
const raw = readFileSync(join(import.meta.dirname, "fixtures", "17369", "17369_3.pdf"));
const run = payload => {
  const result = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
    input: JSON.stringify(payload), encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr || result.stdout.slice(0, 300));
  return JSON.parse(result.stdout);
};
const statistics = run({ base64: raw.toString("base64") });
// 2026-11-27: 11쪽 이유 목록은 이제 프로그램이 직접 읽는다(extract_pdf.py reason_lists, 684호 17380). 직접 읽은 값이
// AI 답과 같은지 본 뒤, 아래 AI 쪽 읽기 시험은 11쪽을 '프로그램이 못 읽은 쪽'으로 되돌려 그대로 진행한다.
{
  const direct = (side, column) => statistics.table_values.filter(c => c.page === 11 && c.table_title.includes(side) && c.column_label === column).map(c => [c.row_label, c.value]);
  assert.deepEqual(direct("긍정", "외교"), [["전체", 24]]);
  assert.deepEqual(direct("부정", "경제/민생"), [["전체", 18]]);
  assert.deepEqual(direct("부정", "인사"), [["전체", 2]]);
  assert.deepEqual(direct("긍정", "기타"), [["전체", 4]], "두 목록에 다 있는 '기타'도 위치로 구분한다");
  statistics.table_values = statistics.table_values.filter(c => c.page !== 11);
}
const aiAnswer = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "17369", "aipage11.json"), "utf8"));
const page11 = statistics.pages.find(p => p.number === 11);

// 1) 쪽 그림: 전체 1장 + 확대 조각 4장.
const rendered = run({ base64: raw.toString("base64"), render: [11] });
assert.equal(rendered.images.length, 1);
assert.equal(rendered.images[0].page, 11);
assert.equal(rendered.images[0].images.length, 5);
assert.ok(Buffer.from(rendered.images[0].images[0], "base64").subarray(1, 4).toString() === "PNG");

// 2) 위치 확인: 맞는 칸은 받고, 목록형 표는 '전체' 줄의 항목 칸이 된다. 이름은 증감 표시·한자를 뺀다.
const checked = verifyPageTables(page11, aiAnswer, statistics.table_values);
assert.ok(checked.cells.length >= 40, `확인된 칸 ${checked.cells.length}개`);
const cell = (title, column) => checked.cells.filter(c => c.table_title.includes(title) && c.column_label === column);
assert.deepEqual(cell("긍정", "외교").map(c => [c.row_label, c.value, c.source]), [["전체", 24, "ai_page"]]);
assert.deepEqual(cell("부정", "경제/민생").map(c => c.value), [18]);
assert.deepEqual(cell("부정", "인사").map(c => c.value), [2]);
assert.ok(checked.cells.every(c => c.rect?.length === 4 && !/\d{4}년|명\)/.test(c.table_title)), "표 제목에서 날짜·사례 수를 뺀다");
// '기타 4%'는 두 목록에 다 있어 어느 쪽인지 정할 수 없으므로 버린다.
assert.equal(checked.cells.filter(c => c.column_label === "기타").length, 0);

// AI가 잘못 읽은 값·없는 항목·지난 기간 줄은 위치 확인에서 떨어진다.
const wrong = [{ title: "대통령 직무 수행 긍정 평가 이유", percent: true, columns: [""], rows: [
  { label: "소통", values: ["10%"] },          // 실제 9%
  { label: "외교 (+5)", values: ["12%"] },     // 다른 줄의 값
  { label: "없는 항목", values: ["24%"] },
  { label: "11월 3주", values: ["24%"] },
] }];
const bad = verifyPageTables(page11, wrong, statistics.table_values);
assert.equal(bad.cells.length, 0, JSON.stringify(bad.cells));
assert.equal(bad.stats.rejected, 4);

// 3) 쪽 고르기: 표준오차·응답자 특성·추이 쪽은 보내지 않는다. 회색 % 숫자가 없으면 아무 쪽도 안 보낸다.
const article = { text: "긍정 평가 이유는 '외교'(24%)가 가장 높았으며 '경제·민생'(12%), '소통'(9%) 순이었다. 부정 평가 이유는 '경제·민생'(18%)이 가장 높았다." };
const pdfs = { registration: { pages: [] }, questionnaire: { pages: [] }, statistics };
const before = reviewSources({ article, pdfs, kind: "citation" });
const chosen = pagesNeedingAi(statistics, before, 4, article.text);
assert.ok(chosen.includes(11), `고른 쪽 ${chosen}`);
for (const skipped of [4, 6, 7, 12, 17]) assert.ok(!chosen.includes(skipped), `${skipped}쪽은 보내지 않는다`);
assert.deepEqual(pagesNeedingAi(statistics, [], 4, ""), []);

// 4) 전체 흐름: 처음 회색이던 숫자만 AI 칸과 값이 같을 때 초록(AI 확인)으로 바뀐다.
async function review(text, answer = aiAnswer) {
  const art = { text };
  const stats = structuredClone(statistics);
  const findings = reviewSources({ article: art, pdfs: { ...pdfs, statistics: stats }, kind: "citation" });
  const firstStatus = new Map(findings.map(f => [f.id, f.status]));
  let asked = [];
  const result = await addAiPageCells({ statistics: stats, findings, articleText: text,
    render: async pages => { asked = pages; return pages.map(page => ({ page, images: [] })); },
    readPages: async images => ({ state: "used", model: "test", pages: images.map(image => ({ page: image.page, state: "ok", tables: image.page === 11 ? answer : [] })) }),
    cache: null,
    rerun: tableValues => reviewSources({ article: art, pdfs: { ...pdfs, statistics: { ...stats, table_values: tableValues } }, kind: "citation" }) });
  return { findings, firstStatus, result, asked, stats };
}
const ok = await review(article.text);
assert.ok(ok.asked.includes(11));
const byQuote = (r, quote) => r.findings.find(f => f.article?.quote === quote);
for (const quote of ["24%", "12%", "9%", "18%"]) {
  const f = byQuote(ok, quote);
  assert.equal(ok.firstStatus.get(f.id), "추가 확인 필요", `${quote}는 처음엔 회색`);
  assert.equal(f.status, "충족·일치", `${quote}: ${f.detail}`);
  assert.ok(f.aiConfirmed && f.aiPage && f.pdf.page === 11 && f.pdf.rect, quote);
}
assert.equal(byQuote(ok, "18%").pdf.column, "경제/민생");
assert.ok(byQuote(ok, "18%").pdf.table.includes("부정"), "부정 평가 이유 표의 칸");
assert.ok(ok.stats.table_values.some(c => c.source === "ai_page"), "확인된 AI 칸은 결과표 칸 목록에 더해진다");
// 이미 초록이던 판정·다른 판정은 바뀌지 않는다.
for (const f of ok.findings) if (ok.firstStatus.get(f.id) !== "추가 확인 필요") assert.equal(f.status, ok.firstStatus.get(f.id), f.id);

// 틀린 숫자(+6)는 초록도 빨강도 아니다. 긍정 이유 '경제·민생' 12%를 18%로 바꾸면 부정 이유 표의 18%와 값이 같지만,
// 두 표에 같은 이름의 칸이 있어 AI 칸으로는 초록을 주지 않는다.
const mutated = await review("이 대통령을 '잘하고 있다'고 평가한 이유로는 외교(30%), 경제·민생(18%), 소통(15%) 순이었다.");
for (const f of mutated.findings.filter(f => f.id.startsWith("number-"))) {
  assert.notEqual(f.status, "충족·일치", `${f.article.quote}: ${f.detail}`);
  assert.notEqual(f.status, "수치 불일치", `${f.article.quote}: AI 칸은 빨강을 만들지 않는다`);
}

// 끄기 스위치.
process.env.NESDC_AI_PAGE_READ = "0";
assert.equal((await review(article.text)).result.state, "off");
delete process.env.NESDC_AI_PAGE_READ;
// 검토 화면에서 고른 AI 모델: 목록에 있는 모델만 쓰고, 요청마다 따로 기억한다(동시에 돌아도 섞이지 않음).
const { MODEL_CHOICES, defaultModel, currentModel, withModel } = await import("../webservice/lib/ai.mjs");
assert.ok(MODEL_CHOICES.includes(defaultModel()) && MODEL_CHOICES.includes("gpt-5.5") && !MODEL_CHOICES.includes("gpt-5-mini"));
assert.equal(currentModel(), defaultModel());
const seen = await Promise.all([
  withModel("gpt-5.5", async () => { await new Promise(r => setTimeout(r, 20)); return currentModel(); }),
  withModel("없는-모델", async () => currentModel()),
  withModel(undefined, async () => currentModel()),
]);
assert.deepEqual(seen, ["gpt-5.5", defaultModel(), defaultModel()]);
assert.equal(currentModel(), defaultModel());
console.log("AI page reading tests passed");

// 2026-12-02 속도(리얼미터 17383 뉴스1, 검토 122초): 4쪽 '지역·성·연령별 사례수' 표(남자·여자·계가 두 번)는 사람 수 표라
// AI가 읽어도 % 칸이 하나도 없어 378칸을 모두 버렸다(80초). 이런 사례수 배분 쪽은 AI에게 보내지 않는다.
{
  const FIX = join(import.meta.dirname, "fixtures", "feedback-1202");
  const stats17383 = run({ base64: readFileSync(join(FIX, "17383_3.pdf")).toString("base64") });
  const reg = JSON.parse(readFileSync(join(FIX, "17383_registration.json"), "utf8"));
  const text = readFileSync(join(FIX, "17383_17abb165.txt"), "utf8").split("\r\n").join("\n");
  const found = reviewSources({ article: { text }, pdfs: { registration: reg, questionnaire: { pages: [] }, statistics: stats17383 }, kind: "citation" });
  const pages = pagesNeedingAi(stats17383, found, 4, text);
  assert.ok(!pages.includes(4), `고른 쪽 ${pages}`);
}
console.log("aipages 12-02 sample-size page tests passed");
