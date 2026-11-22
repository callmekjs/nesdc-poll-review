// 최초·인용 공표 기사 자동 찾기 (2026-11-21, 2026-11-22 보강)
//
// 등록현황(_1)의 "공표·보도 매체명", "최초 공표·보도 지정일시", "조사기관명"으로 뉴스 검색을 하고, 찾은 기사마다
// 본문을 받아 PDF 값(표본 수·응답률·표본오차·조사일·결과표 수치)과 실제로 맞는지 대조해 가장 잘 맞는 기사를
// 고른다. 제목·날짜만으로 확정하지 않는다(docs/ARTICLE_DISCOVERY.md 4단계와 같은 원칙).
//
// 기사를 모으는 길은 세 가지다.
//  1) 네이버 뉴스 검색(기간 지정) + Bing 뉴스 RSS. 네이버는 국내 군소 매체까지 넓게 잡지만 한 검색어에 10건만
//     주고 다음 쪽은 일반 요청으로 열리지 않아(2026-11-22 실측) 검색어를 문항 주제별로 여러 개 쓴다.
//  2) 공표 매체 사이트 직접 확인: 매체명에 주소가 붙어 있거나("올리서치 (www.allResearch.kr)") 검색 결과에서 매체
//     주소를 알면 첫 화면과 '여론조사' 코너의 기사 목록에서 이 조사 기사를 고른다. 검색에 안 나오는 매체(17361
//     올리서치)가 있어서다. 매체 사이트 자체 검색은 일반 요청으로는 검색어가 적용되지 않아 쓰지 않는다.
//  3) 한 조사는 문항별로 여러 기사로 나뉘어 연속 번호로 올라오는 경우가 많아, 공표 매체 기사를 찾으면 앞뒤
//     번호도 확인한다(17358: 검색엔 48877·48879·48880이 나오고 실제 정당지지도 기사는 48878).
import { assertPublicUrl } from "./urlguard.mjs";
import { compareNumbers, compareSurveyDate } from "./numbers.mjs";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const CORPORATE = /\(\s*[주사재유]\s*\)|[㈜㈔㈕]|주식회사|사단법인|재단법인|유한회사|(?:^|\s)주\)/g;
const DOMAIN = /(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:\/[^\s)]*)?/i;
const core = name => String(name || "").replace(CORPORATE, " ").replace(/[\s()·,.'"‘’“”]/g, "");
const squeeze = s => String(s || "").replace(/[\s,]/g, "");
const bareHost = host => String(host || "").toLowerCase().replace(/^(?:www|m|mobile)\./, "");
const hostOf = url => { try { return bareHost(new URL(url).hostname); } catch { return ""; } };
const sameSite = (url, host) => { const h = hostOf(url); return !!host && (h === host || h.endsWith(`.${host}`) || host.endsWith(`.${h}`)); };
const DAY = 864e5;

// ---------------------------------------------------------------- 등록현황에서 검색 정보 읽기
export function registrationMeta(pdfs) {
  const text = (pdfs.registration?.pages || []).map(p => p.text).join(" ").replace(/\s+/g, " ");
  const between = (a, b, max = 80) => {
    const at = text.indexOf(a);
    if (at < 0) return null;
    const end = text.indexOf(b, at + a.length);
    return text.slice(at + a.length, end > at ? Math.min(end, at + a.length + max) : at + a.length + max).trim();
  };
  // "올리서치 (www.allResearch.kr)"처럼 매체명 뒤에 주소가 붙는 경우가 있다 — 이름과 주소를 나눈다(2026-11-22, 17361).
  const outletRaw = between("공표·보도 매체명", "최초 공표") || "";
  const outletDomain = bareHost(outletRaw.match(DOMAIN)?.[1]) || null;
  const outletName = outletRaw.replace(new RegExp(`\\(?\\s*${DOMAIN.source}\\s*\\)?`, "gi"), " ").replace(/\s+/g, " ").trim();
  // 여러 매체가 함께 공표하면 "가상일보, 나라방송"처럼 나열된다.
  const outletCores = outletName.split(/[,，、/]|\s및\s/).map(core).filter(name => name.length >= 2);
  const agency = between("조사기관명", "공동조사기관명");
  let requester = between("조사의뢰자", "조사기관명");
  if (requester?.includes(":")) requester = requester.slice(requester.lastIndexOf(":") + 1).trim();
  const designated = text.match(/최초\s*공표·보도\s*지정일시\s*(\d{4})-(\d{2})-(\d{2})\s*(\d{1,2})\s*시\s*(\d{1,2})\s*분/);
  const survey = [...text.matchAll(/(\d{4})-(\d{2})-(\d{2})\s*\d{1,2}\s*시/g)].slice(0, 4).map(m => `${m[1]}-${m[2]}-${m[3]}`);
  const number = text.match(/(?:등록\s*)?글번호\s*(\d{4,6})/)?.[1] || null;
  const sample = text.match(/표본의\s*크기[\s\S]{0,200}?전체\s*([\d,]+)/)?.[1]?.replace(/,/g, "") || null;
  const response = text.match(/전체\s*응답률\s*(\d+(?:\.\d+)?)\s*%/)?.[1] || text.match(/응답률\s*\(\s*I\s*\/\s*\(\s*I\s*\+\s*R\s*\)\s*\)\s*(\d+(?:\.\d+)?)\s*%/)?.[1]
    || text.match(/응답률[^%\d]{0,30}?(\d+(?:\.\d+)?)\s*%/)?.[1] || null;
  const margin = text.match(/±\s*(\d+(?:\.\d+)?)\s*%/)?.[1] || null;
  // 지정일시는 한국시간 → UTC 밀리초
  const designatedAt = designated ? Date.UTC(+designated[1], +designated[2] - 1, +designated[3], +designated[4] - 9, +designated[5]) : null;
  const surveyStart = survey[0] ? Date.parse(`${survey[0]}T00:00:00+09:00`) : null;
  const requesterCore = core(requester);
  return { number, outlet: outletName || null, outletDomain, outletCores: outletCores.length ? outletCores : [requesterCore].filter(Boolean),
    outletCore: outletCores[0] || requesterCore, agency, agencyCore: core(agency), requesterCore, designatedAt, surveyStart, sample, response, margin };
}

// ---------------------------------------------------------------- 뉴스 검색(Bing 뉴스 RSS · 네이버 뉴스)
const decodeXml = s => String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&(\w+);/g, (all, name) => ENTITIES[name] ?? all);
// 기사 HTML에 흔한 이름 엔티티 — "&plusmn;3.1%p"를 못 읽으면 표본오차 대조가 빠진다(2026-11-21 천지일보에서 확인)
const ENTITIES = { nbsp: " ", plusmn: "±", middot: "·", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", copy: "©", ndash: "–", mdash: "—", sim: "~", times: "×", bull: "•" };
export function parseNewsRss(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
    const tag = name => decodeXml(m[1].match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] || "");
    let url = tag("link");
    const real = url.match(/[?&]url=([^&]+)/);
    if (real) url = decodeURIComponent(real[1]);
    const published = Date.parse(tag("pubDate"));
    return { url, title: tag("title"), description: tag("description"), source: tag("News:Source"), published: Number.isFinite(published) ? published : null };
  }).filter(item => /^https?:\/\//.test(item.url));
}

