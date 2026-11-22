// 최초·인용 공표 기사 자동 찾기 테스트 — 네트워크 없이 가짜 검색 결과·기사 페이지로 검증 (2026-11-21)
import assert from "node:assert/strict";
import { registrationMeta, parseNewsRss, parseNaverNews, neighborUrls, articleTextFromHtml, scoreArticle, discoverArticles, parsePublished, seekByTime, articleId } from "../webservice/lib/discover.mjs";

let r = 0;
const cell = (title, row, column, value) => ({ value, raw: `${value.toFixed(1)}%`, unit: "%", table_title: title, row_label: row, column_label: column,
  context: "", page: 5, rect: [r, 0, ++r, 10], source: "detected_table", verified: false });
const PARTY = ["더불어민주당", "국민의힘", "조국혁신당"];
const table_values = [];
[[35.3, 44.7, 6.4], [35.4, 45.7, 7.5]].forEach((vals, i) => vals.forEach((v, k) => table_values.push(cell("정당 지지도", ["합계", "남성"][i], PARTY[k], v))));
const pdfs = {
  registration: { pages: [{ number: 1, method: "text", words: [], text:
    "글번호 17999 조사의뢰자 전국단위 신문 : 가상일보 조사기관명 (주)가상리서치 공동조사기관명 조사지역 전국 2026-11-16 14 시 00 분 ~ 20 시 00 분 " +
    "조사일시 2026-11-17 10 시 00 분 ~ 12 시 00 분 조사일수 2일 조사대상 전국 만 18세 이상 남녀 표본의 크기 구분 조사완료 사례수(명) 전체 1002 1002 " +
    "전체 응답률 3.3% 표본오차 95% 신뢰수준에 ±3.1%P 공표·보도 매체명 가상일보 최초 공표·보도 지정일시 2026-11-19 01시 00분 설문지" }] },
  questionnaire: { pages: [{ number: 1, method: "text", words: [], text: "Q1. [정당 지지도] 선생님께서 지지하는 정당은?" }] },
  statistics: { pages: [{ number: 5, method: "text", words: [], text: "" }], table_values },
};

// 등록현황에서 검색 정보 읽기
const meta = registrationMeta(pdfs);
assert.equal(meta.number, "17999");
assert.equal(meta.outletCore, "가상일보");
assert.equal(meta.agencyCore, "가상리서치");
assert.equal(new Date(meta.designatedAt).toISOString(), "2026-11-18T16:00:00.000Z"); // 한국시간 11-19 01:00
assert.equal(meta.sample, "1002");

// Bing 뉴스 RSS: 실제 기사 주소(url=)를 꺼내고 엔티티를 푼다
const rss = `<rss><channel><item><title>[가상일보 여론조사] 국힘 44.7%&#183;민주 35.3%</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3a%2f%2fnews.example.com%2fnews%2farticleView.html%3fidxno%3d500&amp;c=1</link><description>가상리서치</description><pubDate>Wed, 18 Nov 2026 23:27:00 GMT</pubDate><News:Source>가상일보</News:Source></item></channel></rss>`;
const items = parseNewsRss(rss);
assert.equal(items[0].url, "https://news.example.com/news/articleView.html?idxno=500");
assert.equal(items[0].title, "[가상일보 여론조사] 국힘 44.7%·민주 35.3%");

// 기사 본문 추출 + 엔티티(&plusmn;)
const page = (byline, body) => `<html><head><meta property="og:title" content="${byline} 기사"></head><body><nav>메뉴 99.9%</nav>` +
  `<article id="article-view-content-div"><p>[${byline}=홍길동 기자] ${body}</p></article></body></html>`;
