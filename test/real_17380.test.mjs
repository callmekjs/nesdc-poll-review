// 한국갤럽 데일리 오피니언 684호(17380)와 매일경제 기사 회귀 테스트(2026-11-27 담당자 의견 2건).
// 1) 매경 기사 끝 뒤에 붙은 'AI 해설'·추천기사·주요뉴스까지 본문으로 읽어, 추천기사의 다른 조사기관 이름(NBS 등) 때문에
//    본문 숫자 전체가 '어느 조사인지 모름'이 되었다.
// 2) 이 결과표는 이번 조사 줄 이름이 날짜('11월 24~26일')이고 지난 조사 줄이 같은 표에 있으며, 두 문항 표가 옆으로 붙어 있다.
// 3) 이유 나열 문장("부정 평가자는 그 이유로 … '부동산 정책'(14%)")이 직무 평가 '잘못하고 있다 50%'와 비교되어 거짓 빨강이 났다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { trimArticleHead, trimArticleTail } from "../webservice/lib/articletext.mjs";
import { ownPollNames, pollScope } from "../webservice/lib/pollscope.mjs";
import { segments, otherPeriodBefore } from "../webservice/lib/numbers.mjs";
import { pagesNeedingAi } from "../webservice/lib/aipages.mjs";
import { buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";

const FIX = join(import.meta.dirname, "fixtures", "17380");
const raw = readFileSync(join(FIX, "17380_3.pdf"));
const result = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
  input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 100 * 1024 * 1024,
});
assert.equal(result.status, 0, result.stderr || result.stdout.slice(0, 300));
const statistics = JSON.parse(result.stdout);
const registration = JSON.parse(readFileSync(join(FIX, "registration.json"), "utf8"));
const mk = readFileSync(join(FIX, "mk_article.txt"), "utf8").replace(/\r\n/g, "\n");
const pdfs = { registration, questionnaire: { pages: [] }, statistics };
const review = text => reviewSources({ article: { text }, pdfs, kind: "citation" });
const RED = "수치 불일치";

// 이유 나열 문장: 직무 평가 칸(잘못하고 있다 50%)과 비교해 빨강을 내면 안 된다.
{
  const from = mk.indexOf("대통령 직무 수행 긍정 평가자에게");
  const to = mk.indexOf("등을 선택했다.") + "등을 선택했다.".length;
  const text = mk.slice(from, to);
  const findings = review(text);
  const red = findings.filter(f => f.status === RED);
  assert.equal(red.length, 0, red.map(f => `${f.article.quote}: ${f.detail}`).join("\n"));
  const at14 = findings.find(f => f.article?.quote === "14%");
  assert.notEqual(at14.pdf?.column, "잘못하고있다", at14.detail);
}