// 네이버 뉴스 검색 결과: 기사마다 언론사 이름(.prof 링크)과 원문 주소(data-url)가 차례로 나온다.
// 화면 구조가 바뀌어 data-url이 없으면 외부 기사 링크(제목이 있는 것)를 그대로 쓴다.
const PORTAL = /(?:^|\.)(?:naver\.com|naver\.net|pstatic\.net|daum\.net|kakao\.com|google\.com|youtube\.com|bing\.com|msn\.com|apple\.com|facebook\.com|twitter\.com|x\.com|instagram\.com)$/;
export function parseNaverNews(html) {
  const found = new Map();
  let press = "";
  for (const m of String(html).matchAll(/data-heatmap-target="\.prof"[^>]*>\s*<span[^>]*>([^<]+)<|data-url="(https?:\/\/[^"]+)"/g)) {
    if (m[1]) { press = decodeXml(m[1]).trim(); continue; }
    const url = decodeXml(m[2]);
    if (!PORTAL.test(hostOf(url)) && !found.has(url)) found.set(url, { url, title: "", source: press, published: null });
  }
  if (!found.size) {
    for (const m of String(html).matchAll(/<a\b[^>]*href="(https?:\/\/[^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const url = decodeXml(m[1]), title = decodeXml(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
      let path = "/"; try { path = new URL(url).pathname; } catch { continue; }
      if (title.length >= 10 && path.length > 1 && !PORTAL.test(hostOf(url)) && !found.has(url)) found.set(url, { url, title, source: "", published: null });
    }
  }
  return [...found.values()];
}

