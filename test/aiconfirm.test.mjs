// 'AI 확인 초록' 시험(2026-11-22): AI는 칸 이름만 고르고, 값 비교는 프로그램이 한다.
// AI가 고른 칸의 값이 기사 숫자와 같을 때만 초록, 다르면 회색 유지(빨강 금지).
import assert from "node:assert/strict";
import { aiConfirmTargets, buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";

const cell = (row, column, value, page = 8, table_id = "8:0", title = "검찰개혁 방향") => ({
  value, unit: "%", raw: String(value), table_title: title, row_label: row, column_label: column, page,
  rect: [10, 10, 20, 20], table_index: 0, table_id, source: "detected_table",
});
const pdfs = { statistics: { table_values: [
  cell("전체", "이대통령", 29.4), cell("전체", "유시민등강경파", 26.6), cell("서울", "유시민등강경파", 30.1),
  cell("서울", "이대통령", 27.6), cell("전체", "더불어민주당", 41.2, 4, "4:0", "정당 지지도"),
  { ...cell("전체", "사례수", 1033), unit: "명" },
] } };
const gray = (id, quote, reason = "unresolved_cell", extra = {}) => ({ id, item: "기사 수치", status: "추가 확인 필요",
  article: { start: 0, end: quote.length, quote }, pdf: null, detail: "대응하는 결과통계표 칸을 확정하지 못했습니다.", comparisonReason: reason, ...extra });

// 1) 대상 고르기: % 회색만, 어림값·다른 조사·교차 집단은 제외
const findings = [
  gray("number-0", "29.4%"), gray("number-1", "30.1%"), gray("number-2", "27.6%"), gray("number-3", "41.2%"),
  gray("number-4", "30%", "approximate_expression"), gray("number-5", "26.6%", "poll_scope_uncertain"),
  gray("number-6", "26.6%", "cross_group_unavailable"), gray("number-7", "3.2%p"),
  gray("number-8", "26.6%", "unresolved_cell", { scope: "other" }),
  { ...gray("number-9", "26.6%"), status: "충족·일치" },
];
assert.deepEqual(aiConfirmTargets(findings).map(f => f.id), ["number-0", "number-1", "number-2", "number-3"]);

// 2) 표 묶기: 값은 AI에게 보내는 정보에 없어야 한다
const tables = buildAiTables(pdfs);
assert.equal(tables.length, 2);
assert.deepEqual(tables[0].rows, ["전체", "서울"]);
assert.ok(!tables[0].columns.includes("사례수"), "사례수(명) 열은 제외");
{
  const input = { statistics: { table_values: [
    cell("전체", "", 20, 1, "1:0", "제목만 있는 표"),
    cell("전체", "찬성", 30, 2, "2:0", "질문 A"), cell("전체", "찬성", 40, 3, "3:0", "질문 B"),
  ] } };
  const indexed = buildAiTables(input);
  assert.deepEqual(indexed.map(t => [t.id, t.title]), [[0, "질문 A"], [1, "질문 B"]]);
  const finding = gray("number-0", "40%");
  applyAiCellPicks([finding], [{ id: finding.id, table_id: indexed[0].id, row: "전체", column: "찬성" }], indexed);
  assert.equal(finding.status, "추가 확인 필요");
  assert.equal(finding.pdf.table, "질문 A");
}

// 2-1) 정당 지지도 표의 정당 칸은 그 정당 이름(줄임말 포함)이 같은 문장이나 앞 문장에 있을 때만 초록(2026-11-25 경기일보).
//      "▲경기·인천(41.2%)의 지지율"처럼 정당 이름이 없는 문장을 AI가 정당 칸에 맞추면 값이 우연히 같아도 거짓 초록이다.
{
  const at = (text, quote) => ({ ...gray("number-0", quote), article: { start: text.indexOf(quote), end: text.indexOf(quote) + quote.length, quote } });
  const party = tables.findIndex(t => t.title === "정당 지지도");
  const pick = [{ id: "number-0", table_id: party, row: "전체", column: "더불어민주당" }];
  const noName = "권역별로 살펴보면 ▲경기·인천(41.2%) ▲서울(34%)의 지지율을 보였다.";
  const f1 = at(noName, "41.2%");
  const s1 = applyAiCellPicks([f1], pick, tables, noName);
  assert.equal(f1.status, "추가 확인 필요");
  assert.equal(s1.unanchored, 1);
  assert.match(f1.detail, /정당 칸.*기사 문장에 나오지 않아/);
  for (const text of ["정당 지지도는 민주당과 국민의힘이 각각 41.2%, 28%를 기록했다.", "민주당이 앞섰다. 지지율은 41.2%였다."]) {
    const f2 = at(text, "41.2%");
    applyAiCellPicks([f2], pick, tables, text);
    assert.equal(f2.status, "충족·일치", text);
  }
  // 기사 글을 넘기지 않으면 예전과 같다(이 조건을 쓰지 않음).
  const f3 = at(noName, "41.2%");
  applyAiCellPicks([f3], pick, tables);
  assert.equal(f3.status, "충족·일치");
}

// 3) 검증: 값이 같을 때만 초록
const stats = applyAiCellPicks(findings, [
  { id: "number-0", table_id: 0, row: "전체", column: "이대통령" },          // 29.4 = 29.4 → 초록
  { id: "number-1", table_id: 0, row: "서울", column: "이대통령" },          // 27.6 ≠ 30.1 → 회색 유지
  { id: "number-2", table_id: 0, row: "부산", column: "이대통령" },          // 없는 행 → 무시
  { id: "number-3", table_id: -1, row: "", column: "" },                   // AI가 모르겠다고 함
  { id: "number-9", table_id: 0, row: "전체", column: "유시민등강경파" },     // 이미 초록인 항목은 건드리지 않음
  { id: "number-4", table_id: 0, row: "전체", column: "이대통령" },          // 대상 아닌 어림값 → 무시
], tables);
const byId = id => findings.find(f => f.id === id);
assert.equal(byId("number-0").status, "충족·일치");
assert.equal(byId("number-0").aiConfirmed, true);
assert.equal(byId("number-0").pdf.page, 8);
assert.match(byId("number-0").detail, /AI 확인 일치/);
assert.equal(byId("number-1").status, "추가 확인 필요");
assert.equal(byId("number-1").aiCell.quote, "27.6");
assert.match(byId("number-1").detail, /기사와 달라/);
assert.equal(byId("number-2").status, "추가 확인 필요");
assert.equal(byId("number-3").status, "추가 확인 필요");
assert.equal(byId("number-9").aiConfirmed, undefined);
assert.equal(byId("number-4").status, "추가 확인 필요", "어림값은 AI 답이 와도 바꾸지 않음");
assert.equal(byId("number-4").aiCell, undefined);
assert.ok(!findings.some(f => f.status === "수치 불일치"), "AI 결과로 빨강이 생기면 안 됨");
assert.equal(stats.confirmed, 1);

// 4) 요청 형식: gpt-5 기본, temperature 없음, 표 값 미전송
process.env.OPENAI_API_KEY = "test-key";
delete process.env.OPENAI_MODEL;
const { confirmNumbersWithAi, splitIntoLanes } = await import("../webservice/lib/ai.mjs");
const originalFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  sent.push(body);
  const { tasks } = JSON.parse(body.messages[1].content);
  const answers = tasks.map(t => t.id === "number-0" ? { id: t.id, table_id: 0, row: "전체", column: "이대통령" } : { id: t.id, table_id: -1, row: "", column: "" });
  answers.push({ id: "number-99", table_id: 0, row: "전체", column: "이대통령" }); // 요청에 없던 id → 버림
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answers }) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
};
try {
  const article = { text: "전체 응답자의 29.4%는 이 대통령 방향에 동의했다." };
  const fresh = [gray("number-0", "29.4%")];
  fresh[0].article = { start: 9, end: 14, quote: "29.4%" };
  const result = await confirmNumbersWithAi(article, fresh, pdfs);
  assert.equal(result.state, "used");
  assert.equal(result.model, "gpt-5.4-mini");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].temperature, undefined);
  assert.ok(sent[0].max_completion_tokens >= 4000);
  const payload = JSON.parse(sent[0].messages[1].content);
  assert.ok(!JSON.stringify(payload.tables).includes("29.4"), "표 값은 보내지 않는다");
  assert.deepEqual(result.picks.map(p => p.id), ["number-0"]);
  applyAiCellPicks(fresh, result.picks, result.tables);
  assert.equal(fresh[0].status, "충족·일치");

  // 2026-11-29: 6개씩 여러 묶음(최대 8개)으로 고르게 나눠 동시에 묻는다(숫자 20개 → 요청 4번, 5개씩).
  sent.length = 0;
  const many = Array.from({ length: 20 }, (_, i) => Object.assign(gray(`number-${i}`, "29.4%"), { article: { start: 9, end: 14, quote: "29.4%" } }));
  await confirmNumbersWithAi(article, many, pdfs);
  assert.deepEqual(sent.map(body => JSON.parse(body.messages[1].content).tasks.length), [5, 5, 5, 5]);
  // 고르게 나눈다: 16개 → 6·5·5(예전 15+1), 7개 → 4·3, 6개 → 한 묶음, 60개 → 8개 묶음에 8·7개.
  const lens = n => splitIntoLanes(Array.from({ length: n }, (_, i) => i)).map(b => b.length);
  assert.deepEqual(lens(16), [6, 5, 5]);
  assert.deepEqual(lens(7), [4, 3]);
  assert.deepEqual(lens(6), [6]);
  assert.deepEqual(lens(48), Array(8).fill(6));
  assert.deepEqual(lens(60), [8, 8, 8, 8, 7, 7, 7, 7]);
  assert.deepEqual(splitIntoLanes(Array.from({ length: 10 }, (_, i) => i)).flat(), Array.from({ length: 10 }, (_, i) => i), "순서·빠짐 없음");
  assert.deepEqual(lens(0), []);

  process.env.NESDC_AI_NUMBER_CONFIRM = "0";
  assert.equal((await confirmNumbersWithAi(article, [gray("number-0", "29.4%")], pdfs)).state, "off");
} finally {
  globalThis.fetch = originalFetch;
  delete process.env.NESDC_AI_NUMBER_CONFIRM;
  delete process.env.OPENAI_API_KEY;
}
console.log("aiconfirm tests passed");

