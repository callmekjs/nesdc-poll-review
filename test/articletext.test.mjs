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
    // 2026-12-03 담당자 의견 "왼쪽 기사 화면에 글이 안 나온다"
    // 헤럴드경제: 많이 본 뉴스 <article>(링크 목록)이 본문 <article>보다 길다 → 문장 글이 많은 본문을 고른다.
    const links = Array.from({ length: 30 }, (_, k) => `<li><a href="#">많이 본 뉴스 제목 ${k}번 기사는 이렇게 길게 적혀 있습니다</a></li>`).join("");
    await page.setContent(`<article class="popular_news"><ul>${links}</ul></article>
      <article id="articleText"><p>더불어민주당 정당지지도가 4년10개월 만에 최저치로 내려오면서 국민의힘과 격차가 벌어졌다.</p>
      <p>리얼미터 조사에서 민주당은 31.8%, 국민의힘은 42.6%였다. 표본오차는 95% 신뢰수준에서 ±3.1%포인트다.</p>
      <p>이번 조사는 무선 100% 자동응답 방식으로 진행됐다. 자세한 내용은 중앙선거여론조사심의위원회 홈페이지를 참조하면 된다.</p>
      <p>리얼미터는 국민의힘 지지율 상승에 대해 여권 내홍과 주가 하락 등에 따른 반사이익으로 풀이된다고 설명했다.</p></article>`);
    const herald = await page.evaluate(readArticleInPage, { selectors: [], noise: NOISE_SELECTORS });
    assert.match(herald, /31\.8%/); assert.ok(!herald.includes("많이 본 뉴스"), herald);
    // 에너지경제: <article>은 모두 짧은 카드, 본문은 그냥 div → 긴 글 덩어리를 찾는다.
    await page.setContent(`${Array.from({ length: 8 }, (_, k) => `<article class="live-top-news"><a href="#">실시간 뉴스 ${k} 제목입니다</a></article>`).join("")}
      <div class="view-wrap"><h1>민주 31.8%·국힘 42.6%</h1><div class="view-cont"><p>더불어민주당과 국민의힘 지지율이 10%포인트 이상 벌어졌다는 여론조사 결과가 나왔다.</p>
      <p>리얼미터 조사에서 민주당은 31.8%, 국민의힘은 42.6%를 기록했다. 응답률은 2.9%다.</p><p>무선 자동응답 방식으로 조사했으며 자세한 내용은 홈페이지를 참조하면 된다.</p>
      <p>리얼미터는 국민의힘 지지율 상승에 대해 여권 내홍과 주가 하락 등에 따른 반사이익으로 풀이된다고 설명했다.</p></div></div>`);
    const ekn = await page.evaluate(readArticleInPage, { selectors: [], noise: NOISE_SELECTORS });
    assert.match(ekn, /응답률은 2\.9%/); assert.ok(!ekn.includes("실시간 뉴스"), ekn);
    // 뉴데일리: 문단이 목록(li) 안에 있지만 웹 표준 본문 표시(itemprop="articleBody")가 있다.
    await page.setContent(`<article class="best"><ol>${links}</ol></article><div class="article-body"><div itemprop="articleBody"><ul>
      <li class="par"><p>리얼미터 조사 결과 민주당은 31.8%, 국민의힘은 42.6%로 나타났다.</p><p>이어 조국혁신당 8.5%, 개혁신당 2.5%였다.</p></li></ul></div></div>`);
    const newdaily = await page.evaluate(readArticleInPage, { selectors: ['[itemprop="articleBody"]'], noise: NOISE_SELECTORS });
    assert.match(newdaily, /조국혁신당 8\.5%/); assert.ok(!newdaily.includes("많이 본 뉴스"), newdaily);
    // 문단이 목록 안에 있고 표시도 없으면 예전처럼 가장 긴 <article>
    await page.setContent(`<article class="card"><a href="#">짧은 카드</a></article><article class="story"><ul><li>리얼미터 조사 결과 민주당은 31.8%, 국민의힘은 42.6%로 나타났다. 이어 조국혁신당 8.5%, 개혁신당 2.5%였다. 무당층은 9.8%였다.</li></ul></article>`);
    const listed = await page.evaluate(readArticleInPage, { selectors: [], noise: NOISE_SELECTORS });
    assert.match(listed, /무당층은 9\.8%/);
    // JTBC: 버튼 글·Google 선호 출처 안내·동영상 재생기 글은 본문이 아니다. 큰 사진을 감싼 확대 버튼은 사진을 남긴다.
    await page.setContent(`<div id="article-body"><div data-sentry-component="GooglePreferredSource"><button><img width="16" height="16" src="data:,">구글 검색 선호 출처로 추가</button>
      <p>Google 검색에서 JTBC 기사를 우선적으로 보여줍니다.</p></div><div class="jtbcplayer-container" id="jtbc-video-player"><button class="tabmute-btn">음소거 해제</button></div>
      <button class="zoom"><img alt="사진" style="width:300px;height:200px" src="data:,"></button><p>리얼미터 조사 결과 민주당은 31.8%였다.</p></div>`);
    const jtbc = await page.evaluate(readArticleInPage, { selectors: ["#article-body"], noise: NOISE_SELECTORS });
    assert.match(jtbc, /31\.8%/);
    for (const gone of ["구글 검색", "우선적으로", "음소거"]) assert.ok(!jtbc.includes(gone), jtbc);
    assert.equal(await page.locator("button.zoom img").count(), 1, "큰 사진 확대 버튼은 남김");
    // 데일리안: itemprop="articleBody"가 글 없는 <meta>에 붙어 있다 → 건너뛰고 다른 방법으로 본문을 찾는다.
    // 뉴스1: 본문 표시가 본문 글만 감싸 제목이 빠진다 → 기사 제목(og:title, " - 언론사" 뗌)을 첫 줄로 붙인다.
    const body = "<p>리얼미터 조사 결과 민주당은 31.8%, 국민의힘은 42.6%로 나타났다. 표본오차는 95% 신뢰수준에서 ±3.1%포인트다.</p>"
      + "<p>이번 조사는 무선 100% 자동응답 방식으로 진행됐다. 자세한 내용은 중앙선거여론조사심의위원회 홈페이지를 참조하면 된다.</p>"
      + "<p>리얼미터는 국민의힘 지지율 상승에 대해 여권 내홍과 주가 하락 등에 따른 반사이익으로 풀이된다고 설명했다.</p>";
    await page.setContent(`<head><meta property="og:title" content="민주 31.8%·국힘 42.6% - 데일리안"></head><body><meta itemprop="articleBody" content="요약">
      <div class="view"><div class="article">${body}</div></div></body>`);
    const dailian = await page.evaluate(readArticleInPage, { selectors: ['[itemprop="articleBody"]'], noise: NOISE_SELECTORS });
    assert.match(dailian, /응답|자동응답/); assert.ok(dailian.length > 100, dailian);
    await page.setContent(`<head><meta property="og:title" content="李대통령 지지율 36.3%…민주 31.8% 최저 [리얼미터] - 뉴스1"></head><body>
      <main><h1>李대통령 지지율 36.3%…민주 31.8% 최저 [리얼미터]</h1><div itemprop="articleBody">${body}</div><section>이 시각 주요기사 다른 조사 55.5%</section></main></body>`);
    const news1 = await page.evaluate(readArticleInPage, { selectors: ['[itemprop="articleBody"]'], noise: NOISE_SELECTORS, images: { minWidth: 1, minHeight: 1, minShown: 1 } });
    assert.ok(news1.text.startsWith("李대통령 지지율 36.3%…민주 31.8% 최저 [리얼미터]\n\n리얼미터 조사"), news1.text);
    assert.ok(!news1.text.includes("뉴스1") && !news1.text.includes("55.5%"), news1.text);
    // 모든 사이트: 본문 상자 밖에 제목이 화면에 보이면 첫 줄로 붙인다(국제신문 "…민주 36%·국힘 28%"). 화면에 없는 제목 정보는 쓰지 않는다.
    await page.setContent(`<head><meta property="og:title" content="이 대통령 지지율 40%…민주 36%·국힘 28% - 국제신문"></head><body>
      <div class="news_title"><h1>이 대통령 지지율 40%…민주 36%·국힘 28%</h1></div><div id="article-body">${body}</div></body>`);
    const kookjeTitle = await page.evaluate(readArticleInPage, { selectors: ["#article-body"], noise: NOISE_SELECTORS });
    assert.ok(kookjeTitle.startsWith("이 대통령 지지율 40%…민주 36%·국힘 28%\n\n리얼미터"), kookjeTitle);
    await page.setContent(`<head><meta property="og:title" content="오늘의 주요 뉴스 모음 - 어느신문"></head><body><div id="article-body">${body}</div></body>`);
    const noTitle = await page.evaluate(readArticleInPage, { selectors: ["#article-body"], noise: NOISE_SELECTORS });
    assert.ok(noTitle.startsWith("리얼미터"), noTitle);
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
