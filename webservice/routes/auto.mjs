// 자동·반자동 모드 창구: 등록현황(_1)으로 기사 후보 찾기(네이버·AI 웹 검색·최초 공표 글), 기사 PDF 받기, 이미 검토한 기사 표시. 최초 공표 기사 비교 도우미도 여기 있다.
// server.mjs에서 그대로 옮겨 왔다(2026-12-28 구조 나누기, 동작 변화 없음). 서버가 함께 쓰는 것(db·기록장 등)은 ctx로 받는다.
import { assertPublicUrl } from "../lib/urlguard.mjs";
import { readBodyLimited } from "../lib/careers.mjs";
import { createHash } from "node:crypto";
import { articleKey, articleTime, registrationFacts, findArticlesWithAi, findInitialWithAi, findArticlesWithNaver, mergeArticles, naverReady, guessKind, sameSurveyHints, topicsOf, articleType, autoStrict, inArea, localOther, AUTO_LIMIT } from "../lib/automode.mjs";
import { matchInitialByRule, maskedCandidates, applyInitialPicks, markUnmatched, initialSummary } from "../lib/initialcompare.mjs";
import { aiCostItems } from "../lib/aibudget.mjs";

export function registerAutoRoutes(app, ctx) {
  const { ruleFingerprint = null, uploaded, isPdf, pdfExtract, pickModel, db, fetchResponses, aiLedger, logError, naverStatus, failRequest, captureUrl, safeUrl, pairInitialWithAi } = ctx;
// 자동·반자동 모드(12-14 담당자 요청으로 기본 켜짐). 끄려면 NESDC_AUTO_MODE=0.
const autoModeOn = () => process.env.NESDC_AUTO_MODE !== "0";
const AUTO_REVIEW_LIMIT = Number(process.env.NESDC_AUTO_REVIEW_LIMIT) || 50; // 한 번에 검토할 기사 수 상한
app.get("/api/auto/available", (_req, res) => res.json({ on: autoModeOn(), ai: Boolean(process.env.OPENAI_API_KEY), naver: naverReady(), limit: AUTO_LIMIT, reviewLimit: AUTO_REVIEW_LIMIT }));
// _1을 읽고(프로그램) AI 웹 검색으로 기사 후보를 찾는다. 기사 검토는 화면이 후보마다 /api/reviews를 하나씩 부른다.
app.post("/api/auto/find", async (req, res) => {
  if (!autoModeOn()) return res.status(404).json({ error: "자동 모드가 꺼져 있습니다." });
  try {
    if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY가 없어 AI 웹 검색을 할 수 없습니다.");
    const registration = uploaded(req.body?.registration, "registration");
    if (!registration || !isPdf(registration)) throw new Error("등록현황 _1.pdf를 올려 주세요.");
    const pdfs = { registration: await pdfExtract(registration) };
    const facts = registrationFacts(pdfs);
    if (!facts.agency) throw new Error("등록현황에서 조사기관 이름을 읽지 못했습니다.");
    const model = pickModel(req.body?.model);
    const t = performance.now();
    // 이미 검토한 기사(2026-12-14 담당자 요청): 같은 등록번호로 검토한 주소는 결과 목록에서 빼고, AI 검색에는 '이 주소는 빼고 다른 기사'로 알린다.
    const strict = autoStrict(); // 제한 보류 중(기본)이면 이미 검토한 기사도 목록에 남긴다(화면이 저장 결과를 보여 줌, 다시 검토 안 함).
    const reviewedUrls = strict && facts.number ? db.prepare("SELECT DISTINCT article_url FROM reviews WHERE registration_number=? AND article_url IS NOT NULL").all(facts.number).map(r => r.article_url) : [];
    const reviewedKeys = new Set(reviewedUrls.map(sameUrl));
    // 네이버 뉴스 목록(열쇠가 있으면)과 AI 웹 검색을 동시에 돌려 합친다. 한쪽이 실패해도 다른 쪽 결과는 쓴다.
    // 토큰 아끼기(2026-12-14 담당자 요청): 인용 기사는 네이버 뉴스 목록(AI 토큰 없음)으로 찾고, AI 웹 검색은 네이버 열쇠가 없거나
    // 실패했거나 0건일 때만 쓴다. 최초 공표 글(조사기관·매체 홈페이지 보고서 등)은 네이버 뉴스에 없어 AI 찾기를 그대로 쓴다.
    const [initial, naver] = await Promise.all([
      findInitialWithAi(facts, { request: fetchResponses, model }).catch(error => [{ error: error.message }]),
      findArticlesWithNaver(facts).catch(error => ({ articles: [], state: "error", error: error.message, calls: 0 })),
    ]);
    try { aiLedger.record([...aiCostItems({ model, usage: initial.usage, searches: initial.searches }, model, "autoInitial")], "auto_search"); }
    catch (error) { logError("ai-ledger", error); }
    naverStatus.last = naver.state === "used" ? `used(raw ${naver.raw}, kept ${naver.articles.length})` : naver.state === "no_key" ? "no_key"
      : `error(${/HTTP\s*(\d+)/.exec(naver.error || "")?.[1] || "network"})`;
    const ai = naver.state === "used" && naver.articles.length
      ? { articles: [], searches: 0, usage: {}, skipped: true }
      : await findArticlesWithAi(facts, { request: fetchResponses, model, exclude: reviewedUrls }).catch(error => ({ articles: [], error: error.message, searches: 0, usage: {} }));
    if (!ai.skipped) { try { aiLedger.record(aiCostItems({ model, usage: ai.usage, searches: ai.searches }, model, "autoSearch"), "auto_search"); } catch (error) { logError("ai-ledger", error); } }
    // 순서(2026-12-15 담당자: "_1의 최초 공표 시점부터 찾아 줘"): 최초 공표 글 → 이번 조사 근거가 분명한 기사를 지정일시부터 게재 시각 순
    // → 근거 약한 기사(해설·칼럼 등) → 지정일시보다 먼저 실린 기사(다른 조사·사전 공표일 수 있어 자동 검토 않고 '사람 확인'). 시각 모르는 AI 후보는 각 무리의 뒤.
    // 전에는 제목에 기관 이름이 있는 기사를 먼저 놓았는데, 네이버가 제목을 잘라('[아경-리…') 최초 기사가 뒤로 밀려 쓰지 않는다.
    const time = articleTime;
    const designated = facts.designated ? Date.parse(`${facts.designated.replace(" ", "T")}:00+09:00`) : null;
    // 주제가 다른 기사(정당 지지도·차기 대선 후보·차기 총선이 제목·요약에 없음, 2026-12-16 담당자 결정)는 맨 뒤.
    // 결과 보도(공표 항목 보임) → 그 밖 → 사설·칼럼 순(2026-12-16). 근거 약한 기사도 공표 항목이 보이면 약한 기사 중 앞쪽.
    const rank = a => (a.offTopic ? 8 : 0) + (designated && time(a) < designated ? 4 : 0) + (a.weak ? (a.type === "report" ? 2 : 3) : 0) + (a.type === "opinion" ? 0.5 : a.type === "report" ? 0 : 0.25);
    // _1 매체명에 적힌 매체가 최초 공표, 나머지는 인용(담당자 기준). 매체 주소는 _1에 적힌 주소 + AI가 찾은 공식 주소.
    const mediaHosts = initial.map(i => i.domain).filter(Boolean);
    // 최초 공표 글 날짜 확인(2026-12-22 담당자: 폴리뉴스 조사에서 10월 27일 글이 최초로 나옴): AI가 찾은 글이나 최초 매체의 기사라도
    // 게재 시각이 지정일시보다 하루 넘게 앞서거나 30일 넘게 뒤면 지난(또는 다른) 회차 글이다 — 최초로 쓰지 않는다.
    const DAY = 86_400_000;
    const offWindow = a => Boolean(designated && Number.isFinite(time(a)) && (time(a) < designated - DAY || time(a) > designated + 30 * DAY));
    // AI가 말한 날짜보다 그 글 화면의 게재 시각(meta article:published_time·datePublished)을 믿는다(AI 토큰 없음, 매체마다 한 번).
    // AI가 날짜를 안 주거나 잘못 줘도 지난 회차 글을 걸러 낸다. 화면에 시각이 없으면 AI 날짜·주소 속 날짜를 쓴다.
    await Promise.all(initial.map(async i => { if (i.article) { const at = await pagePublished(i.article.url); if (at && Number.isFinite(Date.parse(at))) i.article.published = at; } }));
    for (const i of initial) if (i.article && offWindow(i.article)) {
      i.error = `AI가 찾은 최초 공표 글(${String(i.article.published).slice(0, 10)})이 지정일시(${facts.designated})와 맞지 않아 뺐습니다: ${i.article.url}`;
      i.article = null;
    }
    const initialArticles = initial.map(i => i.article).filter(Boolean);
    // 지역 조사(2026-12-16 17406)면 AI가 찾은 인용 기사도 제목·근거에 지역 이름이 있어야 한다(최초 공표 글은 그대로).
    const merged = mergeArticles(initialArticles, naver.articles, ai.articles.filter(a => inArea(facts, `${a.title || ""} ${a.evidence || ""}`, a.title || "") && !localOther(facts, a.title || "", a.evidence || "")));
    const articles = merged.filter(a => !reviewedKeys.has(sameUrl(a.url)))
      .map(a => ({ ...a, kind: guessKind(facts, a, mediaHosts) }))
      .map(a => ({ ...a, early: Boolean(designated && a.source !== "ai" && a.source !== "initial" && time(a) < designated) }))
      // 최초 매체의 기사라도 날짜가 지정일시와 멀면(지난 회차) 최초 공표로 앞에 두지 않고 인용 후보로 돌린다(지정일시 전이면 위 '지정일시 전' 표시).
      .map(a => a.kind === "initial" && offWindow(a) ? { ...a, kind: "citation", pastInitial: true } : a)
      // 최초 공표 글은 등록된 조사 그 자체라 주제로 거르지 않는다.
      .map(a => { const topics = a.kind === "initial" ? [] : topicsOf(a.title, a.evidence); return { ...a, topics, type: a.kind === "initial" ? "" : articleType(a.title, a.evidence), ...(strict && a.kind !== "initial" && !topics.length ? { offTopic: true } : {}) }; })
      .sort((a, b) => (a.kind === "initial" ? 0 : 1) - (b.kind === "initial" ? 0 : 1) || rank(a) - rank(b) || time(a) - time(b));
    if (!merged.length && (naver.error || ai.error)) throw new Error([naver.error, ai.error].filter(Boolean).join(" / "));
    res.json({ facts, articles, strict, offTopic: articles.filter(a => a.offTopic).length, alreadyReviewed: merged.length - articles.length, reviewLimit: AUTO_REVIEW_LIMIT, model, seconds: Math.round((performance.now() - t) / 1000),
      naver: { state: naver.state, calls: naver.calls, raw: naver.raw, names: naver.names, error: naver.error, count: naver.articles.length, dropped: naver.dropped || 0 },
      searches: ai.searches, usage: ai.usage, aiCount: ai.articles.length, aiError: ai.error, aiSkipped: Boolean(ai.skipped),
      initial: initial.map(i => ({ media: i.media, domain: i.domain, url: i.article?.url || null, error: i.error })) });
  } catch (error) { failRequest(req, res, error); }
});
// 최초 공표가 PDF 보고서(예: 한국갤럽 데일리 오피니언)면 기사 화면으로 못 연다. 서버가 내려받아 '기사 PDF'로 넘긴다(공개 주소만, 20MB까지).
async function downloadPdf(url) {
  let current = await assertPublicUrl(url);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(30000), headers: { "user-agent": "Mozilla/5.0 (compatible; poll-review)" } });
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) { current = await assertPublicUrl(new URL(response.headers.get("location"), current).href); continue; }
    if (!response.ok) throw new Error(`PDF를 받지 못했습니다(HTTP ${response.status}).`);
    const raw = await readBodyLimited(response, 20_000_000, true);
    if (!raw || raw.subarray(0, 5).toString() !== "%PDF-") throw new Error("PDF 파일이 아니거나 20MB를 넘습니다.");
    return { name: decodeURIComponent(new URL(current).pathname.split("/").pop() || "initial.pdf").slice(0, 120), raw };
  }
  throw new Error("주소 이동이 너무 많습니다.");
}
// 글 화면의 게재 시각(2026-12-22 최초 공표 글 날짜 확인). 공개 주소만(리다이렉트도 단계마다 검사), 앞부분 300KB만 읽는다. 못 읽으면 "".
async function pagePublished(url) {
  try {
    let current = await assertPublicUrl(url), response = null;
    for (let hop = 0; hop <= 5; hop++) {
      response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0 (compatible; poll-review)" } });
      if (response.status >= 300 && response.status < 400 && response.headers.get("location")) { current = await assertPublicUrl(new URL(response.headers.get("location"), current).href); response = null; continue; }
      break;
    }
    if (!response?.ok) return "";
    const html = (await response.text()).slice(0, 300_000);
    return (/<meta[^>]+property=["']article:published_time["'][^>]*content=["']([^"']+)["']/i.exec(html)
      || /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']article:published_time["']/i.exec(html)
      || /"datePublished"\s*:\s*"([^"]+)"/.exec(html))?.[1]?.slice(0, 40) || "";
  } catch { return ""; }
}
// 최초 공표 기사 읽기(2026-12-16, lib/initialcompare.mjs): 기사 주소와 같은 방법으로 본문을 읽고, 같은 주소는 1시간 재사용한다
// (자동 모드에서 수십 건이 같은 최초 공표 기사를 기준으로 쓴다). 못 읽으면 { url, error }.
const initialCache = new Map();
function readInitialArticle(url) {
  const key = articleKey(url);
  const hit = initialCache.get(key);
  if (hit && Date.now() - hit.at < 3600_000) return hit.promise;
  const promise = (async () => {
    try {
      if (/\.pdf(?:$|[?#])/i.test(url)) {
        const { name, raw } = await downloadPdf(url);
        const extracted = await pdfExtract({ name, raw, sha256: createHash("sha256").update(raw).digest("hex") });
        return { url, title: name, text: extracted.pages.map(p => p.text).join("\n") };
      }
      const captured = await captureUrl(safeUrl(url));
      return { url, title: captured.title || "", text: captured.text || "" };
    } catch (error) { initialCache.delete(key); return { url, error: String(error.message || error).slice(0, 200) }; }
  })();
  if (initialCache.size > 50) initialCache.clear();
  initialCache.set(key, { at: Date.now(), promise });
  return promise;
}
// 1단계(프로그램)는 늘, 2단계(AI)는 AI를 쓰는 검토에서 남은 숫자만. 판정(색)은 바꾸지 않고 initialCompare 표시만 붙인다.
function compareInitialRules(findings, articleText, initial) {
  if (!initial?.text) return [];
  return matchInitialByRule(findings, articleText, initial.text);
}
async function compareInitialAi(findings, articleText, initial, left, timed) {
  const asked = left.filter(f => !f.initialCompare && f.status === "추가 확인 필요").slice(0, 36);
  if (!asked.length) return null;
  const answer = await timed("ai_initial", () => pairInitialWithAi(articleText, asked, maskedCandidates(initial.text)));
  if (answer.state !== "used") return { state: answer.state, reason: answer.reason };
  return { state: "used", model: answer.model, usage: answer.usage, ...applyInitialPicks(findings, answer.picks, initial.text, asked, articleText) };
}
function finishInitial(findings, initial, left, check) {
  if (!initial) return null;
  if (!initial.text) return { url: initial.url, error: initial.error || "본문을 읽지 못했습니다." };
  markUnmatched(findings, left);
  // AI 확인으로 초록이 된 숫자 등 회색이 아닌 숫자에는 표시를 두지 않는다(회색 숫자만 비교).
  for (const f of findings) if (f.initialCompare && f.status !== "추가 확인 필요") delete f.initialCompare;
  return { url: initial.url, title: initial.title, text: initial.text.slice(0, 20000), counts: initialSummary(findings), ...(check ? { ai: check } : {}) };
}

app.post("/api/auto/pdf", async (req, res) => {
  if (!autoModeOn()) return res.status(404).json({ error: "자동 모드가 꺼져 있습니다." });
  try {
    const { name, raw } = await downloadPdf(String(req.body?.url || ""));
    res.json({ name, base64: raw.toString("base64") });
  } catch (error) { failRequest(req, res, error); }
});
app.post("/api/auto/hints", (req, res) => {
  if (!autoModeOn()) return res.status(404).json({ error: "자동 모드가 꺼져 있습니다." });
  res.json(sameSurveyHints(req.body?.facts || {}, req.body?.text || ""));
});
// 이어서 하기(2026-12-14 담당자 요청): 자동 검토를 멈췄다가 다시 돌릴 때, 같은 등록번호로 이미 검토한 기사 주소는 다시 검토하지 않는다.
// 주소마다 가장 최근 검토 id를 돌려준다(주소 끝 '/'·'#…' 차이는 같은 기사로 본다).
// 같은 기사 주소: 앞의 www.·m.·mobile., 끝의 /·#…, 유입 표시(utm_…·input 등)는 빼고 비교한다.
const sameUrl = articleKey;
app.post("/api/auto/reviewed", (req, res) => {
  if (!autoModeOn()) return res.status(404).json({ error: "자동 모드가 꺼져 있습니다." });
  const number = String(req.body?.number || "").trim();
  const wanted = new Set((Array.isArray(req.body?.urls) ? req.body.urls : []).slice(0, 2000).map(sameUrl).filter(Boolean));
  const found = {};
  if (number && wanted.size) {
    for (const row of db.prepare("SELECT id, created_at, article_url, rule_version FROM reviews WHERE registration_number=? AND article_url IS NOT NULL ORDER BY created_at DESC").all(number)) {
      const key = sameUrl(row.article_url);
      // stale: 지금 판정 프로그램과 다른 판으로 검토한 결과(2026-12-30) — 화면이 다시 판정 대상으로 체크해 둔다.
      if (wanted.has(key) && !found[key]) found[key] = { id: row.id, created_at: row.created_at, stale: Boolean(ruleFingerprint) && row.rule_version !== ruleFingerprint };
    }
  }
  res.json({ reviewed: found });
});
  return { compareInitialRules, finishInitial, compareInitialAi, readInitialArticle };
}