const OWN = "가상일보 의뢰로 가상리서치가 지난 16~17일 전국 만 18세 이상 남녀 1,002명을 대상으로 조사한 결과 국민의힘 44.7%, 민주당 35.3%, 조국혁신당 6.4%였다. 남성은 국민의힘 45.7%였다. 응답률은 3.3%, 표본오차는 95% 신뢰수준에서 &plusmn;3.1%p다.";
const text = articleTextFromHtml(page("가상일보", OWN)).text;
assert.ok(text.includes("±3.1%p") && !text.includes("메뉴"));
const score = scoreArticle(text, pdfs, meta);
assert.deepEqual(score.facts, { agency: true, sample: true, response: true, margin: true, date: true });
assert.equal(score.byline, true);
assert.ok(score.greens >= 4 && score.matches);
// 다른 조사기관 기사, 여러 조사를 뭉친 기사(불일치 많음)는 이 조사 기사로 인정하지 않는다
assert.equal(scoreArticle("다른리서치가 조사한 결과 국민의힘 44.7%", pdfs, meta).matches, false);
assert.equal(scoreArticle("가상리서치 등 여러 조사: 국민의힘 44.7%, 민주당 35.3%, 조국혁신당 6.4%. 다른 조사 국민의힘 30.1%, 민주당 50.2%, 조국혁신당 15.0%, 국민의힘 20.0%, 민주당 60.0%", pdfs, meta).matches, false);

// 전체 흐름: 검색 → 이웃 번호 확인 → 대조 → 최초/인용 순위
const PAGES = {
  "https://news.example.com/news/articleView.html?idxno=500": page("가상일보", OWN),
  "https://news.example.com/news/articleView.html?idxno=501": page("가상일보", OWN.replace("조사한 결과", "물은 결과(정당 지지도)")), // 검색엔 안 나오는 이웃 기사
  "https://news.example.com/news/articleView.html?idxno=502": page("가상일보", "오늘의 날씨는 맑음"),
  "https://other.example.org/a/1": page("다른신문", "가상일보가 가상리서치에 의뢰해 16~17일 조사한 결과(1002명 대상, 응답률 3.3%) 국민의힘 44.7%, 민주당 35.3%였다."),
  "https://other.example.org/a/2": page("다른신문", "다른리서치 조사 국민의힘 41.0%"),
  "https://evil.example.net/r": null, // 내부망으로 리다이렉트
};
const fakeFetch = async url => {
  if (url === "https://evil.example.net/r") return { status: 302, ok: false, headers: new Headers({ location: "http://192.168.0.1/secret" }) };
  const html = PAGES[url];
  if (html === undefined) return { status: 404, ok: false, headers: new Headers() };
  return { status: 200, ok: true, headers: new Headers({ "content-type": "text/html; charset=utf-8" }), arrayBuffer: async () => new TextEncoder().encode(html).buffer };
};
const check = async url => { if (/192\.168\./.test(url)) throw new Error("내부망"); };
const searched = [];
const newsSearch = async query => {
  searched.push(query);
  const pub = Date.parse("2026-11-18T23:27:00Z");
  return [
    { url: "https://news.example.com/news/articleView.html?idxno=500", title: "[가상일보 여론조사] 정당 지지도", description: "가상리서치", source: "가상일보", published: pub },
    { url: "https://other.example.org/a/1", title: "가상리서치 조사 인용", description: "", source: "다른신문", published: pub + 864e5 },
    { url: "https://other.example.org/a/2", title: "다른 조사", description: "", source: "다른신문", published: pub },
    { url: "https://evil.example.net/r", title: "가상리서치", description: "", source: "x", published: pub },
    { url: "https://old.example.com/x", title: "오래된 기사", description: "", source: "x", published: Date.parse("2025-01-01") }, // 조사 전 → 제외
  ];
};
const initial = await discoverArticles({ pdfs, kind: "initial", fetchImpl: fakeFetch, check, newsSearch });
assert.ok(searched.some(q => q.includes("정당 지지도")), "문항 주제로도 검색해야 함");
assert.deepEqual(initial.candidates.map(c => c.url).sort(), [
  "https://news.example.com/news/articleView.html?idxno=500", "https://news.example.com/news/articleView.html?idxno=501", "https://other.example.org/a/1"]);
assert.equal(initial.best.fromOutlet, true);
assert.match(initial.best.url, /idxno=50[01]$/);
assert.equal(initial.candidates.find(c => c.url.includes("other.example.org")).fromOutlet, false);
const citation = await discoverArticles({ pdfs, kind: "citation", fetchImpl: fakeFetch, check, newsSearch });
assert.equal(citation.best.url, "https://other.example.org/a/1");
// 기사를 못 찾으면 안내 문구
const none = await discoverArticles({ pdfs, kind: "initial", fetchImpl: fakeFetch, check, newsSearch: async () => [] });
assert.equal(none.best, null);
assert.match(none.message, /직접 입력/);