// 5) 같은 값이 나란히 있을 때 두 숫자를 한 칸에 붙이면 초록으로 두지 않는다
{
  const tablesDup = buildAiTables({ statistics: { table_values: [cell("잘모름", "장동혁", 7.5), cell("잘모름", "조국", 7.5)] } });
  const dup = [gray("number-0", "7.5%"), gray("number-1", "7.5%")];
  dup[1].article = { start: 15, end: 19, quote: "7.5%" };
  const s = applyAiCellPicks(dup, [
    { id: "number-0", table_id: 0, row: "잘모름", column: "장동혁" },
    { id: "number-1", table_id: 0, row: "잘모름", column: "장동혁" },
  ], tablesDup);
  assert.equal(s.duplicate, 2);
  assert.ok(dup.every(f => f.status === "추가 확인 필요"));
  // 기사 앞뒤 멀리 떨어진 같은 숫자(제목과 본문)는 각각 확인할 수 있다
  const far = [gray("number-0", "7.5%"), gray("number-1", "7.5%")];
  far[1].article = { start: 500, end: 504, quote: "7.5%" };
  applyAiCellPicks(far, [{ id: "number-0", table_id: 0, row: "잘모름", column: "장동혁" }, { id: "number-1", table_id: 0, row: "잘모름", column: "장동혁" }], tablesDup);
  assert.ok(far.every(f => f.status === "충족·일치"));
}
console.log("aiconfirm duplicate-cell tests passed");

