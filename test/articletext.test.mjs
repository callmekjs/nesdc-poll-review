// 본문 안으로 옮겨지는 관련기사·저작권·광고를 지우고 본문만 읽는지 실제 브라우저로 확인 (2026-11-21)
// 실제 사례: 천지일보 3449773 — 스크립트가 '관련기사'(지난 조사 제목·수치)를 본문 안으로 옮겨
// "국힘 43.4%, 민주 34.3%" 등 6개가 이번 결과표와 대조되어 거짓 빨간색이 나왔다.
import assert from "node:assert/strict";
import { NOISE_SELECTORS, readArticleInPage } from "../webservice/lib/articletext.mjs";

let launchBrowser;
try { ({ launchBrowser } = await import("../webservice/lib/browser.mjs")); } catch { launchBrowser = null; }
let browser = null;
try { browser = launchBrowser && await launchBrowser(); } catch { browser = null; }
if (!browser) {
  console.log("articletext tests skipped (브라우저 없음)");
} else {
  try {
    const page = await browser.newPage();
    await page.setContent(`<html><body>
      <article class="user-header-item">2026-11-21 17:37</article>
      <article id="article-view-content-div" class="article-veiw-body">
        <p class="position-relative">[천지일보=배주은 기자] 국민의힘 47.4%, 민주당 31.5%였다.</p>
        <div id="btn-en-article">영문 기사 보기 (View English Article)</div>
        <div class="ad-template">광고 99.9%</div>
      </article>
      <article class="relation" id="article-relation"><div class="titles">관련기사</div>
        <ul><li>[천지일보 여론조사] 국힘 43.4%, 민주 34.3%</li></ul></article>
      <article class="article-copy">저작권자 © 천지일보 무단전재 및 재배포 금지</article>
      <script>document.getElementById('article-view-content-div').appendChild(document.getElementById('article-relation'));
        document.getElementById('article-view-content-div').appendChild(document.querySelector('.article-copy'));</script>
    </body></html>`);
    const text = await page.evaluate(readArticleInPage, { selectors: ["#article-view-content-div"], noise: NOISE_SELECTORS });
    assert.match(text, /국민의힘 47\.4%, 민주당 31\.5%/, "본문(position-relative 클래스 포함)은 남아야 함");
    for (const gone of ["관련기사", "43.4%", "영문 기사", "저작권자", "99.9%"]) assert.ok(!text.includes(gone), `${gone} 은(는) 지워져야 함`);

    await page.setContent(`<main>
      <div class="newsBonmun"><div id="contents">조사 결과 54.6%가 승리 가능성이 낮다고 답했다.</div></div>
      <div class="scroll-lazy-box"><p>콘텐츠 로딩 중...</p></div>
      <div class="scroll-lazy-box"><p>이전 조사 41.5%</p></div>
    </main>`);
    const allResearch = await page.evaluate(readArticleInPage, { selectors: [], noise: NOISE_SELECTORS });
    assert.equal(allResearch.trim(), "조사 결과 54.6%가 승리 가능성이 낮다고 답했다.");
    console.log("articletext tests passed");
  } finally { await browser.close(); }
}