// 2026-11-22 보강: 매체명 속 주소, 응답률 4% = 4.0%, "14일부터 15일까지", 네이버 결과, 매체 첫 화면, 여러 주소 형식의 이웃 번호
{
  const reg = pdfs.registration.pages[0].text.replace("공표·보도 매체명 가상일보", "공표·보도 매체명 올가상 (www.AllGasang.kr)")
    .replace("전체 응답률 3.3%", "응답률 (I/(I+R)) 4.0% 전체 응답률 4%");
  const pdfs2 = { ...pdfs, registration: { pages: [{ ...pdfs.registration.pages[0], text: reg }] } };
  const meta2 = registrationMeta(pdfs2);
  assert.equal(meta2.outlet, "올가상");
  assert.equal(meta2.outletCore, "올가상");
  assert.equal(meta2.outletDomain, "allgasang.kr");
  assert.equal(meta2.response, "4");
  const s = scoreArticle("가상리서치가 지난 16일부터 17일까지 전국 1002명을 대상으로 조사했다. 응답률은 4.0%다. 국민의힘 44.7%", pdfs2, meta2);
  assert.equal(s.facts.response, true, "4%와 4.0%는 같은 값");
  assert.equal(s.facts.date, true, "'16일부터 17일까지'도 조사일로 인식");

  const naver = `<a data-heatmap-target=".prof" href="http://www.a.kr"><span class="x">가나일보</span></a><button data-url="https://www.a.kr/news/articleView.html?idxno=10"></button>
    <a data-heatmap-target=".prof" href="https://b.com"><span>다라뉴스</span></a><button data-url="https://b.com/article/123?ref=naver"></button><button data-url="https://n.news.naver.com/x"></button>`;
  assert.deepEqual(parseNaverNews(naver).map(i => [i.source, i.url]), [["가나일보", "https://www.a.kr/news/articleView.html?idxno=10"], ["다라뉴스", "https://b.com/article/123?ref=naver"]]);

  assert.deepEqual(neighborUrls("http://x.kr/news/read.asp?n=158935&cid=3", 1), ["http://x.kr/news/read.asp?n=158934&cid=3", "http://x.kr/news/read.asp?n=158936&cid=3"]);
  assert.deepEqual(neighborUrls("https://b.com/article/12095693?ref=naver", 1), ["https://b.com/article/12095692", "https://b.com/article/12095694"]);
  assert.deepEqual(neighborUrls("https://b.com/", 1), []);

  // 검색에는 안 나오고 매체 첫 화면에만 있는 기사(17361 올리서치)
  const article = n => page("올가상", OWN.replace("가상일보 의뢰로", "올가상 의뢰로") + ` (문항 ${n})`);
  const SITE = {
    "http://www.allgasang.kr/": `<a href="/view.asp?n=900">오늘의 날씨</a><a href="/view.asp?n=777">[가상리서치] 국민의힘 44.7%·민주당 35.3%… 정당 지지도</a><a href="/poll/">여론조사</a>`,
    "http://www.allgasang.kr/view.asp?n=777": article(1), "http://www.allgasang.kr/view.asp?n=778": article(2), "http://www.allgasang.kr/view.asp?n=779": article(3),
    "http://www.allgasang.kr/poll/": `<a href="/view.asp?n=700">다른 조사 소식 모음입니다</a>`,
  };
  const siteFetch = async url => {
    const html = SITE[url];
    if (html === undefined) return { status: 404, ok: false, headers: new Headers() };
    return { status: 200, ok: true, headers: new Headers({ "content-type": "text/html; charset=utf-8" }), arrayBuffer: async () => new TextEncoder().encode(html).buffer };
  };
  const got = await discoverArticles({ pdfs: pdfs2, kind: "initial", fetchImpl: siteFetch, check, newsSearch: async () => [] });
  assert.deepEqual(got.candidates.map(c => c.url).sort(), ["http://www.allgasang.kr/view.asp?n=777", "http://www.allgasang.kr/view.asp?n=778", "http://www.allgasang.kr/view.asp?n=779"]);
  assert.ok(got.candidates.every(c => c.fromOutlet && c.source === "올가상"));
  assert.deepEqual(got.counts, { initial: 3, citation: 0, unverified: 0 });
  // 공표 매체 기사가 검색에 나왔지만 사이트가 막아 본문을 못 열면 '본문 확인 실패' 후보로 남긴다.
  const blocked = await discoverArticles({ pdfs, kind: "initial", fetchImpl: async () => ({ status: 403, ok: false, headers: new Headers() }), check,
    newsSearch: async () => [{ url: "https://news.example.com/news/articleView.html?idxno=600", title: "[가상일보 여론조사] 가상리서치 정당 지지도", source: "가상일보", published: null }] });
  assert.equal(blocked.best?.unverified, true);
  assert.equal(blocked.best.url, "https://news.example.com/news/articleView.html?idxno=600");
}

