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
  // 버튼 글·동영상 재생기 조작 글(2026-12-03 JTBC: 본문 앞에 "구글 검색 선호 출처로 추가…", "음소거 해제 탭하여…"가 붙었다).
  // 버튼은 readArticleInPage에서 따로 지운다(큰 그림을 감싼 확대 버튼은 그림을 살리려고 남긴다).
  "[class*='player-container' i]", "[id$='video-player' i]",
  // 'Google에서 이 언론사 팔로우·선호 출처 추가' 안내(JTBC GooglePreferredSource, 헤럴드경제 article.google_news)
  "[data-sentry-component*='GooglePreferred' i]", "[class*='google_news' i]", "[class*='googlenews' i]",
];

// 기사 끝 뒤에 붙는 안내 줄(2026-11-27 매일경제 17380). 이 줄부터 'AI 해설'·추천기사·주요뉴스가 이어지고,
// 그 안의 다른 조사기관 이름(NBS 등) 때문에 본문 숫자 전체가 '어느 조사인지 모름'이 되었다.
// 줄 전체(공백 제외)가 이 문구와 같을 때만 본다(문장 속 문구는 자르지 않는다).
export const TAIL_MARKERS = ["매일경제 AI 서비스", "AI 해설", "AI 해설 기사", "에디터 픽 추천기사", "매경에서 선정한 주요뉴스", "많이 본 뉴스", "나만의 AI 비서"];
const TAIL_KEYS = new Set(TAIL_MARKERS.map(m => m.replace(/\s+/g, "")));

/**
 * 기사 글에서 끝 안내 줄부터 뒤를 잘라 낸다. 맨 위 버튼 글('AI 해설')을 본문 끝으로 오인하지 않도록,
 * 그 줄 앞의 글이 공백 빼고 300자 이상이고 % 숫자를 하나 이상 담고 있을 때만 자른다.
 * @param {string} text
 * @returns {{text: string, cutAt: number|null}} cutAt: 원문에서 자른 위치(자르지 않았으면 null)
 */
const isMarkerLine = line => TAIL_KEYS.has(line.replace(/\s+/g, ""));
function nextMarker(source, from) {
  for (let at = from < 0 ? source.length : from + 1; at < source.length;) {
    const end = source.indexOf("\n", at);
    const lineEnd = end < 0 ? source.length : end;
    if (isMarkerLine(source.slice(at, lineEnd))) return at;
    if (end < 0) break;
    at = end + 1;
  }
  return source.length;
}

