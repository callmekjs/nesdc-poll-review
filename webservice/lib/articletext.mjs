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
];

/** 브라우저(page.evaluate) 안에서 실행: 본문 요소를 고르고 잡음 요소를 지운 뒤 텍스트를 돌려준다. */
export function readArticleInPage({ selectors, noise }) {
  let root = selectors.map(sel => document.querySelector(sel)).find(Boolean);
  if (!root) {
    const candidates = [...document.querySelectorAll("article"), document.querySelector("main")].filter(Boolean);
    root = candidates.sort((a, b) => (b.innerText?.length || 0) - (a.innerText?.length || 0))[0] || document.body;
  }
  for (const sel of noise) {
    try { root.querySelectorAll(sel).forEach(el => el.remove()); } catch { /* 지원하지 않는 선택자는 건너뜀 */ }
  }
  return root.innerText || "";
}