// 기사 끝 뒤에 붙은 'AI 해설'·추천기사·주요뉴스를 잘라 낸다(의견 1).
{
  const cut = trimArticleTail(mk);
  assert.ok(cut.text.endsWith("자세한 내용은 중앙여론조사심의위원회 홈페이지에서 확인할 수 있다."), cut.text.slice(-80));
  assert.ok(cut.cutAt > 1400 && cut.cutAt < 1600, `cutAt ${cut.cutAt}`);
  // 덧붙은 글의 다른 조사기관 이름(NBS 등)이 사라져 '이번 조사 하나만 다룬 기사'로 본다.
  assert.equal(pollScope(cut.text, segments(cut.text), ownPollNames({ registration })).multi, false);
  // 맨 위의 버튼 글('AI 해설')은 본문 앞이므로 자르지 않는다(Review Focus 1).
  const body = mk.slice(0, mk.indexOf("매일경제 AI 서비스"));
  assert.equal(trimArticleTail("제목\nAI 해설\n" + body).cutAt, null);
  // 문장 속에 섞인 문구는 자르지 않는다. 다음 줄의 'AI 해설'에서 잘린다(Review Focus 2).
  const inSentence = trimArticleTail(mk.replace("매일경제 AI 서비스", "매일경제 AI 서비스를 이용해 요약했다"));
  assert.ok(inSentence.text.includes("매일경제 AI 서비스를 이용해 요약했다"));
  assert.equal(inSentence.text.includes("에디터 픽"), false);
  // 문구가 없으면 그대로 둔다.
  assert.deepEqual(trimArticleTail("본문 40%였다."), { text: "본문 40%였다.", cutAt: null });
  // 최종 검토 지적 2: 본문 앞에 AI 요약 덩어리가 있으면 첫 안내 줄에서만 판단하고, 그 뒤에서 다시 찾지 않는다.
  // (요약 + Key Points가 300자를 넘고, 그 뒤 'AI 해설' 버튼 줄이 오고, 그 다음에 본문이 오는 모양)
  const aiStart = mk.indexOf("나만의 AI 비서");
  const aiBlock = mk.slice(aiStart, mk.indexOf("1. 사건 개요", aiStart));
  const summaryFirst = "제목\n" + aiBlock + "AI 해설\n" + body;
  assert.equal(trimArticleTail(summaryFirst).cutAt, null, "앞쪽 요약 때문에 본문을 잘라 버리면 안 된다");
  // 최종 검토 지적 3: 잘라 낼 부분에 법정 기재사항(표본오차·응답률·심의위원회)이 있으면 본문 중간이므로 자르지 않는다.
  const paras = body.trimEnd().split("\n\n");
  const sidebar = [...paras.slice(0, -1), "많이 본 뉴스", paras.at(-1)].join("\n\n");
  assert.equal(trimArticleTail(sidebar).cutAt, null, "본문 중간에 낀 옆 칸 제목에서 자르면 안 된다");
  // 잘린 전체 기사에서 수치 불일치(빨강)는 없다.
  const red = review(cut.text).filter(f => f.status === RED);
  assert.equal(red.length, 0, red.map(f => `${f.article.quote}: ${f.detail}`).join("\n"));
}

// 2026-11-29 담당자 요청(TV조선): 기자 메일 줄 "hee@chosun.com"까지만 기사로 가져온다.
// 그 뒤 다른 기사 제목·영상 목록과 썸네일 7장(AI 토큰 낭비)이 붙어 왔다.
{
  const tv = readFileSync(join(FIX, "tvchosun_article.txt"), "utf8").replace(/\r\n/g, "\n");
  const cut = trimArticleTail(tv);
  assert.ok(cut.text.endsWith("최원희 기자디지털뉴스부\nhee@chosun.com"), cut.text.slice(-80));
  for (const gone of ["음료수", "구독신청", "아르헨티나", "브라질 국채"]) assert.ok(!cut.text.includes(gone), gone);
  for (const kept of ["41%", "응답자는 23%였다", "±3.1%포인트", "중앙선거여론조사심의위원회"]) assert.ok(cut.text.includes(kept), kept);
  // 그림은 '글 길이 안'만 남기므로(server.mjs), 메일 줄 뒤 영상 썸네일(offset 902~)은 빠지고 본문 그림(176)은 남는다.
  assert.ok(cut.text.length > 176 && cut.text.length < 902, `len ${cut.text.length}`);
  // 잘린 기사에 빨강은 없다.
  const red = review(cut.text).filter(f => f.status === RED);
  assert.equal(red.length, 0, red.map(f => `${f.article.quote}: ${f.detail}`).join("\n"));
  // 맨 위 기자 메일 줄(앞 글이 짧음)에서는 자르지 않는다.
  const top = "제목 41%\n홍길동 기자 hong@example.com\n" + tv.slice(tv.indexOf("이재명 대통령의"), tv.indexOf("최원희 기자디지털뉴스부"));
  assert.equal(trimArticleTail(top).cutAt, null);
  // 메일 줄 뒤에 조사 개요(표본오차·응답률 등)가 이어지면 자르지 않는다.
  const after = tv.slice(0, tv.indexOf("\"배송")) + "※ 이번 조사의 응답률은 10.9%다.\n";
  assert.equal(trimArticleTail(after).cutAt, null);
  // 문장 속 메일 주소(제보 안내 문장)는 기사 끝으로 보지 않는다.
  const sentence = tv.replace("hee@chosun.com", "제보는 hee@chosun.com 으로 보내 주시기 바랍니다.");
  assert.equal(trimArticleTail(sentence).cutAt, null);
  // 본문 중간 사진 설명의 사진기자 메일에서는 자르지 않는다(기자 줄이 아님). 그 뒤 진짜 기자 메일 줄에서 자른다.
  const body = tv.slice(0, tv.indexOf("정당 지지율은"));
  for (const caption of ["정상회의 일정 마친 이재명 대통령 귀국 nkhwang@yna.co.kr", "사진=연합뉴스\nphoto@yna.co.kr"]) {
    const mid = body + caption + "\n\n" + tv.slice(tv.indexOf("정당 지지율은"));
    const midCut = trimArticleTail(mid);
    assert.ok(midCut.text.includes("의견을 유보한 응답자는 23%였다") && midCut.text.endsWith("hee@chosun.com"), caption);
  }
  // 2026-11-29 담당자 요청: 제목 위 메뉴 글("폰트 크기 조절 … 정치 / 전체")도 읽지 않는다. 페이지 제목 줄부터 남긴다.
  const title = "이 대통령 지지율 41%…조희대 탄핵 반대 42%·찬성 35%";
  const head = trimArticleHead(tv, [`${title} | TV조선`, title]);
  assert.ok(head.text.startsWith(title), head.text.slice(0, 40));
  assert.equal(head.cutAt, tv.indexOf(title));
  for (const gone of ["폰트 크기", "카카오톡", "URL 복사"]) assert.ok(!head.text.includes(gone), gone);
  assert.ok(trimArticleTail(head.text).text.endsWith("hee@chosun.com"));
  // 제목을 모르거나, 제목 앞에 기사 문장이 있으면 자르지 않는다.
  assert.equal(trimArticleHead(tv, []).cutAt, null);
  assert.equal(trimArticleHead("이재명 대통령의 국정 수행 지지율이 41%를 기록했다는 여론조사 결과가 나왔다고 한다.\n" + title + "\n본문", [title]).cutAt, null);
  // "[중앙신문 = 이상준 기자 (bm2112@jasm.co.kr)]"처럼 기자 이름과 메일이 한 줄이면 그 줄까지 남긴다.
  const oneLine = tv.replace("최원희 기자디지털뉴스부\nhee@chosun.com", "[중앙신문 = 이상준 기자 (bm2112@jasm.co.kr)]");
  assert.ok(trimArticleTail(oneLine).text.endsWith("(bm2112@jasm.co.kr)]"));
}

