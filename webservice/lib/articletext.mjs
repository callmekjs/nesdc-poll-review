// 기사 본문 영역 안에 섞여 들어오는 '본문이 아닌' 요소들 (2026-11-21)
// 천지일보 등 ndsoft CMS는 페이지가 열린 뒤 스크립트로 '관련기사' 목록(#article-relation)을
// 본문(#article-view-content-div) 안으로 옮긴다. 그 목록에는 지난 여론조사 기사 제목과
// 수치(예: "국힘 43.4%, 민주 34.3%")가 그대로 들어 있어, 본문으로 읽으면 이번 조사 결과표와
// 대조되어 거짓 빨간색이 나온다. 본문 텍스트를 읽기 전에 이런 요소를 지운다.
export const NOISE_SELECTORS = [
  "script", "style", "noscript", "iframe",
  // 관련기사 ('relat'만 쓰면 흔한 'position-relative' 같은 본문 클래스까지 지워지므로 단어 전체로)
  "#article-relation", "[id*='relation' i]", "[class*='relation' i]", "[id*='related' i]", "[class*='related' i]",
  ".scroll-lazy-box", // 올리서치 본문 아래의 추천 콘텐츠와 로딩 안내
  "#btn-en-article", ".eng-language-switcher",                    // 영문 기사 보기
  ".article-copy", "[class*='copyright' i]",                      // 저작권자 ©… 무단전재
  ".ad-template", "[class*='ad-view' i]", "[id^='AD' i][id*='manager' i]",
  "aside", "nav", "footer", ".foot", "[id~='comments' i]", "[class~='comments' i]",
  "[class~='comment-area' i]", "[class~='list_box' i]",
];

/**
 * 브라우저(page.evaluate) 안에서 실행: 본문 요소를 고르고 잡음 요소를 지운 뒤 텍스트를 돌려준다.
 * images(크기 기준)를 주면 { text, images }를 돌려준다. 그림 위치(offset)는 공백을 뺀 글자 수로
 * 계산하므로, 그림을 찾아도 본문 글자와 기존 수치 대조 위치는 바뀌지 않는다(2026-11-23).
 */
export function readArticleInPage({ selectors, noise, images }) {
  const removeNoise = area => {
    for (const sel of noise) {
      try { area.querySelectorAll(sel).forEach(el => el.remove()); } catch { /* 지원하지 않는 선택자는 건너뜀 */ }
    }
  };
  let root = selectors.map(sel => document.querySelector(sel)).find(Boolean);
  if (!root) {
    const candidates = [...document.querySelectorAll("article"), document.querySelector("main")].filter(Boolean);
    root = candidates.sort((a, b) => (b.innerText?.length || 0) - (a.innerText?.length || 0))[0];
  }
  // 알려진 위치도 <article>·<main>도 없으면(2026-11-25 국제신문) 페이지 전체 대신, 링크·목록·메뉴가 아닌 긴 글 덩어리가
  // 가장 많이 모인 요소를 본문으로 고른다. 메뉴·관련기사·많이 본 뉴스는 대부분 링크나 목록이라 점수에 들지 않는다.
  if (!root) {
    removeNoise(document.body);
    const score = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent.trim();
      const el = node.parentElement;
      if (text.length < 20 || !el || el.closest("a,li,nav,header,footer,aside,h1,h2,h3,h4,script,style,noscript,form,button")) continue;
      if (!el.getClientRects().length || getComputedStyle(el).visibility !== "visible") continue;
      let block = el.closest("p")?.parentElement || el.closest("div,section,td,body");
      // 본문이 형제 div나 여러 문단 묶음으로 나뉜 경우 공통 컨테이너에 점수를 더한다.
      for (; block && document.body.contains(block); block = block.parentElement) {
        if (block.matches("div,section,td,body")) score.set(block, (score.get(block) || 0) + text.length);
      }
    }
    root = [...score].map(([block, prose]) => {
      const extra = Math.max(0, block.innerText.trim().length - prose);
      return { block, weight: prose - extra };
    }).sort((a, b) => b.weight - a.weight || (a.block.contains(b.block) ? 1 : b.block.contains(a.block) ? -1 : 0))[0]?.block || document.body;
  } else {
    removeNoise(root);
  }
  if (!images) return root.innerText || "";

  const text = (root.innerText || "").trim();
  const outside = "aside,nav,header,footer,[class*='banner' i],[id*='banner' i]";
  const found = [...root.querySelectorAll("img")].filter(img => {
    const area = img.closest(outside);
    return !(area && area !== root && root.contains(area)) && /^https?:/i.test(img.currentSrc || img.src)
      && img.naturalWidth >= images.minWidth && img.naturalHeight >= images.minHeight
      && img.getBoundingClientRect().width >= images.minShown;
  });
  // 그림 자리에 잠깐 표식을 넣어 "앞에 공백 아닌 글자가 몇 개인지"를 세고, 표식은 바로 지운다.
  const markers = found.map((img, i) => {
    const marker = document.createElement("span");
    marker.textContent = String.fromCharCode(0xE000 + i);
    img.before(marker);
    return marker;
  });
  const marked = root.innerText || "";
  markers.forEach(marker => marker.remove());
  const before = new Map();
  let count = 0;
  for (const ch of marked) {
    const code = ch.charCodeAt(0);
    if (code >= 0xE000 && code < 0xE000 + found.length) before.set(code - 0xE000, count);
    else if (!/\s/.test(ch)) count++;
  }
  const offsetOf = wanted => {
    let seen = 0;
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) continue;
      if (seen === wanted) return i;
      seen++;
    }
    return text.length;
  };
  return { text, images: found.flatMap((img, i) => before.has(i) ? [{
    src: img.currentSrc || img.src, offset: offsetOf(before.get(i)), width: img.naturalWidth, height: img.naturalHeight,
    alt: (img.alt || "").trim().slice(0, 200),
    caption: (img.closest("figure")?.querySelector("figcaption")?.innerText || "").trim().slice(0, 300),
  }] : []) };
}