// ---------------------------------------------------------------- 기사 본문 받기(내부망 차단 + 한글 인코딩)
export async function fetchPage(url, { fetchImpl = fetch, check = assertPublicUrl, maxRedirects = 5, timeout = 12000 } = {}) {
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await check(current);
    const response = await fetchImpl(current, { redirect: "manual", headers: { "user-agent": UA, "accept-language": "ko-KR,ko;q=0.9" }, signal: AbortSignal.timeout(timeout) });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) { current = new URL(location, current).href; continue; }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    let charset = (response.headers.get("content-type") || "").match(/charset=([\w-]+)/i)?.[1];
    if (!charset) charset = bytes.subarray(0, 2048).toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
    let html;
    try { html = new TextDecoder(charset && /euc-?kr|ks_c_5601|cp949/i.test(charset) ? "euc-kr" : "utf-8").decode(bytes); }
    catch { html = bytes.toString("utf8"); }
    return { url: current, html };
  }
  throw new Error("리다이렉트가 너무 많습니다.");
}

const metaContent = (html, names) => {
  for (const name of names) {
    const re = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${name}["'][^>]*content=["']([^"']+)|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["']${name}["']`, "i");
    const m = html.match(re);
    if (m) return decodeXml(m[1] || m[2]).trim();
  }
  return "";
};
export function articleTextFromHtml(html) {
  const title = metaContent(html, ["og:title"]) || decodeXml(html.match(/<title>([^<]+)/i)?.[1] || "").trim();
  const siteName = [metaContent(html, ["og:site_name", "twitter:site", "author"]), decodeXml(html.match(/<title>([^<]+)/i)?.[1] || "")].join(" ");
  const publishedRaw = metaContent(html, ["article:published_time", "og:regDate", "og:article:published_time", "pubdate", "datePublished", "dable:published_time"])
    || html.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1] || null;
  const body = html.match(/id=["']article-view-content-div["'][^>]*>([\s\S]*?)<\/article>/i)?.[1]
    || html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] || html;
  const text = decodeXml(body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/h\d>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " "))
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  const published = publishedRaw ? Date.parse(/^\d{14}$/.test(publishedRaw)
    ? publishedRaw.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, "$1-$2-$3T$4:$5:$6+09:00") : publishedRaw) : NaN;
  return { title, siteName, text, published: Number.isFinite(published) ? published : null };
}

