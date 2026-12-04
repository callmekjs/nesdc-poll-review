// 여론조사꽃 179차 ARS(17385) 결과통계표와 디지털타임스 기사 회귀 테스트(2026-12-01 담당자 의견: "AI가 PDF 3번 숫자를 못 읽어 회색이 많다").
// 1) 굵기별 NotoSansKR 글꼴의 ToUnicode에 한글이 없어 '정당지지도'가 '헣샇힎힎솒'처럼 밀린 글자로 읽혔다 → 글꼴 번역표를 바로잡아 읽는다.
// 2) 한 줄의 숫자 8개가 칸으로 나뉘지 않고 한 칸에 몰린 교차표 → 숫자의 가로 위치로 응답, 같은 높이의 이름으로 집단을 정한다.
// 3) 띄어쓰기 자리의 좁은 가짜 한자('70세埠이상'), 가운뎃점이 따로 읽힌 지역 이름('인천경기 ·') → '70세 이상', '인천·경기'.
// 4) '11월(11/06~11/28) 통합' 표는 월별 통합 표, '지난조사대비비교' 쪽은 AI 쪽 읽기에서 뺀다.
// 5) "▲50대 긍정 37.4%"처럼 바로 앞 집단 칸과 값이 다르면, 전체 행 값과 우연히 같아도 초록이 아니다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { pagesNeedingAi } from "../webservice/lib/aipages.mjs";