// 결과표 읽기(의견 2): 이번 조사 줄(날짜)은 '전체'로, 지난 조사 줄은 빼고, 옆으로 붙은 표와 좌우 이유 목록을 나눈다.
{
  const values = statistics.table_values;
  const find = (page, title, row, column) => values.filter(v => v.page === page && title.test(v.table_title) && v.row_label === row && v.column_label === column);
  for (const [page, title, row, column, value] of [
    [15, /비상계엄/, "전체", "내란이다", 57],
    [15, /비상계엄/, "전체", "내란아니다", 31],
    [15, /한덕수/, "전체", "잘된판결", 31],
    [15, /한덕수/, "전체", "잘못된판결", 46],
    [16, /조희대/, "전체", "찬성", 35],
    [16, /조희대/, "전체", "반대", 42],
    [16, /조희대/, "서울", "찬성", 36],
    [16, /조희대/, "서울", "반대", 45],
    [11, /긍정 평가 이유/, "전체", "외교", 29],
    [11, /긍정 평가 이유/, "전체", "경제/민생", 10],
    [11, /긍정 평가 이유/, "전체", "부동산정책", 1],
    [11, /부정 평가 이유/, "전체", "경제/민생", 22],
    [11, /부정 평가 이유/, "전체", "도덕성문제/본인재판회피", 16],
    [11, /부정 평가 이유/, "전체", "부동산정책", 14],
  ]) {
    const cells = find(page, title, row, column);
    assert.equal(cells.length, 1, `${page}쪽 ${title} / ${row} / ${column}: ${cells.length}개`);
    assert.equal(cells[0].value, value, `${page}쪽 ${row} / ${column}`);
    assert.ok(cells[0].rect?.[0] > 0, "칸 위치가 있어야 PDF에 네모를 그린다");
  }
  const pages1516 = values.filter(v => v.page === 15 || v.page === 16);
  assert.ok(!pages1516.some(v => /^\d{4}년|^\d{1,2}월/.test(v.row_label)), "지난 조사·이번 조사 날짜 줄이 줄 이름으로 남으면 안 된다");
  assert.ok(!values.some(v => v.page === 15 && v.row_label === "전체" && [71, 64].includes(v.value)), "지난 조사 값이 '전체'가 되면 안 된다");

  // 잘린 매경 기사: 이번 조사 값은 초록, 지난 조사 값(71%·64%)은 초록도 빨강도 아니다.
  const text = trimArticleTail(mk).text;
  const findings = review(text);
  const at = (quote, after) => findings.find(f => f.article?.quote === quote && f.article.start === text.indexOf(quote, text.indexOf(after)));
  for (const [quote, after] of [
    ["57%", "12·3 비상계엄 ‘내란이다’"], ["57%", "물은 결과에서는"], ["31%", "57%가 ‘내란이다’"],
    ["46%", "‘잘못된 판결’이라는 응답이"], ["31%", "‘잘된 판결’이라는 응답이"], ["35%", "탄핵에 대해선"], ["42%", "35%가 ‘찬성’"],
    ["29%", "‘외교’("], ["10%", "‘경제/민생’("], ["22%", "부정 평가자는"], ["16%", "‘도덕성 문제"], ["14%", "‘부동산 정책’("],
  ]) {
    const f = at(quote, after);
    assert.equal(f?.status, "충족·일치", `${after} … ${quote}: ${f?.detail}`);
  }
  // 월간 통합 쪽(20~37쪽)의 달별 '전체' 줄이 이번 조사 값과 겹쳐 '여러 표'가 되면 안 된다(회귀 점검에서 41%·37% 회색).
  for (const [quote, after] of [["41%", "[속보] 이 대통령 지지율"], ["37%", "…민주"], ["50%", "부정 평가는"], ["26%", "무당층은"]]) {
    const f = at(quote, after);
    assert.equal(f?.status, "충족·일치", `${after} … ${quote}: ${f?.detail}`);
  }
  for (const [quote, after] of [["71%", "12월 10~12일 조사에서는"], ["64%", "올해 2월에는"]]) {
    const f = at(quote, after);
    assert.ok(!["충족·일치", RED].includes(f.status), `${quote}: ${f.status} ${f.detail}`);
  }
  assert.equal(findings.filter(f => f.status === RED).length, 0);
}

