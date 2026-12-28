// 기사 그림 표시·그림 속 숫자 대조 시험(2026-11-23).
// 원칙: 표의 칸과 값이 같을 때만 초록, 달라도 빨강 금지, 다른 조사의 그림은 대조하지 않는다.
import assert from "node:assert/strict";
import { NOISE_SELECTORS, readArticleInPage } from "../webservice/lib/articletext.mjs";
import { IMAGE_LIMITS, collectArticleImages, imageType, loadImagesInPage, watchImageResponses } from "../webservice/lib/articleimages.mjs";
import { applyImageReadings, imagePollScope } from "../webservice/lib/aiimages.mjs";

// 1) 파일 내용으로 그림 종류 판별(SVG·HTML은 받지 않음)
assert.equal(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
assert.equal(imageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
assert.equal(imageType(Buffer.from("<svg onload=alert(1)>")), null);
assert.equal(imageType(Buffer.from("<html></html>")), null);

let nextY = 10; // 칸마다 위치가 달라야 '같은 칸' 검사가 실제 PDF처럼 동작한다
const cell = (row, column, value, table_id = "4:0", title = "국정운영 평가") => ({
  value, unit: "%", raw: value.toFixed(1), table_title: title, row_label: row, column_label: column, page: 4,
  rect: [10, nextY, 20, (nextY += 12) - 2], table_index: 0, table_id, source: "detected_table",
});
const pdfs = {
  registration: { pages: [{ number: 1, text: "조사의뢰자 에브리뉴스 조사기관명 에브리리서치 공동조사기관명 없음" }] },
  statistics: { table_values: [cell("전체", "긍정", 35), cell("전체", "부정", 61.9), cell("서울", "긍정", 33.3)] },
};
const value = (raw, row, column, label = column) => ({ raw, label, table_id: 0, row, column });
const run = (answer, image = { index: 0, caption: "에브리리서치 국정운영평가 결과" }, text = "에브리리서치 조사 결과다.") => {
  const images = [image];
  const result = applyImageReadings(images, [{ index: 0, state: "ok", ...answer }], pdfs, text);
  return { ...result, image: images[0] };
};

// 2) 값이 같으면 초록, 다르면 회색, 빨강은 없음
{
  const { findings, stats } = run({ poll: "own", source_text: "에브리리서치", values: [
    value("35.0%", "전체", "긍정"), value("60.0%", "전체", "부정"), value("10.0%", "부산", "긍정"), value("1,004명", "전체", "긍정"),
  ] });
  assert.equal(findings.length, 3, "% 숫자만 항목이 됨");
  assert.equal(findings[0].status, "충족·일치");
  assert.equal(findings[0].aiConfirmed, true);
  assert.equal(findings[0].pdf.page, 4);
  assert.equal(findings[1].status, "추가 확인 필요");
  assert.match(findings[1].detail, /61\.9/);
  assert.equal(findings[2].status, "추가 확인 필요");
  assert.ok(findings.every(f => f.status !== "수치 불일치"), "그림 숫자는 빨강 금지");
  assert.deepEqual([stats.confirmed, stats.mismatched, stats.unusable], [1, 1, 1]);
}
{
  const { findings } = run({ poll: "own", source_text: "에브리리서치", values: [value("35.04%", "전체", "긍정")] });
  assert.equal(findings[0].status, "추가 확인 필요");
  assert.equal(findings[0].difference, 0.04);
}

// 3) 두 숫자가 같은 칸을 가리키면 초록 금지
{
  const { findings } = run({ poll: "own", source_text: "", values: [value("35.0%", "전체", "긍정"), value("35.0%", "전체", "긍정", "다른 항목")] });
  assert.ok(findings.every(f => f.status === "추가 확인 필요"));
}

// 4) 다른 조사의 그림은 값이 우연히 같아도 대조하지 않음
{
  const { findings, image } = run({ poll: "unclear", source_text: "", values: [value("35.0%", "전체", "긍정")] },
    { index: 0, caption: "한국갤럽 국정운영평가 결과. 자료=한국갤럽" });
  assert.equal(findings.length, 0);
  assert.equal(image.pollScope, "other");
  assert.match(image.note, /다른 조사/);
}
assert.equal(imagePollScope({ caption: "자료=에브리리서치" }, { poll: "own" }, "본문", pdfs), "own");
assert.equal(imagePollScope({ caption: "" }, { poll: "other" }, "본문", pdfs), "other");
assert.equal(imagePollScope({ caption: "" }, { poll: "unclear" }, "에브리리서치 조사 결과다.", pdfs), "own", "단일 조사 기사");
assert.equal(imagePollScope({ caption: "" }, { poll: "own" }, "에브리리서치 조사다. 한국갤럽 조사도 있었다.", pdfs), "unclear", "여러 조사 기사에서 이름 근거 없음");

// 5) 여러 조사 기사에서 어느 조사인지 불분명하면 초록 금지
{
  const { findings, image } = run({ poll: "unclear", source_text: "", values: [value("35.0%", "전체", "긍정")] },
    { index: 0, caption: "" }, "에브리리서치 조사다. 한국갤럽 조사도 있었다.");
  assert.equal(image.pollScope, "unclear");
  assert.ok(findings.every(f => f.status === "추가 확인 필요" && !f.aiConfirmed));
}

// 5-1) 표의 첫 줄 이름이 '합계'여도 AI가 고른 '전체'를 같은 줄로 본다
{
  const saved = pdfs.statistics.table_values;
  pdfs.statistics.table_values = [cell("합계", "김민석", 15.7, "2:0", "적합도")];
  const { findings } = run({ poll: "own", source_text: "", values: [value("15.7%", "전체", "김민석")] });
  pdfs.statistics.table_values = saved;
  assert.equal(findings[0].status, "충족·일치");
  assert.equal(findings[0].pdf.row, "합계");
}

// 5-2) 여러 기관 비교 그림: 이번 조사 줄만 대조, 쉼표 소수점도 읽고, 천 단위 숫자는 비율로 보지 않음
{
  const { findings, image } = run({ poll: "unclear", source_text: "에브리리서치, 한국갤럽", values: [
    { ...value("35,0", "에브리리서치", "긍정"), poll_name: "에브리리서치" },
    { ...value("61,9", "전체", "부정"), poll_name: "에브리리서치" },
    { ...value("35,0", "전체", "긍정"), table_id: -1, poll_name: "한국갤럽" },
    { ...value("1,000", "전체", "긍정"), poll_name: "에브리리서치" },
  ] }, { index: 0, caption: "" }, "에브리리서치 조사다. 한국갤럽 조사도 있었다.");
  assert.equal(image.pollScope, "own");
  assert.equal(findings.length, 2, "다른 기관 줄과 천 단위 숫자는 항목이 되지 않음");
  assert.ok(findings.every(f => f.status === "충족·일치"));
  assert.equal(findings[0].pdf.row, "전체");
}

// 6) 실제 브라우저: 본문 글자는 그대로, 큰 그림만 제 위치로, 광고·아이콘은 제외
let launchBrowser;
try { ({ launchBrowser } = await import("../webservice/lib/browser.mjs")); } catch { launchBrowser = null; }
let browser = null;
try { browser = launchBrowser && await launchBrowser(); } catch { browser = null; }
if (!browser) console.log("articleimages browser tests skipped (브라우저 없음)");
else {
  try {
    const page = await browser.newPage();
    await page.goto("about:blank");
    const png = async (w, h) => Buffer.from((await page.evaluate(([w, h]) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").fillRect(0, 0, w, h);
      return c.toDataURL("image/png");
    }, [w, h])).split(",")[1], "base64");
    const big = await png(640, 320), bigTwo = await png(650, 320), icon = await png(40, 40);
    const html = `<html><body><article id="articleBody">
      <p>첫 문단 35.0%입니다.</p>
      <figure><img id="chart" src="https://img.test/chart.png" style="width:600px"><figcaption>자료=에브리리서치</figcaption></figure>
      <p>둘째 문단입니다.</p>
      <img src="https://img.test/icon.png">
      <aside><img src="https://img.test/side.png" style="width:600px"></aside>
      <img data-src="https://img.test/lazy.png" style="width:600px">
      <p>셋째 문단입니다.</p>
    </article></body></html>`;
    await page.route("https://img.test/**", route => {
      const name = new URL(route.request().url()).pathname;
      return route.fulfill({ contentType: "image/png", body: name === "/icon.png" ? icon : name === "/lazy.png" ? bigTwo : big });
    });
    await page.route("https://news.test/**", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
    const responses = watchImageResponses(page);
    await page.goto("https://news.test/a", { waitUntil: "domcontentloaded" });
    const plain = (await page.evaluate(readArticleInPage, { selectors: ["#articleBody"], noise: NOISE_SELECTORS })).trim();
    await page.evaluate(loadImagesInPage, 2500);
    const read = await page.evaluate(readArticleInPage, { selectors: ["#articleBody"], noise: NOISE_SELECTORS, images: IMAGE_LIMITS });
    assert.equal(read.text, plain, "그림을 찾아도 본문 글자는 한 글자도 바뀌면 안 됨");
    assert.equal(read.images.length, 2, "큰 그림 2개만(아이콘·옆 영역 제외)");
    assert.equal(read.text.slice(read.images[0].offset).startsWith("자료=에브리리서치"), true, "그림은 설명 바로 앞");
    assert.equal(read.images[0].caption, "자료=에브리리서치");
    assert.equal(read.text.slice(read.images[1].offset).startsWith("셋째 문단"), true, "지연 로딩 그림도 제 위치");
    const files = await collectArticleImages(read.images, responses, async () => true);
    assert.equal(files.length, 2);
    assert.equal(files[0].type, "image/png");
    assert.ok(files[0].raw.length > 100);
    const blocked = await collectArticleImages(read.images, responses, async () => { throw new Error("내부망"); });
    assert.equal(blocked.length, 0, "내부 주소로 끝난 그림은 저장하지 않음");
    assert.equal(files.missed, 0, "다 받은 기사는 못 가져온 그림 0");
    assert.equal(blocked.missed, 2, "2026-12-28: 받지 못한 그림 수를 센다(화면 알림)");
  } finally { await browser.close(); }
}
console.log("articleimages tests passed");

// 2026-12-02 이데일리(리서치뷰 17388): 그림의 월별 추이 숫자("8월 정부·여당 심판론 49.9")는 AI가 줄 이름을 "8월"로 적는다.
// 결과표 월별 줄('2026년 8월(8/29~31)')로 바꿔 대조한다. 이번 조사 달은 이번 조사 줄. 값이 같을 때만 초록, 달라도 회색.
{
  const trendCell = (row, column, value) => ({ value, unit: "%", raw: value.toFixed(1), table_title: "2028총선 프레임 공감도", row_label: row, column_label: column,
    page: 11, rect: [10, nextY, 20, (nextY += 12) - 2], table_index: 0, table_id: "11:0", source: "detected_table" });
  const trendPdfs = {
    registration: { pages: [{ number: 1, text: "조사의뢰자 리서치뷰 조사기관명 리서치뷰 공동조사기관명 없음 조사일시 2026-11-28 11 시 00 분 ~ 21 시 00 분 2026-11-30 11 시 00 분 ~ 21 시 00 분" }] },
    statistics: { table_values: [trendCell("2026년 8월(8/29~31)", "정부·여당심판론", 49.9), trendCell("2026년 10월(11/07~08)", "정부·여당심판론", 57.7),
      trendCell("2026년 11월(11/28~30)", "정부·여당심판론", 56.4)] },
  };
  const images = [{ index: 0, caption: "리서치뷰 총선 프레임 공감도 추이" }];
  const answer = { index: 0, state: "ok", poll_name: "리서치뷰", values: [
    { raw: "49.9", label: "8월 심판론", table_id: 0, row: "8월", column: "정부·여당심판론" },
    { raw: "57.7", label: "11월 초 심판론", table_id: 0, row: "11월 초", column: "정부·여당심판론" },
    { raw: "56.4", label: "11월 말 심판론", table_id: 0, row: "11월 말", column: "정부·여당심판론" },
    { raw: "52.8", label: "9월 심판론", table_id: 0, row: "9월", column: "정부·여당심판론" },
  ] };
  const result = applyImageReadings(images, [answer], trendPdfs, "리서치뷰 조사 결과다.");
  assert.deepEqual(result.findings.map(f => f.status), ["충족·일치", "충족·일치", "충족·일치", "추가 확인 필요"], result.findings.map(f => f.detail).join("\n"));
}
console.log("article image 12-02 trend tests passed");

// 2026-12-02 톱스타뉴스(리서치뷰 17388): 그림의 무당층 '없음 18.3'은 결과표 '없음/모름' 칸(18.3) 값인데 AI가 '없음'(17.2) 칸을 골라 회색이었다.
// 본문 숫자와 같은 무당층 규칙: '없음'·'없음/모름'(합친 칸)·'없음'+'모름'(두 칸 합) 중 값이 같은 쪽이 있으면 초록, 없으면 회색(빨강 금지).
{
  const partyCell = (row, column, value, table_id) => ({ value, unit: "%", raw: value.toFixed(1), table_title: "정당지지도", row_label: row, column_label: column,
    page: 8, rect: [10, nextY, 20, (nextY += 12) - 2], table_index: 0, table_id, source: "detected_table" });
  const partyPdfs = (cells) => ({ registration: { pages: [{ number: 1, text: "조사의뢰자 리서치뷰 조사기관명 리서치뷰 공동조사기관명 없음" }] }, statistics: { table_values: cells } });
  const judge = (cells, raw, column, label = "무당층") => applyImageReadings([{ index: 0, caption: "리서치뷰 정당지지도" }],
    [{ index: 0, state: "ok", poll_name: "리서치뷰", values: [{ raw, label, table_id: 0, row: "전체", column }] }], partyPdfs(cells), "리서치뷰 조사 결과다.").findings[0];
  const view = [partyCell("전체", "더불어민주당", 30.6, "8:0"), partyCell("전체", "국민의힘", 34.9, "8:0"), partyCell("전체", "없음", 17.2, "8:0"),
    partyCell("전체", "모름", 1.1, "8:0"), partyCell("전체", "없음/모름", 18.3, "8:0")];
  let f = judge(view, "18.3", "없음");
  assert.equal(f.status, "충족·일치", f.detail);
  assert.match(f.detail, /없음\/모름/);
  f = judge(view, "19.3", "없음");
  assert.equal(f.status, "추가 확인 필요", f.detail);
  const flower = [partyCell("전체", "더불어민주당", 50.1, "9:0"), partyCell("전체", "국민의힘", 30.2, "9:0"), partyCell("전체", "지지정당없음", 3.7, "9:0"), partyCell("전체", "잘모름", 0.6, "9:0")];
  f = judge(flower, "4.3", "지지정당없음");
  assert.equal(f.status, "충족·일치", f.detail);
  // 무당층이 아닌 칸은 그대로(값이 다르면 회색)
  f = judge(view, "31.6", "더불어민주당", "민주당");
  assert.equal(f.status, "추가 확인 필요", f.detail);
}
console.log("article image 12-02 partyless tests passed");

// 2026-12-02 톱스타 다시 검토: AI가 '정당지지도 추이'(10쪽, 줄 이름이 깨져 '전체' 줄 없음)를 고르면 그림의 '전체 국민의힘 34.9'를 대조하지 못했다.
// 고른 표에 '전체' 줄이 없으면, 제목이 겹치는(정당지지도 ⊂ 정당지지도 추이) 표 하나의 '전체' 줄 같은 칸으로 대조한다. 값이 같을 때만 초록.
{
  const c = (title, row, column, value, table_id, page) => ({ value, unit: "%", raw: value.toFixed(1), table_title: title, row_label: row, column_label: column,
    page, rect: [10, nextY, 20, (nextY += 12) - 2], table_index: 0, table_id, source: "detected_table" });
  const pdfs2 = { registration: { pages: [{ number: 1, text: "조사의뢰자 리서치뷰 조사기관명 리서치뷰 공동조사기관명 없음" }] }, statistics: { table_values: [
    c("정당지지도", "전 체", "국민의힘", 34.9, "8:0", 8), c("정당지지도", "남성", "국민의힘", 36.0, "8:0", 8),
    c("정당지지도 추이", "1,000", "국민의힘", 34.9, "10:0", 10),
    c("절대 찍고 싶지 않은 정당", "2026년 11월(11/28~30)", "국민의힘", 34.0, "12:0", 12)] } };
  const run2 = (raw, table_id) => applyImageReadings([{ index: 0, caption: "리서치뷰 정당지지도" }],
    [{ index: 0, state: "ok", poll_name: "리서치뷰", values: [{ raw, label: "국민의힘", table_id, row: "전 체", column: "국민의힘" }] }], pdfs2, "리서치뷰 조사 결과다.").findings[0];
  let f = run2("34.9", 1);
  assert.equal(f.status, "충족·일치", f.detail);
  assert.equal(f.pdf.page, 8);
  f = run2("35.9", 1);
  assert.equal(f.status, "추가 확인 필요", f.detail);
}
console.log("article image 12-02 fallback table tests passed");