const FIX = join(import.meta.dirname, "fixtures", "17385");
const PY = process.env.PYTHON || "python";
const EXTRACT = join(import.meta.dirname, "..", "webservice", "extract_pdf.py");
const extract = raw => {
  const run = spawnSync(PY, [EXTRACT], { input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr || run.stdout.slice(0, 300));
  return JSON.parse(run.stdout);
};
const statistics = extract(readFileSync(join(FIX, "17385_3.pdf")));
const registration = JSON.parse(readFileSync(join(FIX, "registration.json"), "utf8"));
const article = readFileSync(join(FIX, "dt_article.txt"), "utf8").replace(/\r\n/g, "\n");
const pdfs = { registration, questionnaire: { pages: [] }, statistics };
const review = text => reviewSources({ article: { text }, pdfs, kind: "initial" });
const cells = statistics.table_values;
const cell = (title, row, column) => cells.filter(c => c.table_title === title && c.row_label === row && c.column_label === column);

// 1) 깨진 글꼴 3개를 같은 거리(0xDCE)로 바로잡고, 표 제목·질문이 한글로 읽힌다.
assert.equal(statistics.repaired_fonts?.length, 3, JSON.stringify(statistics.repaired_fonts));
assert.ok(statistics.repaired_fonts.every(f => f.shift === 0xDCE && f.before < 0.1 && f.after > 0.6));
assert.match(statistics.pages[7].text, /정당지지도/);
assert.match(statistics.pages[7].text, /호감이\s*가는\s*정당은\s*어디입니까/);
assert.doesNotMatch(statistics.pages[7].text, /헣샇힎/);
for (const title of ["정당지지도", "국정운영 평가", "김민석 대표 기대감", "조희대 탄핵", "ARS 11 월 통합 정당지지도"]) {
  assert.ok(cells.some(c => c.table_title === title), `표 제목 '${title}'이 없음: ${[...new Set(cells.map(c => c.table_title))]}`);
}

// 2) 한 칸에 몰린 숫자들이 머리글 칸에 맞게 나뉜다(8쪽·12쪽 원본과 대조한 값).
assert.equal(cell("정당지지도", "전체", "더불어민주당")[0]?.value, 36.6);
assert.equal(cell("정당지지도", "전체", "국민의힘")[0]?.value, 41.8);
assert.equal(cell("정당지지도", "전체", "조사완료사례수")[0]?.value, 1008);
assert.equal(cell("정당지지도", "서울", "국민의힘")[0]?.value, 50.7);
assert.equal(cell("국정운영 평가", "50대", "잘하고있다")[0]?.value, 43.4);
assert.equal(cell("국정운영 평가", "서울", "잘못하고있다")[0]?.value, 67.9);
// 정당지지도 표의 모든 줄은 응답 비율의 합이 100이다(어긋난 칸이 없다는 뜻).
const rows = new Map();
for (const c of cells.filter(c => c.table_title === "정당지지도" && c.unit === "%")) {
  const key = `${c.page}|${c.rect[1]}`;
  rows.set(key, (rows.get(key) || 0) + c.value);
}
assert.ok(rows.size >= 60, `정당지지도 줄 수 ${rows.size}`);
for (const [key, sum] of rows) assert.ok(Math.abs(sum - 100) <= 0.35, `${key} 합 ${sum}`);
// 지난 조사 대비 비교 쪽(11·15쪽)과 추이 쪽(10·14쪽)의 지난 값은 이번 조사 칸으로 읽지 않는다.
// 2026-12-04 PDF 리더 정교화: 추이 쪽은 지난 차수 줄만 시점 이름('2026년 11월(11/20~11/21) 178차')으로 읽고 이번(179차) 줄은 버린다.
// 비교 쪽(11·15쪽)은 여전히 읽지 않는다.
assert.ok(cells.filter(c => [10, 14].includes(c.page)).every(c => /^20\d{2}년 \d{1,2}월\(\d{2}\/\d{2}~\d{2}\/\d{2}\) \d+차$/.test(c.row_label) && !/179차$/.test(c.row_label)), "추이 쪽 줄에 시점이 없거나 이번 차수가 남음");
assert.ok(!cells.some(c => [11, 15].includes(c.page)), "추이·지난 조사 비교 쪽에서 칸을 읽음");

// 3) 집단 이름: 좁은 가짜 한자는 띄어쓰기, 따로 읽힌 가운뎃점은 제자리.
const labels = new Set(cells.map(c => c.row_label));
for (const label of ["70세 이상", "70세 이상 여성", "인천·경기", "대전·세종·충청", "부산·울산·경남", "18~29세", "농·임·축·어업"]) assert.ok(labels.has(label), `집단 이름 '${label}' 없음`);
assert.ok(![...labels].some(l => /[埠\ue000-\uf8ff]/.test(l)), "가짜 한자가 남음");

// 판정: 기사 숫자(권역·연령·이념별 국정평가, 정당지지도)
const findings = review(article);
const numbers = findings.filter(f => f.id.startsWith("number-"));
const red = numbers.filter(f => f.status === "수치 불일치");
assert.equal(red.length, 0, red.map(f => `${f.article.quote}: ${f.detail}`).join("\n"));
const at = (quote, before) => numbers.find(f => f.article.quote === quote && article.slice(Math.max(0, f.article.start - 20), f.article.start).includes(before));
for (const [quote, before, row, column] of [
  ["31.6%", "서울 긍정", "서울", "잘하고있다"],          // '긍정' = '잘하고 있다'
  ["70.2%", "부정", "부산·울산·경남", "잘못하고있다"],
  ["43.4%", "50대 긍정", "50대", "잘하고있다"],
  ["50.7%", "국힘", "서울", "국민의힘"],
  ["36.6%", "급락한", "전체", "더불어민주당"],          // 4) 11월 통합 표와 헷갈리지 않는다
]) {
  const f = at(quote, before);
  assert.equal(f?.status, "충족·일치", `${before} ${quote}: ${f?.detail}`);
  assert.equal(f.pdf.row, row, `${before} ${quote}: ${f.detail}`);
  assert.equal(f.pdf.column, column, `${before} ${quote}: ${f.detail}`);
}
assert.ok(numbers.filter(f => f.status === "충족·일치").length >= 50, `초록 ${numbers.filter(f => f.status === "충족·일치").length}`);

// 5) "▲50대 긍정 37.4%"(실제 43.4%): 50대 칸과 다르고 전체 행 37.4와만 같다 → 초록 아님.
{
  const changed = article.replace("▲50대 긍정 43.4%", "▲50대 긍정 37.4%");
  assert.notEqual(changed, article);
  const f = review(changed).find(f => f.article?.quote === "37.4%" && changed.slice(f.article.start - 8, f.article.start).includes("50대"));
  assert.notEqual(f?.status, "충족·일치", f?.detail);
}
// 숫자를 일부러 바꾼 기사: 초록이 남으면 안 된다(+1, −6).
for (const delta of [1, -6]) {
  let text = article;
  const greens = numbers.filter(f => f.status === "충족·일치" && /^\d+\.\d%$/.test(f.article.quote)).sort((a, b) => b.article.start - a.article.start);
  const changedAt = new Set();
  for (const f of greens) {
    const v = (parseFloat(f.article.quote) + delta).toFixed(1) + "%";
    if (v.length !== f.article.quote.length || parseFloat(v) <= 0) continue;
    text = text.slice(0, f.article.start) + v + text.slice(f.article.end);
    changedAt.add(f.article.start);
  }
  const still = review(text).filter(f => changedAt.has(f.article?.start) && f.status === "충족·일치");
  assert.equal(still.length, 0, `delta ${delta}: ` + still.map(f => `${f.article.quote} ${f.detail}`).join("\n"));
}

// AI 쪽 읽기: 프로그램이 이미 읽은 쪽, 지난 조사 비교 쪽(15쪽), 집단 이름 속 숫자('30'+'대')가 있는 쪽은 다시 보내지 않는다.
assert.deepEqual(pagesNeedingAi(statistics, findings, 4, article), []);

// 정상 PDF는 바로잡지 않는다(갤럽 684호).
{
  const run = spawnSync(PY, ["-c", "import sys,json;sys.path.insert(0,sys.argv[1]);import extract_pdf as E;raw=open(sys.argv[2],'rb').read();out,fixed=E.repair_hangul_fonts(raw);print(json.dumps([out is raw, fixed]))",
    join(import.meta.dirname, "..", "webservice"), join(import.meta.dirname, "fixtures", "17380", "17380_3.pdf")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), [true, []]);
}
console.log("flower_1201 tests passed");