// 최종 검토 지적 1: 부정 쪽을 '잘못하고 있다'로만 부르면 긍정 이유 목록과 비교되어 거짓 빨강이 났다.
// 이유 목록 칸은 프로그램이 위치로 읽었어도 좌우 어느 목록인지 문장으로 확정하기 어렵다 → 맞으면 초록, 다르면 회색(빨강 금지).
for (const text of [
  "긍정 평가 이유로는 외교(29%)가 꼽혔다. 반면 직무를 잘못하고 있다고 본 사람들은 경제/민생(22%)과 부동산 정책(14%)을 이유로 들었다.",
  "반면 잘못하고 있다는 응답자는 경제/민생(22%)을 이유로 꼽아 긍정 평가 이유와 대비됐다.",
]) {
  const red = review(text).filter(f => f.status === RED);
  assert.equal(red.length, 0, red.map(f => `${f.article.quote}: ${f.detail}`).join("\n"));
}

// 2026-11-27 외부 검토(GPT) 사례: 숫자 값이 아니라 기사 문맥으로 칸을 먼저 정한다. 판정과 함께 실제로 연결된 쪽·표·열까지 본다.
{
  const GREEN = "충족·일치";
  const pick = (text, quote, after = "") => {
    const start = text.indexOf(quote, text.indexOf(after));
    return review(text).find(f => f.article?.quote === quote && f.article.start === start);
  };
  const where = f => f?.pdf ? `${f.pdf.page}쪽 ${f.pdf.table} / ${f.pdf.row} / ${f.pdf.column}` : "근거 없음";
  const expectCell = (f, page, table, column, label) => {
    assert.equal(f?.pdf?.page, page, `${label}: ${where(f)} ${f?.detail}`);
    assert.match(f.pdf.table || "", table, `${label}: ${where(f)}`);
    assert.equal(f.pdf.column, column, `${label}: ${where(f)}`);
  };
  const text = trimArticleTail(mk).text;
  // 1) "23%는 의견을 유보했다"는 앞 문장의 한덕수 판결 문항의 '모름/응답거절'이다(대통령 직무 평가 '의견유보' 9%가 아니다).
  for (const [quote, after, page, table] of [["23%", "한덕수 전 총리 ‘내란", 15, /한덕수/], ["12%", "물은 결과에서는", 15, /비상계엄/], ["23%", "35%가 ‘찬성’", 16, /조희대/]]) {
    const f = pick(text, quote, after);
    assert.equal(f?.status, GREEN, `${after} … ${quote}: ${where(f)} ${f?.detail}`);
    expectCell(f, page, table, "모름/응답거절", `${after} … ${quote}`);
  }
  // 숫자만 9%로 바꿔도 근거 칸은 그대로(15쪽 23%)이고 초록이 아니다.
  {
    const changed = text.replace("23%는 의견을 유보했다", "9%는 의견을 유보했다");
    const f = pick(changed, "9%", "한덕수 전 총리 ‘내란");
    assert.notEqual(f?.status, GREEN, `${where(f)} ${f?.detail}`);
    expectCell(f, 15, /한덕수/, "모름/응답거절", "23→9 바꾼 기사");
    assert.equal(f.expected, "23%");
  }
  // 2) 같은 31%라도 항목이 다르면 근거 칸이 다르다.
  for (const [quote, after, page, table, column] of [
    ["31%", "57%가 ‘내란이다’", 15, /비상계엄/, "내란아니다"], ["31%", "‘잘된 판결’이라는", 15, /한덕수/, "잘된판결"],
    ["57%", "물은 결과에서는", 15, /비상계엄/, "내란이다"], ["42%", "35%가 ‘찬성’", 16, /조희대/, "반대"],
  ]) {
    const f = pick(text, quote, after);
    assert.equal(f?.status, GREEN, `${after} … ${quote}: ${f?.detail}`);
    expectCell(f, page, table, column, `${after} … ${quote}`);
  }
  // 3) "…가 뒤를 이었다"는 앞 문장(긍정 평가 이유)을 이어받는다(연합뉴스).
  const yh = "이 대통령 직무 긍정 평가자들은 그 이유로 ‘외교’(29%)를 가장 많이 꼽았다. ‘경제·민생’(10%), ‘전반적으로 잘한다’(7%)가 뒤를 이었다.";
  for (const [quote, column] of [["10%", "경제/민생"], ["7%", "전반적으로잘한다"]]) {
    const f = pick(yh, quote);
    assert.equal(f?.status, GREEN, `${quote}: ${where(f)} ${f?.detail}`);
    expectCell(f, 11, /긍정 평가 이유/, column, `연합 ${quote}`);
  }
  // 4) 한 문장에 긍정·부정 이유가 같이 나오면 각 숫자는 자기 앞의 긍정/부정 표를 쓴다. 값을 서로 바꾸면 초록도 빨강도 아니다.
  const both = "긍정 평가 이유로는 경제/민생 10%, 부정 평가 이유로는 경제/민생 22%가 꼽혔다.";
  const swapped = "긍정 평가 이유로는 경제/민생 22%, 부정 평가 이유로는 경제/민생 10%가 꼽혔다.";
  for (const [t, quote, table, green] of [[both, "10%", /긍정 평가 이유/, true], [both, "22%", /부정 평가 이유/, true],
    [swapped, "22%", /긍정 평가 이유/, false], [swapped, "10%", /부정 평가 이유/, false]]) {
    const f = pick(t, quote);
    if (green) assert.equal(f?.status, GREEN, `${t} ${quote}: ${where(f)} ${f?.detail}`);
    else assert.ok(![GREEN, RED].includes(f?.status), `${t} ${quote}: ${f?.status} ${where(f)}`);
    expectCell(f, 11, table, "경제/민생", `${t} ${quote}`);
  }
  // 5) 지난 조사(2024년 12월) 숫자를 이번 조사 칸으로 초록 처리하면 안 된다. 그 줄(71%)은 결과표에서 읽지 않으므로 회색이다.
  for (const t of ["12·3 비상계엄을 내란으로 보는지 물은 결과, 2024년 12월 조사에서 57%가 ‘내란이다’라고 답했다.",
    "2024년 12월 조사에서는 71%가 ‘내란이다’라고 답했다."]) {
    const f = pick(t, t.match(/\d+%/)[0]);
    assert.ok(![GREEN, RED].includes(f?.status), `${t}: ${f?.status} ${where(f)}`);
  }
}

