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
    // 알려진 본문 위치도 <article>·<main>도 없는 신문사 화면(2026-11-25 국제신문): 예전에는 페이지 전체를 읽어
    // 메뉴·관련기사 제목(다른 조사 수치)·많이 본 뉴스·하단 안내까지 기사 본문으로 대조했다.
    await page.setContent(`<html><body>
      <div id="wrap">
        <div class="gnb"><ul>${["정치", "경제", "사회", "국제", "스포츠", "연예", "오피니언", "부산", "경남", "포토"].map(m => `<li><a href="#">${m}</a></li>`).join("")}</ul></div>
        <div class="cont_left">
          <div class="news_title"><h1>이 대통령 지지율 40%</h1></div>
          <div class="news_article">
            이재명 대통령의 직무 수행 긍정 평가는 40%로 집계됐다는 조사 결과가 나왔다.<br><br>
            <b>정당 지지도</b>는 민주당 36%, 국민의힘 28%였고 지지하는 정당이 없는 무당층은 28%였다.<br><br>
            이번 조사는 전화조사원 인터뷰로 진행됐으며 응답률은 10.1%였다.
          </div>
          <div class="list_box"><h3>이 시각 주요뉴스</h3><ul>
            <li><a href="#">[여론조사] 37.3% 정권 심판… 민주 35.6% 국힘 42.5% 접전 양상 계속</a></li>
            <li><a href="#">부산 시민 절반 이상 신공항 조기 개항 원해… 찬성 54.1% 반대 30.2%</a></li>
          </ul></div>
        </div>
        <div class="cont_right"><h3>많이 본 뉴스</h3><ol>
          <li><a href="#">지역 경제 전망 조사에서 낙관 22.4% 비관 61.0%로 나타나</a></li>
          <li><a href="#">오늘의 날씨 맑음, 낮 최고 기온 18도까지 오를 전망</a></li></ol></div>
        <div class="foot">국제신문 부산광역시 연제구 … 무단 전재 및 재배포 금지 Copyright 국제신문</div>
      </div></body></html>`);
    const kookje = await page.evaluate(readArticleInPage, { selectors: [], noise: NOISE_SELECTORS });
    assert.match(kookje, /무당층은 28%였다/);
    assert.match(kookje, /응답률은 10\.1%였다/);
    for (const gone of ["35.6%", "54.1%", "많이 본 뉴스", "61.0%", "주요뉴스", "스포츠", "Copyright", "연제구"]) assert.ok(!kookje.includes(gone), `${gone} 은(는) 본문이 아님`);
    await page.setContent("<header>메뉴</header><div><div>전국 성인 1000명을 대상으로 무선 전화면접 조사를 진행했다.</div>"
      + "<div>긍정 평가 40%, 부정 평가 50%로 집계됐다.</div><div>표본오차는 ±3.1%p로 나타났다.</div>"
      + "<section id='comments'>이전 조사 지지율 95.0%라는 독자 댓글입니다.</section></div>");
    const separate = await page.evaluate(readArticleInPage, { selectors: [], noise: NOISE_SELECTORS });
    for (const quote of ["1000명", "40%", "50%", "±3.1%p"]) assert.ok(separate.includes(quote), separate);
    assert.ok(!separate.includes("95.0%"), separate);
    console.log("articletext tests passed");
  } finally { await browser.close(); }
}

// 2026-12-02 담당자 의견(리서치뷰 기사): "ADVERTISEMENT\n이런 광고 읽을 필요 없어". 줄 전체가 광고 표시·사진 넘김 버튼(❮ ❯)이면 지운다.
// 문장 안의 같은 영어 낱말은 남긴다.
{
  const { trimArticleTail } = await import("../webservice/lib/articletext.mjs");
  const text = "무당층은 18.3%였다.\n\n❮\n❯\n\n○ 무당층 늘었지만\n\nADVERTISEMENT\n\n무당층이 늘어난 가운데 ADVERTISEMENT 문구가 본문에 있을 수도 있다.\n\n조사는 무선 ARS 방식으로 진행됐다.";
  const out = trimArticleTail(text).text;
  assert.ok(!/^\s*(?:ADVERTISEMENT|❮|❯)\s*$/m.test(out), out);
  assert.ok(out.includes("가운데 ADVERTISEMENT 문구"), out);
  assert.ok(out.includes("무당층은 18.3%였다.") && out.includes("조사는 무선 ARS 방식으로 진행됐다."), out);
}
console.log("articletext 12-02 noise line tests passed");