// 2026-12-02 담당자 의견(리얼미터 17383): 제목 "국힘 42.6%"와 본문 "국민의힘이 42.6%"는 같은 칸을 정당하게 두 번 가리킨다.
// 서로 다른 문장이고 각 숫자 바로 앞(12자 안)에 그 칸의 이름(줄임말 포함)이 있으면 겹침으로 보지 않는다.
{
  const tablesParty = buildAiTables({ statistics: { table_values: [cell("전체", "국민의힘", 42.6), cell("전체", "더불어민주당", 41.8), cell("전체", "조국혁신당", 42.6)] } });
  const text = "국힘 42.6% 민주 41.8% 접전\n리얼미터 조사에서 국민의힘이 42.6%로 집계됐다.";
  const both = [gray("number-0", "42.6%"), gray("number-1", "42.6%")];
  both[0].article = { start: text.indexOf("42.6%"), end: text.indexOf("42.6%") + 5, quote: "42.6%" };
  both[1].article = { start: text.lastIndexOf("42.6%"), end: text.lastIndexOf("42.6%") + 5, quote: "42.6%" };
  applyAiCellPicks(both, [{ id: "number-0", table_id: 0, row: "전체", column: "국민의힘" }, { id: "number-1", table_id: 0, row: "전체", column: "국민의힘" }], tablesParty, text);
  assert.ok(both.every(f => f.status === "충족·일치"), both.map(f => f.detail).join(" / "));
  // 같은 문장 안의 같은 값(다른 이름 앞)은 그대로 회색
  const text2 = "국민의힘 42.6%, 조국혁신당 42.6%로 같았다.";
  const pair = [gray("number-0", "42.6%"), gray("number-1", "42.6%")];
  pair[0].article = { start: text2.indexOf("42.6%"), end: text2.indexOf("42.6%") + 5, quote: "42.6%" };
  pair[1].article = { start: text2.lastIndexOf("42.6%"), end: text2.lastIndexOf("42.6%") + 5, quote: "42.6%" };
  applyAiCellPicks(pair, [{ id: "number-0", table_id: 0, row: "전체", column: "국민의힘" }, { id: "number-1", table_id: 0, row: "전체", column: "국민의힘" }], tablesParty, text2);
  assert.ok(pair.every(f => f.status === "추가 확인 필요"), pair.map(f => f.status).join(","));
}
console.log("aiconfirm same-cell-twice tests passed");