// AI 칸 선택 검증: 긍정 평가 이유를 말하는 문장의 숫자에 AI가 '부정 평가 이유' 표 칸을 고르면, 값이 같아도(7%) 받아들이지 않는다.
{
  const yh = "이 대통령 직무 긍정 평가자들은 그 이유로 ‘외교’(29%)를 가장 많이 꼽았다. ‘경제·민생’(10%), ‘전반적으로 잘한다’(7%)가 뒤를 이었다.";
  const start = yh.indexOf("7%");
  const finding = { id: "number-9", item: "기사 수치", status: "추가 확인 필요", comparisonReason: "unresolved_cell", detail: "회색",
    article: { start, end: start + 2, quote: "7%" }, pdf: null };
  const tables = buildAiTables(pdfs);
  const negative = tables.find(t => t.page === 11 && /부정 평가 이유/.test(t.title));
  const stats = applyAiCellPicks([finding], [{ id: "number-9", table_id: negative.id, row: "전체", column: "모름/응답거절" }], tables, yh);
  assert.equal(finding.aiConfirmed, undefined, finding.detail);
  assert.equal(finding.status, "추가 확인 필요");
  assert.equal(stats.confirmed, 0);
  // 같은 문맥에서 긍정 이유 표 칸을 고르면 받아들인다.
  const positive = tables.find(t => t.page === 11 && /긍정 평가 이유/.test(t.title));
  const ok = { ...finding, id: "number-8", detail: "회색" };
  applyAiCellPicks([ok], [{ id: "number-8", table_id: positive.id, row: "전체", column: "전반적으로잘한다" }], tables, yh);
  assert.equal(ok.aiConfirmed, true, ok.detail);
}