// ---------------------------------------------------------------- 기사가 이 조사를 보도했는지 대조
const sameNumber = (a, b) => Number.isFinite(+a) && Number.isFinite(+b) && Math.abs(+a - +b) < 0.05; // "4%"와 "4.0%"는 같은 값
// 조사일 표현: "11월 14~15일", "14일~15일", "지난 14일부터 15일까지", "11월 15일"
const SURVEY_DATE = /(?:20\d{2}\s*년\s*)?(?:\d{1,2}\s*월\s*)?\d{1,2}\s*(?:일?\s*[~～\-–]|일\s*부터)\s*(?:\d{1,2}\s*월\s*)?\d{1,2}\s*일|(?:20\d{2}\s*년\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일/g;
export function scoreArticle(text, pdfs, meta) {
  const compact = squeeze(text);
  const facts = {
    agency: !!meta.agencyCore && compact.includes(meta.agencyCore),
    sample: !!meta.sample && new RegExp(`(?<![\\d,])(?:${meta.sample}|${Number(meta.sample).toLocaleString("en-US")})\\s*명`).test(text),
    response: !!meta.response && [...text.matchAll(/응답률[^\d%]{0,12}(\d+(?:\.\d+)?)\s*%/g)].some(m => sameNumber(m[1], meta.response)),
    margin: !!meta.margin && [...text.matchAll(/±\s*(\d+(?:\.\d+)?)\s*%/g)].some(m => sameNumber(m[1], meta.margin)),
    date: false,
  };
  // 조사일: 기사 속 "조사·실시" 근처 날짜 표현이 등록 조사일과 같은지
  for (const m of text.matchAll(SURVEY_DATE)) {
    const around = text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 60);
    if (!/조사|실시|진행|대상/.test(around)) continue;
    const check = compareSurveyDate(m[0], pdfs);
    if (check?.ok) { facts.date = true; break; }
  }
  const outlets = (meta.outletCores || [meta.outletCore]).filter(Boolean);
  const flat = text.replace(/\s+/g, "");
  const byline = outlets.some(name => new RegExp(`[\\[(【]\\s*${name}\\s*=|${name}\\s*=\\s*[가-힣]{2,4}\\s*기자`).test(flat));
  let greens = 0, reds = 0;
  if (pdfs.statistics?.table_values?.length) {
    for (const f of compareNumbers(text, pdfs)) { if (f.status === "충족·일치") greens++; else if (f.status === "수치 불일치") reds++; }
  }
  const registrationHits = ["sample", "response", "margin", "date"].filter(k => facts[k]).length;
  // 이 조사 기사로 인정: 조사기관명 + (등록 수치 2개 이상 / 결과표 수치 3개 이상 / 조사일이 같고 결과표 수치가 맞음)
  // 결과표 수치로 인정할 때는 불일치가 많으면 뺀다(여러 조사를 모은 기사: 17358 검색의 ARS 종합 기사 g6·r7).
  // 인용 기사는 표본 수·응답률을 빼고 핵심 수치 한두 개만 쓰는 경우가 많아 셋째 조건을 둔다(2026-11-22).
  const matches = facts.agency && (registrationHits >= 2 || (greens >= 3 && reds * 2 <= greens) || (facts.date && greens >= 1 && reds === 0));
  return { facts, registrationHits, greens, reds, byline, matches, score: registrationHits * 3 + greens + (facts.agency ? 2 : 0) };
}