// 2026-11-22 사용자 지시: 최초 공표는 '공표·보도 매체명' + '최초 공표·보도 지정일시'(한국시간 11-19 01:00)로 찾는다.
{
  // 게시 시각 읽기: 시간대 없는 값은 한국시간, 날짜만 있으면 precise=false, 화면의 "입력 … 오후 3:01"도 읽는다.
  assert.equal(new Date(parsePublished("2026-11-19T01:05:00").time).toISOString(), "2026-11-18T16:05:00.000Z");
  assert.equal(parsePublished("2026-11-19").precise, false);
  const shown = articleTextFromHtml("<html><body><div>기사입력 2026.11.19 오전 1:05 | 수정 2026.11.19 09:00</div><article>본문</article></body></html>");
  assert.equal(new Date(shown.published).toISOString(), "2026-11-18T16:05:00.000Z");
  assert.equal(shown.publishedPrecise, true);

  const at = (iso, body) => `<html><head><meta property="article:published_time" content="${iso}"><meta property="og:title" content="가상일보 기사"></head><body><article id="article-view-content-div"><p>[가상일보=홍길동 기자] ${body}</p></article></body></html>`;
  const NO_AGENCY = OWN.replace("가상리서치가 ", ""); // 조사기관명이 빠진 기사
  const H = "https://www.gasang.kr/news/articleView.html?idxno=";
  const SITE = {
    [H + 900]: at("2026-11-18T22:00:00+09:00", OWN),          // 지정일시 3시간 전 게시
    [H + 901]: at("2026-11-19T01:05:00+09:00", OWN),          // 지정일시 5분 뒤 → 최초 공표 1순위
    [H + 902]: at("2026-11-19T09:00:00+09:00", OWN),
    [H + 903]: at("2026-11-19T01:10:00+09:00", NO_AGENCY),    // 조사기관명 없음, 지정일시 무렵 → 인정
    [H + 904]: at("2026-11-21T10:00:00+09:00", NO_AGENCY),    // 조사기관명 없음, 지정일시 2일 넘게 뒤 → 제외
  };
  const siteFetch = async url => {
    const html = SITE[url];
    if (html === undefined) return { status: 404, ok: false, headers: new Headers() };
    return { status: 200, ok: true, headers: new Headers({ "content-type": "text/html; charset=utf-8" }), arrayBuffer: async () => new TextEncoder().encode(html).buffer };
  };
  const asked = [];
  const got = await discoverArticles({ pdfs, kind: "initial", fetchImpl: siteFetch, check, newsSearch: async (query, engine) => {
    asked.push([query, engine]);
    return engine === "naver-day" ? [900, 901, 902, 903, 904].map(n => ({ url: H + n, title: "", source: "가상일보", published: null })) : [];
  } });
  assert.ok(asked.some(([q, e]) => q === '"가상일보" 여론조사' && e === "naver-day"), "매체명으로 지정일시 당일 검색");
  assert.equal(got.best.url, H + 901, "공표 매체 기사 중 지정일시에 가장 가까운 기사");
  assert.equal(got.best.minutesFromDesignated, 5);
  assert.equal(got.best.early, false);
  const early = got.candidates.find(c => c.url === H + 900);
  assert.equal(early.early, true);
  assert.equal(early.minutesFromDesignated, -180);
  assert.ok(got.candidates.some(c => c.url === H + 903), "조사기관명이 없어도 지정일시 무렵 공표 매체 기사는 후보");
  assert.ok(!got.candidates.some(c => c.url === H + 904), "조사기관명 없고 지정일시와 먼 기사는 제외");
  // 조사기관명을 못 읽어도 매체명으로 찾는다
  const noAgency = { ...pdfs, registration: { pages: [{ ...pdfs.registration.pages[0], text: pdfs.registration.pages[0].text.replace("조사기관명 (주)가상리서치", "조사기관명") }] } };
  const got2 = await discoverArticles({ pdfs: noAgency, kind: "initial", fetchImpl: siteFetch, check, newsSearch: async (query, engine) =>
    engine === "naver-day" ? [901, 903].map(n => ({ url: H + n, title: "", source: "가상일보", published: null })) : [] });
  assert.equal(got2.best?.url, H + 901);
}