// 2026-11-29 아이뉴스24: "7주째 40% 초반대를 횡보"의 40%를 '초반대' 속 '반대'로 읽어 탄핵 '반대 42%'와 비교한 거짓 빨강,
// "지난 10월 3주 39%"(지난 조사 값)와 "39%~41% 수준"(범위)이 AI 확인 대상으로 남아 엉뚱한 '월별 통합' 쪽 4개를 AI가 58초 동안 읽었다.
{
  const text = readFileSync(join(FIX, "inews24_article.txt"), "utf8").replace(/\r\n/g, "\n");
  const findings = review(text);
  assert.equal(findings.filter(f => f.status === RED).length, 0, findings.filter(f => f.status === RED).map(f => f.detail).join("\n"));
  const at = (quote, from) => findings.find(f => f.article?.quote === quote && f.article.start >= text.indexOf(from));
  assert.equal(at("40%", "40% 초반대").comparisonReason, "approximate_expression");
  assert.equal(at("39%", "10월 3주").comparisonReason, "other_period");
  assert.equal(at("39%", "39%~41%").comparisonReason, "approximate_expression");
  assert.equal(at("41%", "41% 수준").comparisonReason, "approximate_expression");
  assert.equal(at("41%", "오른 41%").status, "충족·일치", "이번 조사 값은 그대로 초록");
  // 남은 회색 숫자(지지층 79% 등)로 고르는 쪽: 월별 통합 쪽(20·21·24·48쪽)도, 집단 이름만 맞는 '주가지수 전망'(17쪽)도 보내지 않는다.
  assert.deepEqual(pagesNeedingAi(statistics, findings, 4, text), []);
  // 기사에 나온 문항이 쪽 머리(질문·제목)에 있으면 보낸다: 코스피 전망 37%.
  const kospi = "향후 1년간 코스피 전망을 놓고 ‘현재보다 오를 것’이라는 응답이 37%, ‘내릴 것’ 32%, ‘변화 없을 것’ 16%, 의견유보 16%로 나타났다.";
  const kospiPages = pagesNeedingAi(statistics, review(kospi), 4, kospi);
  assert.ok(kospiPages.every(n => !/\d{1,2}\s*월\s*\([^()]*주\s*\)\s*통합/.test(statistics.pages.find(p => p.number === n).text)), String(kospiPages));
}

