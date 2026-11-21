// 최초·인용 공표 기사 자동 찾기 (2026-11-21)
//
// 등록현황(_1)의 "공표·보도 매체명", "최초 공표·보도 지정일시", "조사기관명"으로 뉴스 검색(Bing 뉴스 RSS)을
// 하고, 찾은 기사마다 본문을 받아 PDF 값(표본 수·응답률·표본오차·조사일·결과표 수치)과 실제로 맞는지 대조해
// 가장 잘 맞는 기사를 고른다. 제목·날짜만으로 확정하지 않는다(docs/ARTICLE_DISCOVERY.md 4단계와 같은 원칙).
//
// 실측(2026-11-21): 매체 사이트 자체 검색은 일반 요청으로는 검색어가 적용되지 않아(최신 기사만 나옴) 쓰지 않는다.
// 한 조사는 문항별로 여러 기사로 나뉘어 연속 번호(idxno)로 올라오는 경우가 많아, 매체 기사를 찾으면 앞뒤
// 번호도 확인한다(17358: 검색엔 48877·48879·48880이 나오고 실제 정당지지도 기사는 48878).
import { assertPublicUrl } from "./urlguard.mjs";
import { compareNumbers, compareSurveyDate } from "./numbers.mjs";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const CORPORATE = /\(\s*[주사재유]\s*\)|[㈜㈔㈕]|주식회사|사단법인|재단법인|유한회사|(?:^|\s)주\)/g;
const core = name => String(name || "").replace(CORPORATE, " ").replace(/[\s()·,.'"‘’“”]/g, "");
const squeeze = s => String(s || "").replace(/[\s,]/g, "");

// ---------------------------------------------------------------- 등록현황에서 검색 정보 읽기
export function registrationMeta(pdfs) {
  const text = (pdfs.registration?.pages || []).map(p => p.text).join(" ").replace(/\s+/g, " ");
  const between = (a, b, max = 60) => {
    const at = text.indexOf(a);
    if (at < 0) return null;
    const end = text.indexOf(b, at + a.length);
    return text.slice(at + a.length, end > at ? Math.min(end, at + a.length + max) : at + a.length + max).trim();
  };
  const outlet = between("공표·보도 매체명", "최초 공표");
  const agency = between("조사기관명", "공동조사기관명");
  let requester = between("조사의뢰자", "조사기관명");
  if (requester?.includes(":")) requester = requester.slice(requester.lastIndexOf(":") + 1).trim();
  const designated = text.match(/최초\s*공표·보도\s*지정일시\s*(\d{4})-(\d{2})-(\d{2})\s*(\d{1,2})\s*시\s*(\d{1,2})\s*분/);
  const survey = [...text.matchAll(/(\d{4})-(\d{2})-(\d{2})\s*\d{1,2}\s*시/g)].slice(0, 4).map(m => `${m[1]}-${m[2]}-${m[3]}`);
  const number = text.match(/(?:등록\s*)?글번호\s*(\d{4,6})/)?.[1] || null;
  const sample = text.match(/표본의\s*크기[\s\S]{0,200}?전체\s*([\d,]+)/)?.[1]?.replace(/,/g, "") || null;
  const response = text.match(/전체\s*응답률\s*(\d+(?:\.\d+)?)\s*%/)?.[1] || text.match(/응답률[^%\d]{0,30}?(\d+(?:\.\d+)?)\s*%/)?.[1] || null;
  const margin = text.match(/±\s*(\d+(?:\.\d+)?)\s*%/)?.[1] || null;
  // 지정일시는 한국시간 → UTC 밀리초
  const designatedAt = designated ? Date.UTC(+designated[1], +designated[2] - 1, +designated[3], +designated[4] - 9, +designated[5]) : null;
  const surveyStart = survey[0] ? Date.parse(`${survey[0]}T00:00:00+09:00`) : null;
  return { number, outlet, outletCore: core(outlet || requester), agency, agencyCore: core(agency), requesterCore: core(requester),
    designatedAt, surveyStart, sample, response, margin };
}

// ---------------------------------------------------------------- 뉴스 검색(Bing 뉴스 RSS)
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

export function articleTextFromHtml(html) {
  const title = decodeXml(html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] || html.match(/<title>([^<]+)/i)?.[1] || "").trim();
  const published = html.match(/<meta[^>]+(?:property|name)=["'](?:article:published_time|og:regDate|pubdate)["'][^>]+content=["']([^"']+)/i)?.[1] || null;
  const body = html.match(/id=["']article-view-content-div["'][^>]*>([\s\S]*?)<\/article>/i)?.[1]
    || html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] || html;
  const text = decodeXml(body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/h\d>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " "))
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  return { title, text, published: published && Number.isFinite(Date.parse(published)) ? Date.parse(published) : null };
}

// ---------------------------------------------------------------- 기사가 이 조사를 보도했는지 대조
export function scoreArticle(text, pdfs, meta) {
  const compact = squeeze(text);
  const facts = {
    agency: !!meta.agencyCore && compact.includes(meta.agencyCore),
    sample: !!meta.sample && new RegExp(`(?<![\\d,])(?:${meta.sample}|${Number(meta.sample).toLocaleString("en-US")})\\s*명`).test(text),
    response: !!meta.response && new RegExp(`응답률[^\\d%]{0,12}${meta.response.replace(".", "\\.")}\\s*%`).test(text),
    margin: !!meta.margin && new RegExp(`±\\s*${meta.margin.replace(".", "\\.")}\\s*%`).test(text),
    date: false,
  };
  // 조사일: 기사 속 "조사·실시" 근처 날짜 표현이 등록 조사일과 같은지
  for (const m of text.matchAll(/(?:20\d{2}\s*년\s*)?(?:\d{1,2}\s*월\s*)?\d{1,2}\s*일?\s*(?:[~～\-–]\s*(?:\d{1,2}\s*월\s*)?\d{1,2}\s*일)|(?:20\d{2}\s*년\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일/g)) {
    const around = text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 60);
    if (!/조사|실시|진행|대상/.test(around)) continue;
    const check = compareSurveyDate(m[0], pdfs);
    if (check?.ok) { facts.date = true; break; }
  }
  const byline = !!meta.outletCore && new RegExp(`[\\[(【]\\s*${meta.outletCore}\\s*=|${meta.outletCore}\\s*=\\s*[가-힣]{2,4}\\s*기자`).test(text.replace(/\s+/g, ""));
  let greens = 0, reds = 0;
  if (pdfs.statistics?.table_values?.length) {
    for (const f of compareNumbers(text, pdfs)) { if (f.status === "충족·일치") greens++; else if (f.status === "수치 불일치") reds++; }
  }
  const registrationHits = ["sample", "response", "margin", "date"].filter(k => facts[k]).length;
  // 이 조사 기사로 인정: 조사기관명 + (등록 수치 2개 이상 또는 결과표 수치 3개 이상)
  // 결과표 수치만으로 인정할 때는 불일치가 많으면 뺀다(여러 조사를 모은 기사: 17358 검색의 ARS 종합 기사 g6·r7)
  const matches = facts.agency && (registrationHits >= 2 || (greens >= 3 && reds * 2 <= greens));
  return { facts, registrationHits, greens, reds, byline, matches, score: registrationHits * 3 + greens + (facts.agency ? 2 : 0) };
}

// ---------------------------------------------------------------- 전체 흐름
async function pool(items, size, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export async function discoverArticles({ pdfs, kind = "initial", fetchImpl = fetch, check = assertPublicUrl, newsSearch } = {}) {
  const meta = registrationMeta(pdfs);
  if (!meta.agencyCore) return { meta, candidates: [], message: "등록현황에서 조사기관명을 읽지 못해 기사를 찾을 수 없습니다." };
  const search = newsSearch || (async query => {
    const { html } = await fetchPage(`https://www.bing.com/news/search?format=rss&count=30&q=${encodeURIComponent(query)}`, { fetchImpl, check });
    return parseNewsRss(html);
  });
  const outletName = meta.outletCore || meta.requesterCore;
  // 문항별로 기사가 따로 나오므로 문항 주제(결과표 제목·질문지 [주제])로도 검색한다(17368: 정당 지지도 기사는 주제 검색으로만 나옴)
  const topics = [...new Set([...(pdfs.statistics?.table_values || []).map(v => v.table_title),
    ...(pdfs.questionnaire?.pages || []).flatMap(p => [...p.text.matchAll(/\[\s*([^\]\n]{2,30}?)\s*\]/g)].map(m => m[1]))]
    .map(t => String(t || "").trim()).filter(t => t.length >= 2 && !/^(연령|지역|성별|이념성향|직업|학력)$/.test(t.replace(/\s/g, ""))))].slice(0, 8);
  const queries = [...new Set([`${meta.agencyCore} ${outletName}`, `${meta.agencyCore} 여론조사`, `${outletName} ${meta.agencyCore} 의뢰`, `${meta.agencyCore} 조사`,
    ...topics.map(t => `${meta.agencyCore} ${t}`)].filter(q => q.trim()))];
  const found = new Map();
  for (const items of await Promise.all(queries.map(q => search(q).catch(() => [])))) for (const item of items) if (!found.has(item.url)) found.set(item.url, item);
  // 조사 시작 이전 기사, 너무 늦은 기사는 뺀다(최초 3일, 인용 21일)
  const from = meta.surveyStart ?? (meta.designatedAt ? meta.designatedAt - 7 * 864e5 : null);
  const until = meta.designatedAt ? meta.designatedAt + (kind === "initial" ? 3 : 21) * 864e5 : null;
  let items = [...found.values()].filter(it => !it.published || ((from === null || it.published >= from - 864e5) && (until === null || it.published <= until)));
  // 매체 기사(articleView.html?idxno=N)는 앞뒤 번호도 후보에 넣는다(문항별 기사가 연속 번호로 올라옴)
  const extra = [];
  for (const it of items) {
    const m = it.url.match(/^(https?:\/\/[^/]+\/news\/articleView\.html\?idxno=)(\d+)$/);
    if (!m || !(squeeze(it.title + it.description).includes(meta.agencyCore))) continue;
    for (let d = -3; d <= 3; d++) if (d) extra.push({ url: `${m[1]}${+m[2] + d}`, title: "", source: it.source, published: it.published, neighbor: true });
  }
  for (const it of extra) if (!found.has(it.url)) { found.set(it.url, it); items.push(it); }
  items = items.slice(0, 40);
  const checked = await pool(items, 6, async it => {
    try {
      const page = await fetchPage(it.url, { fetchImpl, check });
      const article = articleTextFromHtml(page.html);
      const score = scoreArticle(article.text, pdfs, meta);
      const host = new URL(page.url).hostname.replace(/^www\./, "");
      return { url: page.url, title: article.title || it.title, source: it.source, published: article.published || it.published, host, ...score };
    } catch { return null; }
  });
  const valid = checked.filter(c => c && c.matches);
  // 매체 판단: 기사 서명("[천지일보=기자]")이나 검색 결과의 매체명이 공표 매체와 같은 기사
  const outletHosts = new Set(valid.filter(c => c.byline || (outletName && squeeze(c.source) === outletName)).map(c => c.host));
  for (const c of valid) c.fromOutlet = outletHosts.has(c.host);
  const near = c => meta.designatedAt && c.published ? Math.abs(c.published - meta.designatedAt) : Infinity;
  valid.sort((a, b) => (kind === "initial" ? (b.fromOutlet - a.fromOutlet) : (a.fromOutlet - b.fromOutlet)) || (b.score - a.score) || (near(a) - near(b)));
  const candidates = [...new Map(valid.map(c => [c.url, c])).values()].slice(0, 12);
  const best = candidates.find(c => kind === "initial" ? c.fromOutlet : !c.fromOutlet) || null;
  const message = best ? null : candidates.length
    ? (kind === "initial" ? "공표 매체의 기사를 찾지 못했습니다. 아래는 이 조사를 인용한 다른 매체 기사입니다." : "다른 매체의 인용 기사를 찾지 못했습니다. 아래는 공표 매체 기사입니다.")
    : "이 조사를 보도한 기사를 찾지 못했습니다. 기사 URL을 직접 입력하세요.";
  return { meta: { number: meta.number, outlet: meta.outlet, agency: meta.agency, designatedAt: meta.designatedAt }, candidates, best, message, searched: items.length };
}