// 지정일시 기사 번호 찾아가기: 번호가 시간 순서인 사이트(10번마다 1시간), 예약 기사(1월 1일) 하나 섞임
{
  const base = Date.parse("2026-11-10T00:00:00+09:00"), H = 3600e3;
  const timeOf = id => id === 5040 ? Date.parse("2026-01-01T09:00:00+09:00") : id % 7 === 0 ? NaN : base + (id - 5000) / 10 * H;
  const opened = [];
  const open = async id => { opened.push(id); if (id > 6200) throw new Error("404"); return timeOf(id); };
  const target = base + 50 * H; // 11-12 02:00 → 번호 5500 근처
  const r = await seekByTime({ points: [{ id: 6100, time: timeOf(6100) }], target, open });
  assert.ok(r.id >= 5500 && r.id <= 5504, `찾은 번호 ${r.id}`);
  assert.ok(r.probes <= 40);
  // 번호와 시각이 뒤죽박죽인 사이트(올리서치)는 12번 안에 그만두고 결과를 내지 않는다
  let n = 0;
  const messy = await seekByTime({ points: [{ id: 9000, time: base + 100 * H }], target, open: async id => { n++; return base + ((id * 7919) % 500) * H; } });
  assert.equal(messy.id, null);
  assert.ok(n <= 14, `열어 본 횟수 ${n}`);
  assert.equal(articleId("https://www.dt.co.kr/article/12095645").with(5), "https://www.dt.co.kr/article/5");
  // 수정 시각만 있는 기사(올리서치): publishedKind = modified
  const mod = articleTextFromHtml("<html><body><h1>제목</h1><div>2026.11.16 공표 수정 2026/11/16 15:01</div></body></html>");
  assert.equal(mod.publishedKind, "modified");
  assert.equal(new Date(mod.published).toISOString(), "2026-11-16T06:01:00.000Z");
}