// 2026-11-29 중앙이코노미뉴스: "의견 유보는 9%였다"가 10쪽 이번 주 표와 20~25쪽 월별 통합 표('1월(2~5주) 통합')의
// '의견유보' 칸 사이에서 표를 정하지 못해 회색이었다. 월별 통합 표는 문장에 '통합' 같은 말이 있을 때만 후보로 쓴다.
{
  const text = "한국갤럽이 지난 24∼26일 전국 만 18세 이상 유권자 1000명을 대상으로 조사한 결과, 이 대통령의 직무수행을 긍정적으로 평가한 응답자는 41%, 부정적으로 평가한 응답자는 50%였다. 의견 유보는 9%였다. '잘하고 있다'는 평가는 더불어민주당 지지층(79%)과 진보층(66%)에서 많았다.";
  const findings = review(text);
  for (const [quote, column, row] of [["9%", "의견유보", "전체"], ["79%", "잘하고있다", "더불어민주당"], ["66%", "잘하고있다", "진보"]]) {
    const f = findings.find(x => x.article?.quote === quote);
    assert.equal(f.status, "충족·일치", `${quote}: ${f.detail}`);
    assert.match(f.detail, new RegExp(`대통령 직무 수행 평가 / ${row} / ${column}, 10쪽`), f.detail);
  }
  // 기사가 통합 값을 말하면 월별 통합 표와 비교할 수 있다(빨강은 없어야 한다).
  const monthly = review("수치상 앞자리가 소폭 바뀌고 있으나, 11월 1~4주 통합 기준 긍정 40%·부정 50%로 사실상 7주째 박스권에 갇힌 흐름이다.");
  assert.equal(monthly.filter(f => f.status === RED).length, 0);
}

// 'N월 N주'만 적힌 다른 시점: 조사 기간의 어느 날짜와도 달이 다를 때만 다른 시점이다(월 경계 조사 보호).
{
  const nov = { dates: [{ year: 2026, month: 11, day: 24 }, { year: 2026, month: 11, day: 26 }] };
  assert.equal(otherPeriodBefore("대통령 지지율은 지난 10월 3주 ", nov), "10월 3주");
  assert.equal(otherPeriodBefore("11월 4주차 조사에서 ", nov), null);
  const boundary = { dates: [{ year: 2026, month: 11, day: 30 }, { year: 2026, month: 12, day: 2 }] };
  assert.equal(otherPeriodBefore("12월 1주 ", boundary), null);
  assert.equal(otherPeriodBefore("2025년 11월 4주 ", nov), "2025년 11월 4주");
}

// 2026-11-29 부산일보: "1%P 오른 50%"·"민주당은 1%P, 국민의힘은 2%P"·"±3.1%P"처럼 대문자 P로 쓴 증감·표본오차를
// 일반 % 숫자로 읽어 회색 6개가 생기고, AI가 그 숫자를 찾으려고 상관없는 17쪽(주가지수)을 31초 동안 읽었다.
{
  const text = readFileSync(join(FIX, "busan_article.txt"), "utf8").replace(/\r\n/g, "\n");
  const findings = review(text);
  assert.equal(findings.filter(f => f.status === RED).length, 0, findings.filter(f => f.status === RED).map(f => f.detail).join("\n"));
  const gray = findings.filter(f => f.id.startsWith("number") && f.status === "추가 확인 필요").map(f => f.article.quote);
  assert.deepEqual(gray, ["40%대", "41%"], "범위 표현 두 개(40%대, 39∼41%)만 회색");
  for (const q of ["1%P", "2%P"]) assert.ok(findings.some(f => f.article?.quote === q && f.status === "비해당"), q);
  const fifty = findings.find(f => f.article?.quote === "50%" && f.article.start > text.indexOf("1%P 오른"));
  assert.equal(fifty.status, "충족·일치", fifty.detail);
  assert.deepEqual(pagesNeedingAi(statistics, findings, 4, text), []);
}

console.log("17380 Gallup 684 / mk article regression passed");