// ---------------------------------------------------------------- 매체 사이트의 기사 목록
// 첫 화면(과 '여론조사' 코너)에서 같은 사이트 기사 링크를 모으고, 링크 글자에 조사기관명·결과표 수치·문항 주제가
// 있는 것을 먼저 고른다.
function linksIn(html, base) {
  const out = new Map();
  for (const m of String(html).matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url; try { url = new URL(decodeXml(m[1]), base).href; } catch { continue; }
    if (!/^https?:/.test(url)) continue;
    const text = decodeXml(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (!out.has(url) || text.length > out.get(url).length) out.set(url, text);
  }
  return out;
}
function homeHints(pdfs, meta, topics) {
  const totals = new Set();
  for (const v of pdfs.statistics?.table_values || []) {
    if (v.unit !== "%" || !/^(?:전체|합계|계|total)$/i.test(squeeze(v.row_label))) continue;
    totals.add(`${Number(v.value).toFixed(1)}%`);
    if (Number.isInteger(v.value)) totals.add(`${v.value}%`);
  }
  const words = [...new Set(topics.flatMap(t => t.split(/\s+/)).map(squeeze).filter(w => w.length >= 3))];
  return text => {
    const flat = squeeze(text);
    let hit = 0;
    if (meta.agencyCore && flat.includes(meta.agencyCore)) hit += 3;
    hit += Math.min(3, (flat.match(/\d+(?:\.\d+)?%/g) || []).filter(n => totals.has(n)).length);
    hit += Math.min(2, words.filter(w => flat.includes(w)).length);
    return hit;
  };
}
async function crawlOutlet(homes, hint, { fetchImpl, check }) {
  const picked = new Map();
  const visit = async (url, depth) => {
    let page;
    try { page = await fetchPage(url, { fetchImpl, check, timeout: 10000 }); } catch { return; }
    const host = hostOf(page.url);
    const sections = [];
    for (const [link, text] of linksIn(page.html, page.url)) {
      if (!sameSite(link, host) || link === page.url) continue;
      const h = hint(text);
      if (text.length >= 12 && h >= 2 && (!picked.has(link) || picked.get(link).hint < h)) picked.set(link, { url: link, title: text, source: "", published: null, hint: h, crawled: true });
      if (depth === 0 && /^(?:여론조사|리서치|선거여론|여론|폴|poll)/i.test(text) && text.length <= 12) sections.push(link);
    }
    if (depth === 0) for (const link of sections.slice(0, 2)) await visit(link, 1);
  };
  for (const home of homes.slice(0, 2)) await visit(home, 0);
  return [...picked.values()].sort((a, b) => b.hint - a.hint).slice(0, 24);
}

// 같은 매체의 앞뒤 번호 기사 주소(idxno=48878, n=158935, /article/12095693 …)
const ID_KEYS = ["idxno", "no", "n", "q", "aid", "idx", "num", "seq", "newsid", "news_id", "articleid", "article_id", "id", "key"];
export function neighborUrls(url, span = 3) {
  let u; try { u = new URL(url); } catch { return []; }
  const make = set => { const out = []; for (let d = -span; d <= span; d++) if (d) { const next = set(d); if (next) out.push(next); } return out; };
  for (const [key, value] of u.searchParams) {
    if (!ID_KEYS.includes(key.toLowerCase()) || !/^\d{3,}$/.test(value)) continue;
    return make(d => { const v = new URL(u.href); v.searchParams.set(key, String(+value + d)); return v.href; });
  }
  const m = u.pathname.match(/^(.*\/)(\d{4,})(\/?[^/\d]*)$/);
  if (m && !/^\/?$/.test(m[1]) && +m[2] < Number.MAX_SAFE_INTEGER) {
    return make(d => { const v = new URL(u.href); v.pathname = `${m[1]}${+m[2] + d}${m[3].startsWith("/") ? "" : m[3]}`; v.search = ""; return v.href; });
  }
  return [];
}

// ---------------------------------------------------------------- 전체 흐름
async function pool(items, size, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
const metaSiteName = s => String(s || "").split(/\s[|:\-–]\s|\s{2,}/)[0].trim().slice(0, 30);
const kstDay = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, ".");

// 결과표 제목·질문지 [주제]에서 검색용 문항 주제를 만든다("장동혁 체제의 차기 총선 전망" → "장동혁 체제 차기 총선")
function topicsOf(pdfs) {
  const raw = [...(pdfs.statistics?.table_values || []).map(v => v.table_title),
    ...(pdfs.questionnaire?.pages || []).flatMap(p => [...p.text.matchAll(/\[\s*([^\]\n]{2,30}?)\s*\]/g)].map(m => m[1]))];
  const out = [];
  for (const t of raw) {
    const words = String(t || "").replace(/[()\[\]「」『』"'“”‘’·,]/g, " ").split(/\s+/).map(w => w.replace(/(?:의|에\s*대한)$/, "")).filter(w => w.length >= 2);
    const topic = words.slice(0, 4).join(" ");
    if (topic.length >= 2 && !/^(연령|지역|성별|이념성향|직업|학력|권역|응답자\s*특성)$/.test(topic) && !out.includes(topic)) out.push(topic);
  }
  return out;
}

export async function discoverArticles({ pdfs, kind = "initial", fetchImpl = fetch, check = assertPublicUrl, newsSearch, budgetMs = 60000 } = {}) {
  const started = Date.now();
  const meta = registrationMeta(pdfs);
  if (!meta.agencyCore) return { meta, candidates: [], message: "등록현황에서 조사기관명을 읽지 못해 기사를 찾을 수 없습니다." };
  const from = meta.surveyStart ?? (meta.designatedAt ? meta.designatedAt - 7 * DAY : null);
  // 최초 공표는 지정일시 3일 뒤까지, 인용은 30일 뒤까지 본다(둘 다 함께 찾아 목록에 표시).
  const until = meta.designatedAt ? meta.designatedAt + (kind === "initial" ? 3 : 30) * DAY : null;
  const naverRange = from && until ? `&pd=3&ds=${kstDay(from - DAY)}&de=${kstDay(Math.min(until, Date.now() + DAY))}` : "";
  const search = newsSearch ? (query => newsSearch(query)) : async (query, engine) => {
    if (engine === "naver") {
      const { html } = await fetchPage(`https://search.naver.com/search.naver?where=news&sort=0${naverRange}&query=${encodeURIComponent(query)}`, { fetchImpl, check });
      return parseNaverNews(html).map(item => ({ ...item, engine }));
    }
    const { html } = await fetchPage(`https://www.bing.com/news/search?format=rss&count=30&q=${encodeURIComponent(query)}`, { fetchImpl, check });
    return parseNewsRss(html).map(item => ({ ...item, engine }));
  };
  const A = meta.agencyCore, outletName = meta.outletCore || meta.requesterCore;
  const topics = topicsOf(pdfs).slice(0, 8);
  const bingQueries = [`${A} ${outletName}`, `${A} 여론조사`, `${outletName} ${A} 의뢰`, `${A} 조사`, ...topics.map(t => `${A} ${t}`)];
  const naverQueries = [`"${A}"`, `${A} ${outletName}`, `${outletName} 여론조사`, ...(meta.requesterCore && meta.requesterCore !== outletName ? [`${meta.requesterCore} ${A}`] : []),
    ...topics.slice(0, 6).map(t => `${A} ${t}`), ...topics.slice(0, 3).map(t => `${outletName} ${t}`)];
  const jobs = [...new Set(bingQueries.filter(q => q.trim()))].map(q => [q, "bing"]);
  if (!newsSearch) jobs.push(...[...new Set(naverQueries.filter(q => q.trim()))].map(q => [q, "naver"]));
  const found = new Map(); // url → 검색 결과(몇 개 검색어에서 나왔는지 hits)
  const add = item => {
    const key = item.url.replace(/[?&](?:ref|sc|utm_[a-z]+)=[^&]*/g, "").replace(/\?$/, "");
    const prev = found.get(key);
    if (prev) { prev.hits++; prev.source ||= item.source; prev.title ||= item.title; prev.published ??= item.published; }
    else found.set(key, { ...item, url: key, hits: 1 });
  };
  for (const items of await pool(jobs, 4, ([q, engine]) => search(q, engine).catch(() => []))) for (const item of items || []) add(item);

  // 공표 매체 주소: 등록현황에 적힌 주소 + 검색 결과에서 언론사 이름이 공표 매체와 같은 기사의 주소
  const isOutletName = name => !!name && meta.outletCores.some(o => squeeze(name).replace(/[()·.]/g, "") === o);
  const homes = new Map(meta.outletDomain ? [[meta.outletDomain, `http://www.${meta.outletDomain}/`]] : []);
  for (const it of found.values()) if (isOutletName(it.source) && !homes.has(hostOf(it.url))) homes.set(hostOf(it.url), new URL(it.url).origin + "/");
  const outletHosts = new Set(homes.keys());
  if (homes.size) for (const item of await crawlOutlet([...homes.values()], homeHints(pdfs, meta, topics), { fetchImpl, check })) add(item);

  const inWindow = t => !t || ((from === null || t >= from - DAY) && (until === null || t <= until));
  const priority = it => (outletHosts.has(hostOf(it.url)) ? 100 : 0) + (it.crawled ? it.hint * 5 : 0) + it.hits * 3
    + (squeeze(`${it.title} ${it.description || ""}`).includes(A) ? 5 : 0);
  let queue = [...found.values()].filter(it => inWindow(it.published)).sort((a, b) => priority(b) - priority(a)).slice(0, 60);
  const results = new Map();
  // 한 사이트에 요청이 몰리면 막힌다(2026-11-22 천지일보 HTTP 403 실측). 사이트마다 동시 2건, 공표 매체 20건·그 외 4건까지.
  const gates = new Map();
  const gate = async host => {
    const g = gates.get(host) || gates.set(host, { active: 0, used: 0, waiting: [] }).get(host);
    if (g.used >= (outletHosts.has(host) ? 20 : 4)) return null;
    g.used++;
    if (g.active >= 2) await new Promise(resolve => g.waiting.push(resolve));
    g.active++;
    return () => { g.active--; g.waiting.shift()?.(); };
  };
  const examine = async it => {
    if (Date.now() - started > budgetMs) return null;
    const release = await gate(hostOf(it.url));
    if (!release) return null;
    try {
      const page = await fetchPage(it.url, { fetchImpl, check });
      const article = articleTextFromHtml(page.html);
      if (article.published && !inWindow(article.published)) return null;
      const score = scoreArticle(article.text, pdfs, meta);
      const host = hostOf(page.url);
      const fromOutlet = score.byline || outletHosts.has(host) || (meta.outletDomain && sameSite(page.url, meta.outletDomain))
        || isOutletName(it.source) || meta.outletCores.some(o => o.length >= 3 && squeeze(article.siteName).includes(o));
      const siteName = metaSiteName(article.siteName);
      return { url: page.url, title: article.title || it.title, source: it.source || (fromOutlet ? meta.outlet : siteName) || host,
        published: article.published || it.published, host, ...score, fromOutlet };
    } catch (error) {
      // 공표 매체 기사로 보이는데 본문을 못 열었으면(접속 차단 등) '본문 확인 실패' 후보로 남긴다.
      const host = hostOf(it.url);
      if (!it.neighbor && (outletHosts.has(host) || isOutletName(it.source)) && (it.crawled || squeeze(`${it.title} ${it.description || ""}`).includes(A))) {
        return { url: it.url, title: it.title, source: it.source || meta.outlet || host, published: it.published, host, fromOutlet: true,
          unverified: true, error: error.message, matches: false, greens: 0, reds: 0, registrationHits: 0, score: 0, facts: {} };
      }
      return null;
    } finally { release(); }
  };
  // 공표 매체 기사가 맞으면 앞뒤 번호를 두 번까지 넓혀 확인한다(올리서치처럼 문항별 기사가 8건씩 연속으로 올라옴).
  for (let round = 0; round < 3 && queue.length; round++) {
    for (const c of await pool(queue, 8, examine)) if (c && !results.has(c.url)) results.set(c.url, c);
    const tried = new Set([...found.keys(), ...results.keys()]);
    const next = [];
    for (const c of results.values()) {
      if (!c.matches || !c.fromOutlet || c.expanded) continue;
      c.expanded = true;
      for (const url of neighborUrls(c.url)) if (!tried.has(url)) { tried.add(url); found.set(url, { url, title: "", source: c.source, published: c.published, neighbor: true }); next.push(found.get(url)); }
    }
    queue = next.slice(0, 30);
  }

  const valid = [...results.values()].filter(c => c.matches || c.unverified);
  for (const c of valid) { delete c.expanded; if (!c.fromOutlet && outletHosts.has(c.host)) c.fromOutlet = true; }
  const near = c => meta.designatedAt && c.published ? Math.abs(c.published - meta.designatedAt) : Infinity;
  valid.sort((a, b) => (kind === "initial" ? (b.fromOutlet - a.fromOutlet) : (a.fromOutlet - b.fromOutlet)) || (!!a.unverified - !!b.unverified)
    || (b.score - a.score) || (near(a) - near(b)));
  const candidates = valid.slice(0, 30);
  const best = candidates.find(c => (kind === "initial" ? c.fromOutlet : !c.fromOutlet) && !c.unverified)
    || (kind === "initial" ? candidates.find(c => c.unverified) : null) || null;
  const message = best ? null : candidates.length
    ? (kind === "initial" ? "공표 매체의 기사를 찾지 못했습니다. 아래는 이 조사를 인용한 다른 매체 기사입니다." : "다른 매체의 인용 기사를 찾지 못했습니다. 아래는 공표 매체 기사입니다.")
    : "이 조사를 보도한 기사를 찾지 못했습니다. 기사 URL을 직접 입력하세요.";
  return { meta: { number: meta.number, outlet: meta.outlet, outletDomain: meta.outletDomain, agency: meta.agency, designatedAt: meta.designatedAt },
    candidates, best, message, searched: results.size,
    counts: { initial: candidates.filter(c => c.fromOutlet).length, citation: candidates.filter(c => !c.fromOutlet).length, unverified: candidates.filter(c => c.unverified).length } };
}