// 2026-11-22 Codex 지적 4가지 재현
{
  const html = ({ title = "", site = "", time = "", shown = "", body }) => `<html><head>${title ? `<title>${title}</title>` : ""}${site ? `<meta property="og:site_name" content="${site}">` : ""}` +
    `${time ? `<meta property="article:published_time" content="${time}">` : ""}</head><body>${shown ? `<div>${shown}</div>` : ""}<article id="article-view-content-div"><p>${body}</p></article></body></html>`;
  const fetchFrom = SITE => async url => {
    const h = SITE[url];
    if (h === undefined) return { status: 404, ok: false, headers: new Headers() };
    return { status: 200, ok: true, headers: new Headers({ "content-type": "text/html; charset=utf-8" }), arrayBuffer: async () => new TextEncoder().encode(h).buffer };
  };
  const NO_AGENCY = OWN.replace("가상리서치가 ", "");
  const P1 = { registration: pdfs.registration }; // PDF 1만 있을 때(결과표·질문지 없음)

  // ① PDF 1만: 공표 매체 '여론조사' 코너의 기사는 제목에 조사기관명이 없어도 본문을 열어 대조한다
  {
    const G = "https://www.gasang.kr";
    const SITE = {
      [G + "/news/articleView.html?idxno=1"]: html({ time: "2026-11-18T09:00:00+09:00", body: "[가상일보=홍길동 기자] 오늘의 날씨" }),
      [G + "/"]: `<a href="/news/articleList.html?sc=poll">여론조사</a><a href="/news/articleView.html?idxno=2">오늘의 날씨 맑고 포근</a>`,
      [G + "/news/articleList.html?sc=poll"]: `<a href="/news/articleView.html?idxno=950">장동혁 체제 차기 총선 전망은</a>`,
      [G + "/news/articleView.html?idxno=950"]: html({ time: "2026-11-19T01:00:00+09:00", body: `[가상일보=홍길동 기자] ${NO_AGENCY}` }),
    };
    const got = await discoverArticles({ pdfs: P1, kind: "initial", fetchImpl: fetchFrom(SITE), check,
      newsSearch: async (q, e) => e === "naver-day" ? [{ url: G + "/news/articleView.html?idxno=1", title: "날씨", source: "가상일보", published: null }] : [] });
    assert.equal(got.best?.url, G + "/news/articleView.html?idxno=950", "① 여론조사 코너 기사");
  }

  // ② 게시 시각만 최초 공표 순위에 쓴다. 수정 시각만 있는 기사·시각 모르는 이웃 기사는 뒤로, 시각을 물려받지 않는다.
  {
    const G = "https://www.gasang.kr/news/articleView.html?idxno=";
    const SITE = {
      [G + 970]: html({ shown: "2026.11.19 공표 수정 2026/11/19 01:00", body: `[가상일보=홍길동 기자] ${OWN}` }),
      [G + 971]: html({ body: `[가상일보=홍길동 기자] ${OWN}` }), // 시각 없음(이웃)
      [G + 980]: html({ time: "2026-11-19T01:01:00+09:00", body: `[가상일보=홍길동 기자] ${OWN}` }),
    };
    const got = await discoverArticles({ pdfs, kind: "initial", fetchImpl: fetchFrom(SITE), check,
      newsSearch: async (q, e) => e === "naver-day" ? [970, 980].map(n => ({ url: G + n, title: "", source: "가상일보", published: null })) : [] });
    assert.equal(got.best?.url, G + 980, "② 게시 시각 01:01 기사가 수정 시각 01:00 기사보다 앞");
    const nb = got.candidates.find(c => c.url === G + 971);
    assert.ok(nb, "이웃 기사도 후보");
    assert.equal(nb.published, null, "② 이웃 기사는 앞 기사 시각을 물려받지 않음");
    assert.equal(nb.minutesFromDesignated, null);
  }

  // ③ 제목에 공표 매체 이름이 들어간 다른 신문 기사는 인용 기사다
  {
    const O = "https://other.example.org/a/9";
    const SITE = { [O]: html({ title: "가상일보 여론조사 인용 보도 - 다른신문", body: `[다른신문=김기자 기자] 가상일보가 가상리서치에 의뢰해 16~17일 조사한 결과(1002명 대상, 응답률 3.3%) 국민의힘 44.7%, 민주당 35.3%였다.` }) };
    const search = async () => [{ url: O, title: "가상일보 여론조사 인용 보도", source: "다른신문", published: Date.parse("2026-11-19T03:00:00+09:00") }];
    const ini = await discoverArticles({ pdfs, kind: "initial", fetchImpl: fetchFrom(SITE), check, newsSearch: search });
    assert.equal(ini.candidates.find(c => c.url === O)?.fromOutlet, false, "③ 다른 신문 기사");
    const cit = await discoverArticles({ pdfs, kind: "citation", fetchImpl: fetchFrom(SITE), check, newsSearch: search });
    assert.equal(cit.best?.url, O, "③ 인용 공표로 찾음");
  }

  // ④ 같은 매체·지정일시라도 다른 조사기관 기사가 표본 1,002명·±3.1%p 두 값만 같으면 이 조사가 아니다
  {
    const G = "https://www.gasang.kr/news/articleView.html?idxno=";
    const SITE = {
      [G + 990]: html({ time: "2026-11-19T01:00:00+09:00", body: "[가상일보=홍길동 기자] 다른리서치가 지난 1~2일 전국 1,002명을 대상으로 조사한 결과 다른당 51.0%였다. 표본오차는 ±3.1%p다." }),
      [G + 991]: html({ time: "2026-11-19T01:30:00+09:00", body: `[가상일보=홍길동 기자] ${OWN}` }),
    };
    const got = await discoverArticles({ pdfs, kind: "initial", fetchImpl: fetchFrom(SITE), check,
      newsSearch: async (q, e) => e === "naver-day" ? [990, 991].map(n => ({ url: G + n, title: "", source: "가상일보", published: null })) : [] });
    assert.ok(!got.candidates.some(c => c.url === G + 990), "④ 다른 조사 기사는 후보 아님");
    assert.equal(got.best?.url, G + 991);
  }
}

console.log("discover tests passed");