// 기자 이름·메일 줄(2026-11-29 TV조선 17380): "최원희 기자 / 디지털뉴스부 / hee@chosun.com" 뒤에
// 다른 기사 제목·영상 목록과 그 썸네일 7장이 이어져 AI가 쓸데없는 그림까지 읽었다. 메일 주소만 있는 짧은 줄을
// 기사 끝으로 보고 그 줄까지만 남긴다. 사진 설명 끝의 사진기자 메일("…대통령 귀국 nkhwang@yna.co.kr")에서 본문 중간이
// 잘리지 않도록, 같은 줄에 '기자' 같은 말이 있거나(이상준 기자 (bm2112@…)) 메일만 있는 줄이면 바로 앞 줄이 짧은 기자 줄일 때만 본다.
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const REPORTER = /기자|특파원|에디터|논설위원|선임기자|객원기자/;
const isEmailLine = line => line.trim().length <= 80 && EMAIL.test(line) && !/[.!?]["'”’]?\s*$/.test(line.replace(EMAIL, ""));
function isBylineEmailLine(line, previous = "") {
  if (!isEmailLine(line)) return false;
  const rest = line.replace(EMAIL, "").replace(/[\s()[\]<>=|·,:/-]+/g, "");
  if (REPORTER.test(rest)) return true;
  return rest === "" && previous.trim().length <= 40 && REPORTER.test(previous);
}
const previousLine = (source, at) => {
  const lines = source.slice(0, at).split("\n").map(line => line.trim()).filter(Boolean);
  return lines.at(-1) || "";
};
const DISCLOSURE = /표본\s*오차|응답률|여론조사\s*심의\s*위원회/;

/**
 * 기자 메일 줄에서 기사를 끝낸다. 메일 줄 앞 글이 공백 빼고 300자 이상이고 %가 있어야 하며(맨 위 기자 줄 보호),
 * 잘라 낼 뒤쪽에 법정 기재사항(표본오차·응답률·심의위원회)이 있으면 자르지 않는다(기자 줄 뒤에 조사 개요를 붙이는 기사 보호).
 * 바로 이어지는 다른 기자 메일 줄은 함께 남긴다.
 */
export function trimAfterByline(text) {
  const source = String(text ?? "");
  for (let at = 0; at < source.length;) {
    const end = source.indexOf("\n", at);
    const lineEnd = end < 0 ? source.length : end;
    if (isBylineEmailLine(source.slice(at, lineEnd), previousLine(source, at))) {
      const before = source.slice(0, at);
      if (before.replace(/\s+/g, "").length >= 300 && before.includes("%")) {
        let cut = lineEnd;
        for (let next = cut + 1; next < source.length;) {
          const nextEnd = source.indexOf("\n", next) < 0 ? source.length : source.indexOf("\n", next);
          const line = source.slice(next, nextEnd);
          if (line.trim() && !(isEmailLine(line) && REPORTER.test(line))) break;
          if (line.trim()) cut = nextEnd;
          next = nextEnd + 1;
        }
        const rest = source.slice(cut);
        if (!rest.trim() || DISCLOSURE.test(rest)) return { text: source, cutAt: null };
        return { text: source.slice(0, cut).trimEnd(), cutAt: cut };
      }
    }
    if (end < 0) break;
    at = end + 1;
  }
  return { text: source, cutAt: null };
}

// 기사 제목 위의 메뉴 글(2026-11-29 TV조선: "폰트 크기 조절 / 가 / 보통 / … / 정치 / 전체")을 잘라 낸다.
// 페이지 제목(og:title·document.title, " | 문화일보" 같은 꼬리 뺌)과 같은 줄을 찾아 그 줄부터 남긴다(제목 속 숫자도 대조 대상이라 제목은 남김).
// 제목 줄 앞에 기사 문장(40자 넘는 '…다.' 줄)이나 법정 기재사항이 있거나 앞부분이 1,500자를 넘으면 자르지 않는다.
const squeezeText = value => String(value ?? "").replace(/\s+/g, "");
const titleKeys = titles => [...new Set(titles.flatMap(title => {
  const full = String(title ?? "").trim();
  return [full, ...full.split(/\s[|｜:\-–—]\s|\s?[|｜]\s?/)];
}).map(squeezeText).filter(key => key.length >= 8))];
export function trimArticleHead(text, titles = []) {
  const source = String(text ?? "");
  const keys = titleKeys(titles);
  if (!keys.length) return { text: source, cutAt: null };
  for (let at = 0; at < source.length && at <= 1500;) {
    const end = source.indexOf("\n", at);
    const lineEnd = end < 0 ? source.length : end;
    const line = squeezeText(source.slice(at, lineEnd));
    if (line.length >= 8 && keys.some(key => key.includes(line) || line.includes(key))) {
      const before = source.slice(0, at);
      const prose = before.split("\n").some(row => row.trim().length > 40 && /다[.。]?["'”’]?\s*$/.test(row.trim()));
      if (!at || prose || DISCLOSURE.test(before)) return { text: source, cutAt: null };
      return { text: source.slice(at), cutAt: at };
    }
    if (end < 0) break;
    at = end + 1;
  }
  return { text: source, cutAt: null };
}

// 줄 전체가 광고 표시이거나 사진 넘김 버튼인 줄(2026-12-02 리서치뷰 기사 "ADVERTISEMENT", "❮ ❯"). 문장 속 낱말은 남긴다.
const NOISE_LINE = /^[ \t]*(?:ADVERTISEMENT|Advertisement|advertisement|AD|광고|[❮❯‹›〈〉<>]+)[ \t]*(?:\r?\n|$)/gm;
export function dropNoiseLines(text) {
  return String(text ?? "").replace(NOISE_LINE, "");
}

export function trimArticleTail(text) {
  const marked = trimMarkerTail(dropNoiseLines(text));
  const byline = trimAfterByline(marked.text);
  const trimmed = byline.cutAt == null ? marked : byline;
  const comments = trimComments(trimmed.text);
  const kept = comments.cutAt == null ? trimmed : comments;
  const copyright = trimCopyrightTail(kept.text);
  const done = copyright.cutAt == null ? kept : copyright;
  const related = trimRelatedTail(done.text);
  return related.cutAt == null ? done : related;
}

// 기사 아래 다른 기사 목록의 제목 줄(2026-12-22 뉴시스 17399: "◎공감언론 뉴시스 ijoinon@newsis.com" 뒤 "관련기사 /
// 민주당 35%, 국민의힘 26%…[NBS]"). 줄 전체가 이 제목일 때만, 앞 글이 공백 빼고 300자 이상이고 %가 있으며
// 그 줄부터 끝까지 법정 기재사항이 없을 때 자른다(본문 앞·중간 옆 칸의 관련기사는 뒤에 법정 기재사항이 이어져 남는다).
const RELATED_LINE = /^(?:관련\s*기사|관련\s*뉴스|추천\s*(?:기사|뉴스)|주요\s*(?:기사|뉴스)|인기\s*(?:기사|뉴스)|많이\s*본\s*(?:기사|뉴스)|이\s*시각\s*(?:주요|많이\s*본|인기)\s*(?:기사|뉴스)|함께\s*(?:보면\s*좋은|볼만한|읽으면\s*좋은)\s*(?:기사|뉴스)|최신\s*(?:기사|뉴스))$/;
function trimRelatedTail(text) {
  const source = String(text ?? "");
  for (const m of source.matchAll(/[^\n]+/g)) {
    if (!RELATED_LINE.test(m[0].trim())) continue;
    const before = source.slice(0, m.index);
    if (before.replace(/\s+/g, "").length < 300 || !before.includes("%") || DISCLOSURE.test(source.slice(m.index))) continue;
    // 바로 아래 줄이 기사 문장('…다.')이면 제목 목록이 아니라 본문이다(2026-12-01 뷰스앤뉴스 시험과 같은 기준).
    const next = source.slice(m.index + m[0].length).split("\n").map(line => line.trim()).find(Boolean) || "";
    if (isProse(next)) continue;
    return { text: before.trimEnd(), cutAt: m.index };
  }
  return { text: source, cutAt: null };
}

// 저작권 줄 뒤의 다른 기사 목록(2026-12-18 이코노미스트 17414: "ⓒ이코노미스트 … 무단 전재 및 재배포 금지" 뒤
// '브랜드 미디어 모아보기'의 "최대 24명 대상" 제목을 표본 수로 읽어 거짓 빨강). 짧은 저작권 줄에서 자르되,
// 앞 글이 공백 빼고 300자 이상이고 %가 있으며 뒤에 법정 기재사항이 없을 때만.
const COPYRIGHT_LINE = /무단\s*전재|재배포\s*금지|All\s*rights\s*reserved/i;
function trimCopyrightTail(text) {
  const source = String(text ?? "");
  for (const m of source.matchAll(/[^\n]+/g)) {
    const line = m[0].trim();
    if (line.length > 160 || !COPYRIGHT_LINE.test(line)) continue;
    const before = source.slice(0, m.index), after = source.slice(m.index + m[0].length);
    if (before.replace(/\s+/g, "").length < 300 || !before.includes("%") || DISCLOSURE.test(after)) continue;
    if (!after.trim()) return { text: source, cutAt: null };
    return { text: before.trimEnd(), cutAt: m.index };
  }
  return { text: source, cutAt: null };
}

// 댓글 칸과 그 아래의 'BEST 클릭 기사'·'주요 기사'(2026-12-01 뷰스앤뉴스 17384·17385). 줄 전체가 이 문구일 때만 본다.
// 맨 위의 댓글 버튼은 건너뛰고, 앞 글이 공백 빼고 300자 이상이며 %가 있고 뒤에 법정 기재사항이 없는 줄에서 자른다.
const COMMENT_LINE = /^(?:댓글\s*쓰기|댓글이\s*\d+\s*개\s*있습니다\.?|BEST\s*클릭\s*기사)$/i;
// 댓글 칸 바로 위의 '관련기사' 제목 목록과 버튼 줄("기능 / 수집 의견 인쇄 URL복사 / 외부공유")도 함께 자른다.
const BUTTON_LINE = /^(?:(?:기능|수집|의견|인쇄|URL\s*복사|외부\s*공유)\s*)+$/i;
const isProse = line => line.length >= 30 && /[다요][.!?]["'”’]?$/.test(line);
function trimComments(text) {
  const source = String(text ?? "");
  const lines = [...source.matchAll(/[^\n]+/g)].map(m => ({ at: m.index, text: m[0].trim() })).filter(line => line.text);
  for (let k = 0; k < lines.length; k++) {
    if (!COMMENT_LINE.test(lines[k].text)) continue;
    const before = source.slice(0, lines[k].at);
    if (before.replace(/\s+/g, "").length < 300 || !before.includes("%") || DISCLOSURE.test(source.slice(lines[k].at))) continue;
    let first = k;
    for (let up = k - 1; up >= Math.max(0, k - 10) && !isProse(lines[up].text) && !DISCLOSURE.test(lines[up].text); up--) {
      if (/^관련\s*기사$/.test(lines[up].text)) { first = up; break; }
    }
    while (first > 0 && BUTTON_LINE.test(lines[first - 1].text)) first--;
    return { text: source.slice(0, lines[first].at).trimEnd(), cutAt: lines[first].at };
  }
  return { text: source, cutAt: null };
}

function trimMarkerTail(text) {
  const source = String(text ?? "");
  for (let at = 0; at < source.length;) {
    const end = source.indexOf("\n", at);
    const lineEnd = end < 0 ? source.length : end;
    if (TAIL_KEYS.has(source.slice(at, lineEnd).replace(/\s+/g, ""))) {
      // 첫 안내 줄에서만 판단한다. 첫 줄이 기사 앞(버튼·AI 요약)이면 뒤에서 다시 찾지 않는다.
      const before = source.slice(0, at);
      const enough = before.replace(/\s+/g, "").length >= 300 && before.includes("%");
      // 이 안내 줄부터 다음 안내 줄(없으면 끝)까지에 법정 기재사항이 있으면 본문 중간에 낀 옆 칸 제목이므로
      // 자르지 않는다. 그 뒤의 AI 해설은 표본오차를 다시 설명하기도 하므로 다음 안내 줄 전까지만 본다.
      const disclosure = /표본\s*오차|응답률|여론조사\s*심의\s*위원회/.test(source.slice(at, nextMarker(source, end)));
      return enough && !disclosure ? { text: before.trimEnd(), cutAt: at } : { text: source, cutAt: null };
    }
    if (end < 0) break;
    at = end + 1;
  }
  return { text: source, cutAt: null };
}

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
    // 버튼 글(2026-12-03 JTBC "구글 검색 선호 출처로 추가"). 아이콘 말고 너비 100 이상 그림을 감싼 버튼(사진 확대)은 남긴다.
    area.querySelectorAll("button,[role='button']").forEach(el => {
      if (![...el.querySelectorAll("img")].some(img => Math.max(img.getBoundingClientRect().width, img.naturalWidth || 0) >= 100)) el.remove();
    });
  };
  // 링크·목록·메뉴가 아닌 글(문장) 글자 수. 메뉴·관련기사·많이 본 뉴스는 대부분 링크나 목록이다.
  const LISTY = "a,li,nav,header,footer,aside,script,style,noscript,form,button";
  const proseOf = area => {
    let total = 0;
    const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement, inner = el?.closest(LISTY);
      if (!el || (inner && area.contains(inner))) continue;
      total += node.textContent.replace(/\s+/g, "").length;
    }
    return total;
  };
  // 알려진 본문 표시가 글 없는 곳(<meta itemprop="articleBody"> 등)을 가리키면 건너뛴다(2026-12-03 데일리안: 0자).
  let root = selectors.flatMap(sel => { try { return [...document.querySelectorAll(sel)]; } catch { return []; } })
    .find(el => !/^(META|LINK|SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName) && (el.innerText || "").trim().length >= 20) || null, longest = null;
  if (!root) {
    // <article>이 여럿이면 글자가 가장 많은 것이 아니라 '문장 글'이 가장 많은 것을 고른다(2026-12-03 헤럴드경제: 많이 본 뉴스
    // <article> 2418자가 본문 <article id="articleText"> 729자보다 길었다). 문장 글이 거의 없으면(뉴데일리·에너지경제: <article>이
    // 모두 목록·카드) 아래의 '긴 글 덩어리' 찾기로 넘어간다.
    const candidates = [...document.querySelectorAll("article"), document.querySelector("main")].filter(Boolean)
      .map(el => ({ el, prose: proseOf(el) })).sort((a, b) => b.prose - a.prose);
    root = candidates[0]?.prose >= 150 ? candidates[0].el : null;
    // 고른 것을 감싼 더 큰 <article>·<main>이 문장 글은 거의 같으면(제목·기자 이름·버튼만 더 있음) 큰 쪽을 쓴다. 제목 줄의
    // 숫자도 검토해야 한다(2026-12-03 뉴스1·매일경제: 본문만 고르면 제목·부제가 빠졌다).
    if (root) {
      const pick = candidates[0];
      const outer = candidates.filter(c => c.el !== pick.el && c.el.contains(pick.el) && c.prose <= pick.prose * 1.1 + 40)
        .sort((a, b) => (a.el.contains(b.el) ? -1 : 1))[0];
      if (outer) root = outer.el;
    }
    if (!root) longest = candidates.map(c => c.el).sort((a, b) => (b.innerText?.length || 0) - (a.innerText?.length || 0))[0] || null;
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
    const best = [...score].map(([block, prose]) => {
      const extra = Math.max(0, block.innerText.trim().length - prose);
      return { block, weight: prose - extra, prose };
    }).sort((a, b) => b.weight - a.weight || (a.block.contains(b.block) ? 1 : b.block.contains(a.block) ? -1 : 0))[0];
    // 긴 글 덩어리도 거의 없으면(문단이 목록 안에 있는 사이트) 예전처럼 가장 긴 <article>을 쓴다.
    root = (best && best.prose >= 150 ? best.block : longest) || best?.block || document.body;
  } else {
    removeNoise(root);
  }
  // 본문 상자에는 제목이 빠지는 일이 많다(2026-12-03 뉴스1·매일경제·국제신문: 제목 "…민주 36%·국힘 28%"의 숫자를 검토 못 함).
  // 페이지의 기사 제목(og:title, 끝의 " - 언론사" 뗌)이 화면에 실제로 보이고 본문에는 없으면 첫 줄로 붙인다.
  // 큰 상자를 통째로 읽어 제목을 넣지 않는 것은 다른 기사 목록이 딸려 오기 때문이다(헤럴드경제).
  let headline = "";
  {
    const flat = t => String(t || "").replace(/\s+/g, "");
    const title = (document.querySelector("meta[property='og:title']")?.content || "").trim().replace(/\s+(?:[-|ㅣ:]{1,2})\s+[^-|ㅣ:]{1,25}$/, "").trim();
    if (title.length >= 8 && !flat(root.innerText).includes(flat(title)) && flat(document.body?.innerText).includes(flat(title))) headline = title + "\n\n";
  }
  if (!images) return headline + (root.innerText || "");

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
  return { text: headline + text, images: found.flatMap((img, i) => before.has(i) ? [{
    src: img.currentSrc || img.src, offset: headline.length + offsetOf(before.get(i)), width: img.naturalWidth, height: img.naturalHeight,
    alt: (img.alt || "").trim().slice(0, 200),
    caption: (img.closest("figure")?.querySelector("figcaption")?.innerText || "").trim().slice(0, 300),
  }] : []) };
}

// 본문 대신 다른 글을 읽었는지(2026-12-18 로그 점검): 허프포스트는 본문이 늦게 그려져 옆 칸 '인기기사' 목록을, 헤럴드경제·뉴데일리는
// 다른 기사 목록을, cpbc는 메뉴를 본문으로 읽었다(초록 0, 담당자에겐 '다른 기사'로 보임). 기사 목록·메뉴는 제목들이라 '…다.'로
// 끝나는 문장이 거의 없다. 문장이 3개 미만이고 기사 제목 낱말도 절반 미만이면(제목이 사이트 이름뿐이면 문장만 보고) 본문이 아니라고 본다.
const SENTENCE_END = /[다요]\s*[.!?]["'”’)]?(?=\s|$)/g;
export function bodyLooksWrong(text, title, outlet) {
  const body = String(text || "");
  if ((body.match(SENTENCE_END) || []).length >= 3) return false;
  // 제목 앞뒤의 언론사 이름("cpbc News : …", "… - 헤럴드경제")은 낱말에서 뺀다(옆 칸·메뉴에도 나오므로).
  const site = String(outlet || "").replace(/\s+/g, "").toLowerCase();
  const tokens = [...new Set(String(title || "").match(/[가-힣A-Za-z0-9.%]{2,}/g) || [])]
    .filter(x => !(site && site.includes(x.toLowerCase())) && !/^(?:news|뉴스|기사본문|정치|사회|경제)$/i.test(x)).slice(0, 12);
  if (tokens.join("").length < 6) return true; // 제목이 사이트 이름뿐(허프포스트 '허프포스트코리아')
  const flat = body.replace(/\s+/g, "");
  return tokens.length > 0 && tokens.filter(x => flat.includes(x)).length / tokens.length < 0.5;
}
