// 검토 화면(index.html)을 실제 브라우저로 열어 확인한다(2026-12-01 담당자 의견).
// 서버 대신 이 시험이 화면 파일·검토 자료·PDF를 돌려준다(바깥 접속 없음).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url));
let browser = null;
try { browser = await (await import("../webservice/lib/browser.mjs")).launchBrowser(); } catch { browser = null; }
if (!browser) {
  console.log("pdfview tests skipped (브라우저 없음)");
} else {
  try {
    const pdf = read("test/fixtures/17322/17322_3.pdf");
    const run = spawnSync(process.env.PYTHON || "python", [new URL("../webservice/extract_pdf.py", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")],
      { input: JSON.stringify({ base64: pdf.toString("base64") }), maxBuffer: 200e6, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    const statistics = JSON.parse(run.stdout);
    const sheet = { id: "s1", title: "정답 기사", created_at: "2026-12-01T00:00:00Z", parts: [{ origin: "text", label: "기사 글", text: "국민의힘 41.5%였다.\n".repeat(80) }] };
    const base = { kind: "citation", created_at: "2026-12-01T00:00:00Z", registration_number: "1", findings: [], ai: { suggestions: [] }, notes: [], article: { text: "기사 글", title: "기사" } };
    const reviews = {
      a: { ...base, id: "a", pdfs: { registration: statistics, statistics } },
      b: { ...base, id: "b", pdfs: { registration: statistics }, answerSheets: [sheet] },
    };
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await page.route("**/*", route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") return route.fulfill({ contentType: "text/html", body: read("webservice/public/index.html") });
      if (path.startsWith("/pdfjs/")) return route.fulfill({ contentType: "text/javascript", body: read(`viewer/vendor${path}`) });
      if (/^\/(?:surveygroups\.mjs|accuracy\.js|review\.js|sheetlog\.js|automode\.js)$/.test(path)) return route.fulfill({ contentType: "text/javascript", body: read(`webservice/public${path}`) });
      if (/\/files\//.test(path)) return route.fulfill({ contentType: "application/pdf", body: pdf });
      if (path === "/api/reviews") return route.fulfill({ json: [] });
      return route.fulfill({ status: 404, json: {} });
    });
    await page.goto("http://nesdc.test/");
    const show = async id => { await page.evaluate(review => showReview(review), reviews[id]); await page.waitForFunction(() => /\d+ \/ \d+/.test(document.getElementById("pageLabel").textContent) && document.getElementById("pdfCanvas").width > 0); };

    // 정답지를 고르면 PDF는 사라지고 정답지가 칸의 맨 위부터 보인다(맨 위로 올리면 PDF 1쪽이 나오던 문제).
    await show("b");
    await page.selectOption("#pdfRole", "answer");
    await page.waitForSelector("#answerView:not([hidden])");
    assert.equal(await page.isVisible("#pdfPage"), false, "정답지를 볼 때 PDF 쪽은 숨겨야 한다");
    const top = await page.evaluate(() => { const box = document.getElementById("pdfScroll"); box.scrollTop = 0; return document.getElementById("answerView").getBoundingClientRect().top - box.getBoundingClientRect().top; });
    assert.ok(top < 40, `정답지가 맨 위에서 시작해야 한다(${top})`);
    await page.selectOption("#pdfRole", "registration");
    await page.waitForSelector("#pdfPage", { state: "visible" });
    // PDF 안에서 찾기
    const hits = query => page.evaluate(([pages, q]) => findInPages(pages, q).map(hit => hit.page), [
      [{ number: 1, words: ["(423)", "1,423명", "42.3", "423.5", "42", "더불어", "민주당"].map((text, k) => ({ text, rect: [k * 40, 10, k * 40 + 30, 20] })) },
        { number: 2, words: [{ text: "423%", rect: [0, 0, 9, 9] }, { text: "423%", rect: [0.1, 0, 9.1, 9] }, { text: "1423", rect: [20, 0, 29, 9] }] }], query]);
    assert.deepEqual(await hits("423명"), [1, 2], "423만 찾고 1,423·423.5는 빼며, 겹쳐 찍힌 같은 글자는 한 번만 센다");
    assert.deepEqual(await hits("1423"), [1, 2], "쉼표는 무시한다");
    assert.deepEqual(await hits("42"), [1], "42를 찾을 때 42.3·423은 뺀다");
    assert.deepEqual(await hits("더불어 민주당"), [1], "띄어쓰기와 낱말 나눔은 무시한다");
    assert.deepEqual(await hits(".*("), [], "기호를 넣어도 오류가 나지 않는다");

    await show("a");
    await page.selectOption("#pdfRole", "statistics");
    const wanted = statistics.table_values.find(cell => cell.unit === "%" && cell.page > 1 && cell.raw.includes("."));
    await page.hover("#pdfScroll");
    await page.keyboard.press("Control+f");
    assert.equal(await page.evaluate(() => document.activeElement.id), "pdfFindText", "PDF 칸에서 Ctrl+F를 누르면 찾기 칸으로 간다");
    await page.keyboard.type(wanted.raw);
    await page.keyboard.press("Enter");
    await page.waitForSelector("#pdfMarks .findhit.now");
    const countIs = pattern => page.waitForFunction(source => new RegExp(source).test(document.getElementById("pdfFindCount").textContent), pattern);
    await countIs("^1 / \\d+ · \\d+쪽");
    await page.waitForFunction(() => {
      const hit = document.querySelector("#pdfMarks .findhit.now")?.getBoundingClientRect(), box = document.getElementById("pdfScroll").getBoundingClientRect();
      return hit && hit.top >= box.top && hit.bottom <= box.bottom;
    });
    if (process.env.PDFVIEW_SHOT) await page.screenshot({ path: process.env.PDFVIEW_SHOT });
    await page.click("#pdfFindNext");
    await countIs("^2 /");
    await page.click("#pdfFindPrev");
    await countIs("^1 /");
    await page.click("#pdfUp");
    await page.waitForSelector("#pdfMarks .findhit.now");
    await page.fill("#pdfFindText", "없는낱말입니다");
    assert.equal(await page.locator(".findhit").count(), 0, "찾을 말을 바꾸면 이전 표시를 지운다");
    await page.keyboard.press("Enter");
    await countIs("^찾는 내용이 없습니다");
    // 기사 쪽에서는 브라우저의 원래 찾기를 쓴다.
    await page.evaluate(() => document.activeElement.blur());
    await page.hover("#articleScroll");
    await page.keyboard.press("Control+f");
    assert.notEqual(await page.evaluate(() => document.activeElement.id), "pdfFindText");
    await show("b");
    await page.selectOption("#pdfRole", "answer");
    await page.waitForSelector("#answerView:not([hidden])");
    assert.equal(await page.isVisible("#pdfFind"), false, "정답지에서는 PDF 찾기를 숨긴다");
    assert.deepEqual(errors, []);
    console.log("pdfview tests passed");
  } finally { await browser.close(); }
}
