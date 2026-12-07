import "./lib/env.mjs";
import express from "express";
import { launchBrowser } from "./lib/browser.mjs";
import { assertPublicUrl, guardedGoto } from "./lib/urlguard.mjs";
import { findCareerLines, readBodyLimited } from "./lib/careers.mjs";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { checkArticleUrl, DEFAULT_CHECKLISTS } from "./lib/highlight.mjs";
import { NOISE_SELECTORS, readArticleInPage, trimArticleHead, trimArticleTail } from "./lib/articletext.mjs";
import { reviewSources, applyAiSuggestions } from "./lib/review.mjs";
import { computeAccuracy } from "./lib/accuracy.mjs";
import { suggestEvidence, suggestNumericEvidence, confirmNumbersWithAi, rescueModel, checkCareersWithAi, readImagesWithAi, readTablePagesWithAi, PAGE_READ_VERSION,
  MODEL_CHOICES, defaultModel, currentModel, pickModel, withModel, matchAnswerSheet, transcribeAnswerImages } from "./lib/ai.mjs";
import { ANSWER_LIMITS, answerTargets, applyAnswerPicks, tagAnswerSheets } from "./lib/answersheet.mjs";
import { addAiPageCells } from "./lib/aipages.mjs";
import { applyAiCellPicks } from "./lib/aicells.mjs";
import { applyImageReadings } from "./lib/aiimages.mjs";
import { IMAGE_LIMITS, collectArticleImages, enlargeForAi, imageType, loadImagesInPage, watchImageResponses } from "./lib/articleimages.mjs";
import { verifiedNumericLocation } from "./lib/numeric_examples.mjs";
import { createLogin, passwordProblem } from "./lib/auth.mjs";
import { feedbackAgent } from "./lib/feedbacktoken.mjs";
import { surveyProfile, surveySpans } from "./lib/surveys.mjs";
import { SURVEY_LIMITS, surveyProblems } from "./public/surveygroups.mjs";
import { noteContext, cleanNoteText, bundleEntries } from "./lib/feedbackbundle.mjs";
import { makeZip } from "./lib/zip.mjs";
import { createStore } from "./lib/storage.mjs";
import { pastedArticle, PASTE_HINT } from "./lib/pastedarticle.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.NESDC_DATA_DIR || join(root, "data");
await mkdir(dataDir, { recursive: true });
const db = new DatabaseSync(join(dataDir, "history.sqlite"));
db.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, registration_number TEXT,
    article_url TEXT, article_sha256 TEXT, kind TEXT NOT NULL, model TEXT,
    rule_version TEXT NOT NULL, result_json TEXT NOT NULL, user_id TEXT DEFAULT 'local'
  );
  CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY, review_id TEXT NOT NULL, finding_id TEXT NOT NULL,
    created_at TEXT NOT NULL, corrected_status TEXT NOT NULL, error_type TEXT,
    corrected_quote TEXT, note TEXT, verified INTEGER NOT NULL DEFAULT 0,
    wrong_location TEXT, corrected_location TEXT,
    FOREIGN KEY(review_id) REFERENCES reviews(id)
  );`);
// 담당자가 사례의 모든 판정을 확인했다는 표시 — 정확도 계산에 이 사례를 넣는다(2026-11-21).
// 같은 PDF·추출 결과는 한 부만 저장한다(2026-11-29, lib/storage.mjs).
const store = createStore({ db, dataDir });
if (!db.prepare("PRAGMA table_info(reviews)").all().some(row => row.name === "completed_at")) db.exec("ALTER TABLE reviews ADD COLUMN completed_at TEXT");
// 도구가 아예 표시하지 못한 수치·항목 수(담당자 입력) — 정확도의 분모·오답에 더한다.
if (!db.prepare("PRAGMA table_info(reviews)").all().some(row => row.name === "missed_count")) db.exec("ALTER TABLE reviews ADD COLUMN missed_count INTEGER DEFAULT 0");
// 담당자 의견(2026-11-25): 화면 어디서나 자유롭게 적는 글. Claude가 꾸러미로 내려받아 읽고 프로그램을 고친다.
// exported_at은 수동 내려받기, delivered_at은 자동 수집기의 저장 확인 시각이다.
db.exec(`CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY, review_id TEXT NOT NULL, created_at TEXT NOT NULL, text TEXT NOT NULL,
    context_json TEXT NOT NULL DEFAULT '{}', exported_at TEXT, delivered_at TEXT,
    FOREIGN KEY(review_id) REFERENCES reviews(id)
  );`);
if (!db.prepare("PRAGMA table_info(notes)").all().some(row => row.name === "delivered_at")) db.exec("ALTER TABLE notes ADD COLUMN delivered_at TEXT");
// 기사 가져오기에 실패했거나 본문이 아주 짧았던 주소(2026-12-03 담당자 요청: "실패 뜨는 url들 저장했다가 알려달라고 할 때 알려줘").
db.exec(`CREATE TABLE IF NOT EXISTS failed_urls (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, url TEXT NOT NULL, reason TEXT NOT NULL
  );`);
const SHORT_ARTICLE = 300;
function rememberFailedUrl(url, reason) {
  try { db.prepare("INSERT INTO failed_urls (created_at, url, reason) VALUES (?, ?, ?)").run(new Date().toISOString(), String(url).slice(0, 2000), String(reason).slice(0, 500)); }
  catch (error) { console.error("[failed-urls]", error.message); }
}
// 정답지(2026-11-26): 결과통계표(_3)가 없는 조사의 결과 수치를 대조할, 담당자가 이미 확인한 같은 조사의 기사·사진.
// 등록번호별로 저장하고 다음 검토에 자동으로 쓴다(lib/answersheet.mjs).
db.exec(`CREATE TABLE IF NOT EXISTS answer_sheets (
    id TEXT PRIMARY KEY, registration_number TEXT NOT NULL, created_at TEXT NOT NULL, source TEXT NOT NULL,
    title TEXT, url TEXT, article_sha256 TEXT, from_review_id TEXT, parts_json TEXT NOT NULL
  );`);
for (const column of ["wrong_location", "corrected_location"]) {
  if (!db.prepare("PRAGMA table_info(feedback)").all().some(row => row.name === column)) db.exec(`ALTER TABLE feedback ADD COLUMN ${column} TEXT`);
}

const app = express();
const authProblem = passwordProblem();
if (authProblem) { console.error(authProblem); process.exit(1); }
const RULE_VERSION = "review-2";
app.get("/healthz", (_req, res) => res.set({
  "X-NESDC-Rule-Version": RULE_VERSION,
  "X-NESDC-Revision": process.env.RAILWAY_GIT_COMMIT_SHA || RULE_VERSION,
  "Cache-Control": "no-store",
}).type("text/plain").send("ok"));
// 배포 서비스(Railway 등)의 프록시 뒤에서 실제 접속 주소를 알기 위함(로그인 실패 횟수 제한에 사용).
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
app.use((req, _res, next) => { req.feedbackAgent = feedbackAgent(req); next(); });
if (process.env.APP_PASSWORD) {
  const login = createLogin({ password: process.env.APP_PASSWORD, user: process.env.APP_USER || "nesdc" });
  app.get("/login", login.showLogin);
  app.post("/login", express.urlencoded({ extended: false, limit: "4kb" }), login.submitLogin);
  app.post("/logout", login.logout);
  // 의견 전용 열쇠는 수집 및 수신 확인 경로에서만 인정한다.
  app.use((req, res, next) => {
    if (req.feedbackAgent) return next();
    return login.guard(req, res, next);
  });
  app.get("/api/session", (_req, res) => res.json({ login: true }));
}
app.use(express.json({ limit: "65mb" }));
app.use(express.static(join(root, "public")));
app.use("/pdfjs", express.static(join(root, "..", "viewer", "vendor", "pdfjs")));

function uploaded(input, label) {
  if (!input) return null;
  if (typeof input.name !== "string" || typeof input.base64 !== "string") throw new Error(`${label}: 파일 형식이 올바르지 않습니다.`);
  const raw = Buffer.from(input.base64, "base64");
  if (!raw.length || raw.length > 20 * 1024 * 1024) throw new Error(`${label}: 20MB 이하의 파일이 필요합니다.`);
  return { name: input.name.slice(0, 150), raw, sha256: createHash("sha256").update(raw).digest("hex") };
}

// 같은 PDF로 다시 검토할 때는 추출 결과를 재사용한다. 메모리에 30개, 디스크(dataDir/extract-cache)에도 남겨
// 서버를 다시 시작하거나 새로 배포한 뒤에도 쓴다. 추출 코드가 바뀌면 파일 이름의 버전이 달라져 새로 추출한다.
const extractCache = new Map();
const extractCacheDir = join(dataDir, "extract-cache");
await mkdir(extractCacheDir, { recursive: true });
const extractorVersion = createHash("sha256").update("utf8-stream-v1").update(await readFile(join(root, "extract_pdf.py"))).digest("hex").slice(0, 12);
async function pdfExtract(file) {
  if (extractCache.has(file.sha256)) return structuredClone(extractCache.get(file.sha256));
  const cacheFile = join(extractCacheDir, `${file.sha256}-${extractorVersion}.json`);
  let result = null;
  try { result = JSON.parse(await readFile(cacheFile, "utf8")); } catch { result = null; }
  if (!result) {
    result = await pdfExtractRaw(file);
    await writeFile(cacheFile, JSON.stringify(result)).catch(error => console.error("[extract-cache]", error.message));
  }
  extractCache.set(file.sha256, result);
  if (extractCache.size > 30) extractCache.delete(extractCache.keys().next().value);
  return structuredClone(result);
}
function pdfExtractRaw(file, extra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.PYTHON || "python", [join(root, "extract_pdf.py")],
      { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => child.kill(), 180000);
    // 한글의 UTF-8 바이트가 여러 조각으로 나뉘어도 이어서 디코딩한다.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; if (stdout.length > 90_000_000) child.kill(); });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout);
        if (code || parsed.error) reject(new Error(parsed.error || stderr || `PDF 추출 종료 코드 ${code}`));
        else resolve(parsed);
      } catch (error) { reject(new Error(`PDF 추출 실패: ${stderr || error.message}`)); }
    });
    child.stdin.end(JSON.stringify({ base64: file.raw.toString("base64"), ...extra }));
  });
}

function safeUrl(value) {
  let url;
  try { url = new URL(value); }
  catch { throw new Error("http:// 또는 https://로 시작하는 기사 URL을 입력하세요."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("http(s) 기사 URL만 사용할 수 있습니다.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.|::1$|fc|fd|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) throw new Error("내부 주소는 기사 URL로 사용할 수 없습니다.");
  return url.href;
}

// [itemprop="articleBody"]: 웹 표준 본문 표시(2026-12-03 뉴데일리 — 문단이 목록(li) 안에 있어 '긴 글 덩어리' 찾기로는 못 찾았다).
const ARTICLE_SELECTORS = ["#article-view-content-div", "#articleBody", "#article-body", "#articleBodyContents", ".article_body", ".article-veiw-body", '[itemprop="articleBody"]'];

// 브라우저는 한 번 켜서 계속 쓴다(검토마다 켜면 1~8초가 더 걸린다). 검토마다 새 창(context)을 열고 닫는다.
let sharedBrowser = null;
async function getBrowser() {
  if (!sharedBrowser) {
    sharedBrowser = launchBrowser().then(browser => {
      browser.on("disconnected", () => { sharedBrowser = null; });
      return browser;
    }, error => { sharedBrowser = null; throw error; });
  }
  return sharedBrowser;
}

// 저장한 기사 HTML도 URL 수집과 같은 방식으로 본문만 읽는다(관련기사·광고·로딩 안내 제거).
// 스크립트는 실행하지 않고 외부 요청(이미지 등)도 모두 막는다. 브라우저를 못 쓰면 글자만 뽑는다.
async function readSavedHtml(html) {
  let context = null;
  try {
    context = await (await getBrowser()).newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.route("**/*", route => route.abort());
    await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 15000 });
    const text = trimArticleTail((await page.evaluate(readArticleInPage, { selectors: ARTICLE_SELECTORS, noise: NOISE_SELECTORS })).trim()).text;
    if (text) return text;
  } catch (error) { console.error("[saved-html]", error.message); }
  finally { await context?.close().catch(() => {}); }
  return trimArticleTail(htmlToText(html)).text;
}

// 기사 페이지 열기(2026-12-05 담당자 의견 "page goto 에러"): 사이트가 늦거나 연결이 잠깐 끊기면 Playwright 영어 오류
// ("page.goto: Timeout 30000ms exceeded" 등)가 그대로 화면에 나왔다. 한 번 더 시도하고(두 번째는 문서 첫 응답만 기다린 뒤
// 본문을 최대 15초 더 기다림), 그래도 안 되면 쉬운 한국어로 알린다. 수집을 막은 경우(urlguard)는 다시 시도하지 않는다.
async function openArticlePage(page, url) {
  try {
    return await guardedGoto(page, url, { waitUntil: "domcontentloaded", timeout: 30000 });
  } catch (first) {
    if (/기사 수집을 막았습니다|URL만 사용|내부 주소|도메인\(|내부망 IP/.test(first.message)) throw first;
    console.error("[goto] 다시 시도:", url, first.message.split("\n")[0]);
    try {
      const response = await guardedGoto(page, url, { waitUntil: "commit", timeout: 30000 });
      await page.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
      return response;
    } catch (second) {
      const why = /Timeout|timeout/.test(second.message) ? "기사 사이트가 30초 넘게 응답하지 않았습니다"
        : /ERR_NAME_NOT_RESOLVED/.test(second.message) ? "기사 주소의 사이트를 찾지 못했습니다"
        : "기사 사이트와 연결이 끊겼습니다";
      throw new Error(`${why}(두 번 시도). 잠시 뒤 다시 검토하거나, 기사를 PDF 또는 HTML로 저장해 넣어 주세요. [원래 오류: ${second.message.split("\n")[0].slice(0, 160)}]`);
    }
  }
}

async function captureUrl(url) {
  const context = await (await getBrowser()).newContext();
  try {
    const page = await context.newPage();
    const imageResponses = watchImageResponses(page);
    const response = await openArticlePage(page, url);
    if (response && [403, 429].includes(response.status())) {
      throw new Error(`기사 사이트에서 접근을 제한했습니다 (HTTP ${response.status()}). `);
    }
    if (!response?.ok()) {
      throw new Error(`기사 페이지를 불러오지 못했습니다${response ? ` (HTTP ${response.status()})` : ""}. 기사 URL을 확인하세요.`);
    }
    // 한국 언론사 CMS에서 흔히 쓰는 본문 id를 먼저 찾고(천지일보 등 다수 지역지가 쓰는
    // "article-view-content-div" 포함), 그래도 없으면 <article>이 여러 개 있을 수 있어
    // (예: 상단 날짜 위젯도 <article>인 경우) 그중 텍스트가 가장 긴 것을 고른다
    // (2026-11-20: 천지일보 실제 기사에서 첫 번째 <article>이 날짜 위젯뿐이라 본문을
    // 못 찾던 문제를 고침). 본문 안의 관련기사·저작권·광고는 지운다(lib/articletext.mjs).
    // 본문 그림도 함께 보존한다(2026-11-23). 그림 수집이 실패해도 글자 검토는 계속한다.
    await page.evaluate(loadImagesInPage, 2500).catch(() => {});
    let read = await page.evaluate(readArticleInPage, { selectors: ARTICLE_SELECTORS, noise: NOISE_SELECTORS, images: IMAGE_LIMITS });
    // 본문을 페이지가 뜬 뒤 스크립트로 채우는 사이트(2026-12-03 JTBC: 처음엔 "이슈 맨 위로" 8자뿐, 4초 뒤 본문)는
    // 글이 짧으면 화면 글자가 늘어날 때까지 최대 8초 기다린 뒤 다시 읽는다.
    if (read.text.trim().length < 300) {
      const before = await page.evaluate(() => document.body?.innerText.length || 0).catch(() => 0);
      await page.waitForFunction(n => (document.body?.innerText.length || 0) > n + 300, before, { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(800);
      await page.evaluate(loadImagesInPage, 2500).catch(() => {});
      const again = await page.evaluate(readArticleInPage, { selectors: ARTICLE_SELECTORS, noise: NOISE_SELECTORS, images: IMAGE_LIMITS });
      if (again.text.trim().length > read.text.trim().length) read = again;
    }
    const meta = await page.evaluate(() => ({ title: document.title || "",
      ogTitle: document.querySelector('meta[property="og:title"]')?.content || "",
      outlet: document.querySelector('meta[property="og:site_name"]')?.content || "",
      published_at: document.querySelector('meta[property="article:published_time"]')?.content || "" }));
    // 기사 제목 위의 메뉴 글은 잘라 내고(2026-11-29 TV조선), 기사 끝 뒤의 AI 해설·추천기사도 잘라 낸다(2026-11-27 매경 17380).
    // 잘린 부분의 그림은 빼고, 남은 그림 위치는 앞에서 자른 만큼 당긴다.
    const head = trimArticleHead(read.text, [meta.ogTitle, meta.title]);
    const { text } = trimArticleTail(head.text);
    const shift = head.cutAt || 0;
    const foundImages = read.images.filter(image => image.offset >= shift && image.offset - shift <= text.length)
      .map(image => ({ ...image, offset: image.offset - shift }));
    if (!text) throw new Error("기사 본문을 읽지 못했습니다. 저장한 기사 PDF 또는 HTML로 검토하세요.");
    const imageFiles = await collectArticleImages(foundImages, imageResponses).catch(() => []);
    // 그림 확대는 그림마다 따로 빈 페이지에서 하므로 동시에 한다(2026-11-27 속도).
    await Promise.all(imageFiles.map(async file => { file.aiRaw = await enlargeForAi(context, file); }));
    return { text, imageFiles, title: meta.title, outlet: meta.outlet, published_at: meta.published_at };
  } finally { await context.close().catch(() => {}); }
}

function htmlToText(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\s+/g, " ").trim();
}

// 후보자 경력 근거 페이지 열기(2026-12-06): 공개 주소만, 리다이렉트도 단계마다 검사. 글자가 거의 없으면(스크립트로 그리는 페이지)
// 공유 브라우저로 다시 연다. 못 열면 null — 그 줄은 '못 찾음'이 된다.
async function loadCareerPage(url) {
  try {
    let current = await assertPublicUrl(url);
    let text = "";
    for (let hop = 0; hop <= 5; hop++) {
      const response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0 (compatible; poll-review)" } });
      if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
        current = await assertPublicUrl(new URL(response.headers.get("location"), current).href);
        continue;
      }
      if (!response.ok) break;
      const type = response.headers.get("content-type") || "";
      // 후보자 홍보물·선관위 자료는 PDF가 많다(2026-12-06 시범). 기존 PDF 글자 추출기로 읽는다(20MB까지).
      if (/pdf/i.test(type) || /\.pdf(?:$|[?#])/i.test(current)) {
        const raw = await readBodyLimited(response, 20_000_000, true);
        if (!raw || raw.subarray(0, 5).toString() !== "%PDF-") return null;
        const parsed = await pdfExtractRaw({ raw });
        return (parsed.pages || []).map(p => p.text || "").join("\n") || null;
      }
      if (/html|text\/plain/.test(type)) text = (await readBodyLimited(response, 2_000_000)) ?? ""; if (/html/.test(type)) text = htmlToText(text);
      break;
    }
    if (text.length >= 200) return text;
    let context = null;
    try {
      context = await (await getBrowser()).newContext();
      const page = await context.newPage();
      await guardedGoto(page, current, { waitUntil: "domcontentloaded", timeout: 20000 });
      const shown = await page.evaluate(() => document.body?.innerText || "");
      return shown || text || null;
    } finally { await context?.close().catch(() => {}); }
  } catch (error) {
    console.error("[career-page]", url, error.message);
    return null;
  }
}

function verifiedPriorCases(articleText) {
  const words = [...new Set(articleText.match(/[가-힣]{3,}/g) || [])].slice(0, 15);
  if (!words.length) return [];
  const rows = db.prepare("SELECT error_type, corrected_quote, note FROM feedback WHERE verified=1 ORDER BY created_at DESC LIMIT 100").all();
  return rows.filter(row => words.some(word => `${row.corrected_quote || ""} ${row.note || ""}`.includes(word))).slice(0, 3);
}

function verifiedNumericExamples() {
  return db.prepare(`SELECT corrected_location FROM (
    SELECT corrected_location, verified, created_at, rowid,
      row_number() OVER (PARTITION BY review_id, finding_id ORDER BY created_at DESC, rowid DESC) AS newest
    FROM feedback WHERE finding_id GLOB 'number-*'
  ) WHERE newest = 1 AND verified = 1 AND json_valid(corrected_location) AND json_extract(corrected_location, '$.example') IS NOT NULL
    ORDER BY created_at DESC, rowid DESC LIMIT 50`).all().map(row => JSON.parse(row.corrected_location).example);
}

// ---------------------------------------------------------------- 정답지(2026-11-26)
const sheetRow = row => ({ id: row.id, registration_number: row.registration_number, created_at: row.created_at, source: row.source,
  title: row.title || "", url: row.url || null, article_sha256: row.article_sha256 || null, from_review_id: row.from_review_id || null,
  parts: JSON.parse(row.parts_json || "[]") });
// 이번 등록번호의 정답지(최근 것부터). 검토하는 기사 자신은 정답지로 쓰지 않는다.
function answerSheetsFor(number, article = {}) {
  if (!number) return [];
  const sha = article.text ? createHash("sha256").update(article.text).digest("hex") : null;
  return db.prepare("SELECT * FROM answer_sheets WHERE registration_number=? ORDER BY created_at DESC").all(String(number)).map(sheetRow)
    .filter(sheet => !(sha && sheet.article_sha256 === sha) && !(article.url && sheet.url === article.url)).slice(0, ANSWER_LIMITS.sheets);
}
const sheetMeta = ({ parts, ...meta }) => ({ ...meta, parts: parts.map(part => ({ origin: part.origin, label: part.label, chars: part.text.length })) });

// 기사 글과 그림(AI가 글자로 옮김)으로 정답지 내용을 만든다. images: [{label, type, raw}]
async function answerParts({ text, images = [] }) {
  const parts = [];
  if (text?.trim()) parts.push({ origin: "text", label: "기사 글", text: text.trim() });
  const read = images.length ? await transcribeAnswerImages(images) : null;
  for (const item of read?.texts || []) if (item) parts.push({ origin: "image", label: `${item.label} (AI가 읽은 글자)`, text: item.text });
  if (!parts.some(part => /\d\s*(?:%|퍼센트)/.test(part.text))) {
    throw new Error(read?.state === "unavailable" ? `정답지 사진을 읽지 못했습니다: ${read.reason || "AI 응답 없음"}` : "정답지에서 비율(%) 숫자를 찾지 못했습니다. 결과 수치가 보이는 기사 주소나 사진을 넣어 주세요.");
  }
  return { parts, imageRead: read && { state: read.state, model: read.model, reason: read.reason, read: read.texts.filter(Boolean).length, asked: images.length } };
}

// 검토 화면에서 넣은 정답지(기사 주소 또는 사진)를 읽는다. 저장은 등록번호를 안 뒤에 한다.
async function answerFromInput(input) {
  const url = input.url ? safeUrl(String(input.url).slice(0, ANSWER_LIMITS.urlChars)) : null;
  const photos = (Array.isArray(input.images) ? input.images : []).slice(0, ANSWER_LIMITS.images + 1);
  if (photos.length > ANSWER_LIMITS.images) throw new Error(`정답지 사진은 ${ANSWER_LIMITS.images}장까지 넣을 수 있습니다.`);
  const images = photos.map((photo, k) => {
    const file = uploaded(photo, "정답지 사진");
    const type = imageType(file.raw);
    if (!type || file.raw.length > ANSWER_LIMITS.imageBytes) throw new Error(`정답지 사진 ${file.name}: 10MB 이하의 JPG·PNG·GIF·WEBP 그림만 넣을 수 있습니다.`);
    return { label: `사진 ${k + 1}(${file.name})`, type, raw: file.raw, sha256: file.sha256 };
  });
  if (url) {
    const page = await captureUrl(url);
    const pageImages = (page.imageFiles || []).map(file => ({ label: `그림 ${file.index + 1}`, type: file.aiRaw ? "image/png" : file.type, raw: file.aiRaw || file.raw }));
    const built = await answerParts({ text: page.text, images: [...pageImages, ...images] });
    return { ...built, source: images.length ? "url+images" : "url", title: page.title || url, url, sha: createHash("sha256").update(page.text).digest("hex") };
  }
  const built = await answerParts({ images });
  return { ...built, source: "images", title: `사진 ${images.length}장`, url: null,
    sha: createHash("sha256").update(images.map(image => image.sha256).join(",")).digest("hex") };
}

function saveAnswerSheet(number, sheet, fromReview = null) {
  const existing = sheet.sha && db.prepare("SELECT * FROM answer_sheets WHERE registration_number=? AND article_sha256=?").get(String(number), sheet.sha);
  if (existing) return sheetRow(existing);
  const row = { id: randomUUID(), registration_number: String(number), created_at: new Date().toISOString(), source: sheet.source,
    title: String(sheet.title || "").slice(0, 300), url: sheet.url || null, article_sha256: sheet.sha || null, from_review_id: fromReview, parts_json: JSON.stringify(sheet.parts) };
  db.prepare("INSERT INTO answer_sheets (id, registration_number, created_at, source, title, url, article_sha256, from_review_id, parts_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(...Object.values(row));
  return sheetRow(row);
}

app.get("/api/checklists", (_req, res) => res.json(DEFAULT_CHECKLISTS));
app.post("/api/check", async (req, res) => {
  try {
    const { url, kind, wirelessPercentage, tableValues } = req.body || {};
    if (!url || !["initial", "citation", undefined].includes(kind)) return res.status(400).json({ error: "기사 URL과 검토 모드를 확인하세요." });
    res.json(await checkArticleUrl({ url: safeUrl(url), kind: kind || "initial", wirelessPercentage, tableValues: tableValues || [] }));
  } catch (error) { res.status(400).json({ error: error.message }); }
});

// 동시에 처리할 개수를 제한한다(PDF 추출은 프로세스를 띄우므로 서버 메모리를 보호한다).
async function mapLimit(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const k = next++; results[k] = await work(items[k], k); }
  }));
  return results;
}

const PDF_ROLES = ["registration", "questionnaire", "statistics"];
const isPdf = file => file.raw.subarray(0, 5).equals(Buffer.from("%PDF-"));

// 조사 하나를 판정한다. 다른 조사의 PDF는 넘기지 않고, AI에는 이 조사 구간의 기사 글만 보낸다.
// 결과통계표에서 프로그램이 못 읽은 쪽을 AI가 그림으로 읽는다(lib/aipages.mjs). AI 답은 PDF·모델·지시문 판마다 저장해
// 같은 PDF를 다시 검토할 때는 AI를 다시 부르지 않는다.
function aiPageCache(file) {
  const model = currentModel();
  const path = page => join(extractCacheDir, `${file.sha256}-aipage-${page}-${model.replace(/[^\w.-]/g, "_")}-${PAGE_READ_VERSION}.json`);
  return { get: async page => JSON.parse(await readFile(path(page), "utf8")), set: (page, tables) => writeFile(path(page), JSON.stringify(tables)) };
}

async function reviewOneSurvey({ baseArticle, imageFiles, pdfs, statisticsFile, profile, siblings, kind, wirelessPercentage, priorCases, timed, answerSheets = [], onPreview = null }) {
  const article = { ...baseArticle, ...(baseArticle.images ? { images: structuredClone(baseArticle.images) } : {}) };
  const spans = surveySpans(article.text, profile, siblings);
  const aiArticle = { ...article, text: spans.ownText };
  const surveyInfo = spans.active ? {
    own: { method: profile.modes.join("·"), sample: profile.sample },
    others: spans.others.map(other => ({ method: other.modes.join("·"), sample: other.sample })),
  } : null;
  const findings = await timed("compare", () => reviewSources({ article, pdfs, kind, siblings, wirelessPercentage }));
  // 먼저 보여 주기(2026-12-05 속도): AI를 기다리지 않고 프로그램 판정을 바로 화면에 보낸다. 아래 AI 단계가 findings를
  // 고치므로 지금 모습을 복사해 넘긴다(최종 결과에는 영향 없음).
  if (onPreview) { try { onPreview(structuredClone({ article, findings })); } catch (error) { console.error("[먼저 보여 주기 실패]", error.message); } }
  // 근거 찾기 AI(질문지·등록현황 구절)는 숫자 판정이나 AI 쪽 읽기 결과를 쓰지 않으므로 쪽 읽기와 동시에 시작한다(2026-11-27 속도).
  // 칸 고르기·그림 숫자 AI는 쪽 읽기로 늘어난 칸을 함께 보므로 쪽 읽기가 끝난 뒤에 시작한다(판정이 바뀌지 않게).
  const evidence = timed("ai_evidence", () => suggestEvidence(aiArticle, pdfs, findings, priorCases));
  // 그림 숫자 읽기도 프로그램이 읽은 표(pdfs)만 쓰고 쪽 읽기 결과를 쓰지 않으므로 함께 시작한다(2026-12-02 속도: 뉴스1 122초 = 쪽 읽기 80초 + 그림 39초).
  // 그림 판정(applyImageReadings)은 지금처럼 아래에서 한다.
  const imageReading = timed("ai_images", () => readImagesWithAi(aiArticle, imageFiles, pdfs, surveyInfo));
  imageReading.catch(() => {});
  // 회색 숫자가 남았고 결과통계표에 못 읽은 쪽이 있으면, AI가 그 쪽을 읽고 프로그램이 위치를 확인한 칸으로 한 번 더 판정한다.
  // 처음 판정에서 회색이던 숫자가 그 칸과 값이 정확히 같을 때만 초록으로 바꾼다(다른 판정은 그대로).
  const pageRead = pdfs.statistics && statisticsFile ? await timed("aipages", () => addAiPageCells({
    statistics: pdfs.statistics, findings, articleText: article.text,
    render: pages => timed("aipages_render", async () => (await pdfExtractRaw(statisticsFile, { render: pages })).images),
    readPages: readTablePagesWithAi, cache: aiPageCache(statisticsFile),
    rerun: tableValues => reviewSources({ article, pdfs: { ...pdfs, statistics: { ...pdfs.statistics, table_values: tableValues } }, kind, siblings, wirelessPercentage }),
  }).catch(error => ({ state: "unavailable", reason: String(error.message || error), pages: [], cells: 0, adopted: 0 }))) : null;
  const ai = await timed("ai", async () => {
    const numericExamples = process.env.NESDC_AI_NUMBER_EVIDENCE === "1" && process.env.OPENAI_API_KEY ? verifiedNumericExamples() : [];
    // 저장된 정답지와 회색 % 수치를 대조한다(정답지가 없으면 건너뜀). D3(2026-12-03): 결과통계표가 있어도 _3으로 못 맞춘
    // 회색·연보라 숫자는 정답지와 대조한다(초록만, 다르면 회색). AI 칸 고르기와 동시에 묻고, 적용은 칸 고르기 뒤에 한다.
    const answerOpts = { withStatistics: Boolean(pdfs.statistics), statisticsCells: pdfs.statistics?.table_values || [] };
    const answer = answerSheets.length ? tagAnswerSheets(answerSheets) : null;
    // 작업별 시간(ai_*)도 남겨, 어느 AI 작업이 가장 오래 걸리는지 볼 수 있게 한다.
    // 후보자 경력 사실 확인(2026-12-06): 질문지에 '이름 현/전 경력' 보기가 있을 때만.
    const careerLines = findCareerLines(pdfs.questionnaire);
    const regText = (pdfs.registration?.pages || []).map(p => p.text).join(" ").replace(/\s+/g, " ");
    const careerContext = { surveyDate: [...new Set(regText.match(/\d{4}-\d{2}-\d{2}/g) || [])].slice(0, 2).join(" ~ "), // 앞 두 날짜(조사 기간). 세 번째는 최초 공표일
      region: /조사대상\s*(.{0,60}?)(?:에\s*거주|표본)/.exec(regText)?.[1]?.trim() || "" };
    const [suggestion, numeric, confirm, imageRead, answerPick, careerCheck] = await Promise.all([
      evidence, timed("ai_numeric", () => suggestNumericEvidence(aiArticle, findings, numericExamples)),
      timed("ai_confirm", () => confirmNumbersWithAi(aiArticle, findings, pdfs)), imageReading,
      answer ? timed("ai_answer", () => matchAnswerSheet(article, answerTargets(findings, answer.numbers, answerOpts), answer.tagged)) : null,
      careerLines.length ? timed("ai_career", () => checkCareersWithAi(careerLines, careerContext, { loadPage: loadCareerPage })).catch(error => ({ state: "unavailable", items: [], reason: String(error.message || error) })) : null,
    ]);
    if (careerCheck) suggestion.careerCheck = careerCheck;
    // 그림 숫자는 표의 칸과 값이 같을 때만 초록, 달라도 회색이다(빨강 금지).
    if (article.images?.length) {
      const checkedImages = applyImageReadings(article.images, imageRead.answers, pdfs, article.text, spans);
      findings.push(...checkedImages.findings);
      suggestion.imageCheck = { state: imageRead.state, model: imageRead.model, usage: imageRead.usage, reason: imageRead.reason, ...checkedImages.stats };
    }
    // AI가 고른 칸의 값이 기사 숫자와 같으면 초록(AI 확인). 다르면 회색, 단 프로그램이 줄·칸을 직접 확인한 경우만 빨강(D2).
    const checked = applyAiCellPicks(findings, confirm.picks, confirm.tables, article.text);
    suggestion.numberCheck = { state: confirm.state, model: confirm.model, asked: confirm.asked, failed: confirm.failed || 0,
      usage: confirm.usage, reason: confirm.reason, ...checked };
    // 다시 묻기(2026-12-06): mini가 고른 뒤에도 회색인 숫자만 gpt-5에게 한 번 더 묻는다. 초록만 만들고 빨강은 만들지 않는다.
    const rescue = confirm.state === "used" ? rescueModel(confirm.model) : null;
    if (rescue) {
      const again = await timed("ai_rescue", () => confirmNumbersWithAi(aiArticle, findings, pdfs, { model: rescue }));
      const rescued = again.state === "used" ? applyAiCellPicks(findings, again.picks, again.tables, article.text, { allowRed: false, rescue }) : null;
      suggestion.numberRescue = { state: again.state, model: rescue, asked: again.asked, failed: again.failed || 0, usage: again.usage, reason: again.reason, ...(rescued || {}) };
    }
    if (answer) {
      const answered = applyAnswerPicks(findings, answerPick.picks, answerSheets, answer.numbers, article.text, answerOpts);
      suggestion.answerCheck = { state: answerPick.state, model: answerPick.model, asked: answerPick.asked, failed: answerPick.failed || 0,
        usage: answerPick.usage, reason: answerPick.reason, sheets: answerSheets.length, withStatistics: answerOpts.withStatistics, ...answered };
    }
    if (numeric.length) {
      suggestion.suggestions.push(...numeric);
      suggestion.state = "used";
    }
    applyAiSuggestions(findings, suggestion, aiArticle, pdfs);
    if (pageRead) suggestion.pageRead = pageRead;
    return suggestion;
  });
  return { article, findings, ai };
}

// 검토 화면의 'AI 모델' 선택 칸 목록.
app.get("/api/models", (_req, res) => res.json({ default: defaultModel(), choices: MODEL_CHOICES, ai: Boolean(process.env.OPENAI_API_KEY) }));

// 검토 진행 상황(2026-11-27): 화면이 보낸 진행 번호로 지금 하고 있는 단계와 걸린 시간을 알려 준다(1초마다 물어봄).
const progress = new Map();
app.get("/api/progress/:id", (req, res) => {
  const entry = progress.get(req.params.id);
  res.set("Cache-Control", "no-store").json(entry ? { elapsed: Math.round((performance.now() - entry.started) / 1000), active: [...entry.active.keys()], preview: Boolean(entry.preview) } : { unknown: true });
});
// 먼저 보여 주기(2026-12-05): AI 확인 전 프로그램 판정. 저장 전이라 PDF·그림은 아래 previewFiles에서 내준다.
app.get("/api/progress/:id/preview", (req, res) => {
  const entry = progress.get(req.params.id);
  if (!entry?.preview) return res.sendStatus(404);
  res.set("Cache-Control", "no-store").json(entry.preview);
});
// 검토 번호 → 아직 저장 전인 PDF·그림(검토가 끝나 저장되거나 실패하면 지운다).
const previewFiles = new Map();

app.post("/api/reviews", async (req, res) => {
  const progressId = typeof req.body?.progressId === "string" && /^[\w-]{8,64}$/.test(req.body.progressId) ? req.body.progressId : null;
  const tracker = { started: performance.now(), active: new Map() };
  let previewIds = [];
  if (progressId) { if (progress.size > 200) progress.clear(); progress.set(progressId, tracker); }
  try {
    const { kind = "initial", url, files = {}, surveys: requested, wirelessPercentage: rawWireless, model: requestedModel, answer: answerInput } = req.body || {};
    const aiModel = pickModel(requestedModel);
    if (!["initial", "citation"].includes(kind)) throw new Error("검토 모드를 확인하세요.");
    const articleUrl = url ? safeUrl(url) : null;
    // 조사 1개는 기존 files 형식으로도 받는다. 결과통계표(_3)는 민감 자료라 받지 못할 수 있어 선택 입력이다(2026-11-23).
    const requestedSurveys = Array.isArray(requested) && requested.length ? requested
      : [{ registration: files.registration, questionnaire: files.questionnaire, statistics: files.statistics }];
    if (requestedSurveys.length > SURVEY_LIMITS.surveys) throw new Error(`조사는 한 번에 ${SURVEY_LIMITS.surveys}개까지 검토할 수 있습니다.`);
    const surveyFiles = requestedSurveys.map(survey => Object.fromEntries(PDF_ROLES.map(role => [role, uploaded(survey?.[role], role)])));
    if (surveyFiles.length === 1 && (!surveyFiles[0].registration || !surveyFiles[0].questionnaire)) throw new Error("등록현황·질문지 PDF 2개를 올려주세요. 결과통계표는 없어도 됩니다.");
    const fileProblems = surveyProblems(surveyFiles);
    if (fileProblems.length) throw new Error(fileProblems.join(" "));
    // 붙여 넣은 기사 본문이 있으면 주소로 접속하지 않고 그 글로 대조한다(2026-12-07, lib/pastedarticle.mjs).
    const pasted = pastedArticle(req.body?.articleText, articleUrl);
    const articleUploads = articleUrl || pasted ? {} : { articlePdf: uploaded(files.articlePdf, "articlePdf"), articleHtml: uploaded(files.articleHtml, "articleHtml") };
    if (!articleUrl && !pasted && !articleUploads.articlePdf && !articleUploads.articleHtml) throw new Error("기사 URL을 입력하거나 기사 본문을 붙여 넣어 주세요.");
    for (const survey of surveyFiles) for (const role of PDF_ROLES) if (survey[role] && !isPdf(survey[role])) throw new Error(`${role}: PDF 파일이 아닙니다.`);
    if (articleUploads.articlePdf && !isPdf(articleUploads.articlePdf)) throw new Error("articlePdf: PDF 파일이 아닙니다.");
    const totalBytes = [...surveyFiles.flatMap(survey => PDF_ROLES.map(role => survey[role])), ...Object.values(articleUploads)].reduce((sum, file) => sum + (file?.raw.length || 0), 0);
    if (surveyFiles.length > 1 && totalBytes > SURVEY_LIMITS.totalBytes) throw new Error("파일 합계가 45MB를 넘습니다. 조사를 나누어 검토해 주세요.");
    const wirelessPercentage = rawWireless === null || rawWireless === undefined || rawWireless === "" ? undefined : Number(rawWireless);
    // 단계별 시간(ms): 기사 수집과 PDF 추출은 동시에 진행한다(2026-11-22 속도 개선). 조사가 여럿이면 가장 오래 걸린 값을 쓴다.
    const started = performance.now();
    const timings = {};
    const timed = async (name, work) => {
      const t = performance.now();
      tracker.active.set(name, (tracker.active.get(name) || 0) + 1);
      try { return await work(); } finally {
        timings[name] = Math.max(timings[name] || 0, Math.round(performance.now() - t));
        const left = tracker.active.get(name) - 1;
        if (left > 0) tracker.active.set(name, left); else tracker.active.delete(name);
      }
    };
    const readArticle = async () => {
      if (pasted) return pasted;
      if (articleUrl) {
        let captured;
        try { captured = await captureUrl(articleUrl); }
        catch (error) { rememberFailedUrl(articleUrl, error.message); throw new Error(`${error.message} ${PASTE_HINT}`); }
        const length = captured.text.replace(/\s+/g, "").length;
        if (length < SHORT_ARTICLE) rememberFailedUrl(articleUrl, `본문이 ${length}자뿐이었습니다(본문을 제대로 못 읽었을 수 있음). 검토는 계속했습니다.`);
        return { ...captured, url: articleUrl, source: "url-copy" };
      }
      if (articleUploads.articlePdf) {
        const extracted = await pdfExtract(articleUploads.articlePdf);
        // 기사 PDF는 자르지 않는다: 쪽 정보(pages)와 글 위치가 함께 쓰이고, 인쇄본은 옆 칸 제목이 본문 사이에 끼기 쉽다.
        return { text: extracted.pages.map(p => p.text).join("\n"), title: articleUploads.articlePdf.name, source: "pdf", pages: extracted.pages };
      }
      return { text: await readSavedHtml(articleUploads.articleHtml.raw.toString("utf8")), title: articleUploads.articleHtml.name, source: "html" };
    };
    // 정답지(선택, 2026-11-26): 어느 조사의 정답지인지 분명할 때만 받는다 — 결과통계표(_3)가 없는 조사가 정확히 하나이거나,
    // 조사가 하나뿐일 때(D3 2026-12-03: _3이 있어도 _3에 없는 숫자를 정답지와 대조한다).
    const wantsAnswer = Boolean(answerInput && (answerInput.url || answerInput.images?.length));
    const withoutStats = surveyFiles.filter(survey => !survey.statistics).length;
    const answerSurvey = withoutStats === 1 ? surveyFiles.findIndex(survey => !survey.statistics) : surveyFiles.length === 1 ? 0 : -1;
    if (wantsAnswer && answerSurvey < 0) {
      throw new Error("한 기사에 조사가 여럿이면 정답지는 결과통계표(_3)가 없는 조사가 하나일 때만 넣을 수 있습니다. 조사를 하나씩 나누어 검토해 주세요.");
    }
    if (wantsAnswer && answerInput.url && articleUrl && safeUrl(answerInput.url) === articleUrl) throw new Error("정답지 주소가 검토할 기사 주소와 같습니다. 이미 확인한 다른 기사의 주소를 넣어 주세요.");
    const pdfJobs = surveyFiles.flatMap((survey, k) => PDF_ROLES.filter(role => survey[role]).map(role => ({ k, role, file: survey[role] })));
    const [article, extracted, answerBuilt] = await Promise.all([
      timed("article", readArticle),
      timed("pdf", () => mapLimit(pdfJobs, 3, job => pdfExtract(job.file))),
      wantsAnswer ? timed("answer", () => withModel(aiModel, () => answerFromInput(answerInput))) : null,
    ]);
    const surveyPdfs = surveyFiles.map(() => ({}));
    pdfJobs.forEach((job, n) => { surveyPdfs[job.k][job.role] = { ...extracted[n], name: job.file.name, sha256: job.file.sha256 }; });
    const profiles = surveyPdfs.map(pdfs => surveyProfile(pdfs));
    const registeredProblems = surveyProblems(surveyFiles, profiles.map(profile => profile.number));
    if (registeredProblems.length) throw new Error(registeredProblems.join(" "));
    // 그림 파일은 검토 폴더에 따로 저장하고, 검토 기록에는 위치·설명만 남긴다.
    const imageFiles = article.imageFiles || [];
    delete article.imageFiles;
    if (imageFiles.length) article.images = imageFiles.map(({ raw, aiRaw, ...meta }) => meta);
    article.captured_at = new Date().toISOString();
    const priorCases = verifiedPriorCases(article.text);
    if (answerBuilt && answerBuilt.sha === createHash("sha256").update(article.text).digest("hex")) throw new Error("정답지 내용이 검토할 기사와 같습니다. 이미 확인한 다른 기사를 넣어 주세요.");
    if (answerBuilt && !profiles[answerSurvey].number) throw new Error("등록현황에서 등록번호를 읽지 못해 정답지를 저장할 수 없습니다.");
    const answerSaved = answerBuilt ? saveAnswerSheet(profiles[answerSurvey].number, answerBuilt) : null;
    const sheetsFor = k => answerSheetsFor(profiles[k].number, article);
    // 화면에서 고른 AI 모델로 이 검토의 AI 단계(쪽 읽기·칸 고르기·그림 숫자·근거 찾기)를 모두 돌린다.
    // 검토 번호는 먼저 정한다: 미리 보여 준 화면이 같은 번호로 PDF를 열고, 최종 결과도 그 번호로 저장된다.
    const ids = surveyFiles.map(() => randomUUID());
    const fileMeta = k => Object.fromEntries([...PDF_ROLES.map(role => [role, surveyFiles[k][role]]), ...Object.entries(articleUploads)].filter(([, file]) => file).map(([role, file]) => [role, { name: file.name, sha256: file.sha256 }]));
    previewIds = ids;
    ids.forEach((id, k) => previewFiles.set(id, {
      files: Object.fromEntries([...PDF_ROLES.map(role => [role, surveyFiles[k][role]]), ...Object.entries(articleUploads)].filter(([, file]) => file).map(([role, file]) => [role, file.raw])),
      images: new Map(imageFiles.map(image => [String(image.index), image.raw])),
    }));
    // 조사가 여럿이면 첫 조사(검토 뒤 처음 열리는 탭)만 먼저 보여 준다.
    const onPreview = snapshot => {
      tracker.preview = { id: ids[0], preview: true, kind, article: snapshot.article, pdfs: surveyPdfs[0], findings: snapshot.findings,
        ai: { state: "pending", model: aiModel, suggestions: [] }, priorCases, created_at: article.captured_at, timings: {},
        registration_number: profiles[0].number, files: fileMeta(0) };
    };
    const reviewed = await withModel(aiModel, () => mapLimit(surveyPdfs, 2, (pdfs, k) => reviewOneSurvey({ baseArticle: article, imageFiles, pdfs, statisticsFile: surveyFiles[k].statistics, profile: profiles[k],
      siblings: profiles.filter((_, other) => other !== k), kind, wirelessPercentage, priorCases, timed, answerSheets: sheetsFor(k),
      onPreview: k === 0 && progressId ? onPreview : null })));
    // 조사마다 검토 기록을 따로 만들어 수정 의견·완료 표시·정확도를 그대로 쓴다. 묶음 정보로 탭을 만든다.
    const group = surveyFiles.length > 1 ? { id: randomUUID(), members: reviewed.map((review, k) => ({ id: ids[k],
      registration_number: profiles[k].number, method: profiles[k].modes.join("·"), sample: profiles[k].sample,
      agency: profiles[k].agency, requester: profiles[k].requester,
      hasStatistics: Boolean(surveyPdfs[k].statistics),
      issues: review.findings.filter(f => f.status === "수치 불일치" || f.status === "내용 불일치").length })) } : null;
    const results = reviewed.map((review, k) => ({ id: ids[k], kind, article: review.article, pdfs: surveyPdfs[k], findings: review.findings, ai: review.ai,
      priorCases, created_at: article.captured_at, timings, registration_number: profiles[k].number, ...(group ? { group } : {}),
      ...(sheetsFor(k).length ? { answerSheets: sheetsFor(k) } : {}),
      ...(answerSaved && k === answerSurvey ? { answerSaved: { ...sheetMeta(answerSaved), imageRead: answerBuilt.imageRead } } : {}),
      files: fileMeta(k) }));
    const tSave = performance.now();
    const articleHash = createHash("sha256").update(article.text).digest("hex");
    const reviewDirs = ids.map(id => join(dataDir, id));
    // 묶음은 전부 저장하거나 전부 취소한다(일부 탭만 남지 않게).
    try {
      await Promise.all(results.map(async (result, k) => {
        await mkdir(reviewDirs[k]);
        const saved = [...PDF_ROLES.map(role => [role, surveyFiles[k][role]]), ...Object.entries(articleUploads)].filter(([, file]) => file);
        await Promise.all(saved.map(([role, file]) => store.saveFile(join(reviewDirs[k], role), file.raw)));
        await Promise.all(imageFiles.map(image => store.saveFile(join(reviewDirs[k], `image-${image.index}`), image.raw)));
      }));
      timings.save = Math.round(performance.now() - tSave);
      timings.total = Math.round(performance.now() - started);
      const insert = db.prepare("INSERT INTO reviews (id, created_at, registration_number, article_url, article_sha256, kind, model, rule_version, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
      db.exec("BEGIN");
      try {
        for (const result of results) insert.run(result.id, result.created_at, result.registration_number, article.url || null, articleHash, kind, result.ai.model, RULE_VERSION, store.packResult(result));
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    } catch (error) {
      await Promise.all(reviewDirs.map(dir => rm(dir, { recursive: true, force: true }).catch(() => {})));
      throw error;
    }
    res.json(results[0]);
  } catch (error) { res.status(400).json({ error: error.message }); }
  finally {
    for (const id of previewIds) previewFiles.delete(id);
    delete tracker.preview;
    if (progressId) setTimeout(() => progress.delete(progressId), 60_000).unref();
  }
});

app.get("/api/failed-urls", (_req, res) => {
  res.json(db.prepare("SELECT id, created_at, url, reason FROM failed_urls ORDER BY id DESC LIMIT 300").all());
});
app.delete("/api/failed-urls", (_req, res) => {
  const info = db.prepare("DELETE FROM failed_urls").run();
  res.json({ deleted: info.changes });
});
app.get("/api/reviews", (_req, res) => {
  res.json(db.prepare("SELECT id, created_at, registration_number, article_url, kind, model FROM reviews ORDER BY created_at DESC LIMIT 100").all());
});
// 2026-12-06 전에 저장된 여러 조사 묶음에는 기관 이름이 없다. 열 때 각 조사의 등록현황에서 읽어 탭 이름에 채운다(저장 내용은 그대로).
function withMemberNames(result) {
  const members = result.group?.members;
  if (!members?.some(m => m.agency === undefined)) return result;
  const named = members.map(member => {
    if (member.agency !== undefined) return member;
    try {
      const pdfs = member.id === result.id ? result.pdfs : store.readResult(db.prepare("SELECT result_json FROM reviews WHERE id=?").get(member.id)?.result_json || "{}").pdfs;
      const { agency = null, requester = null } = pdfs ? surveyProfile(pdfs) : {};
      return { ...member, agency, requester };
    } catch { return member; }
  });
  return { ...result, group: { ...result.group, members: named } };
}
app.get("/api/reviews/:id", (req, res) => {
  const row = db.prepare("SELECT result_json, completed_at, missed_count FROM reviews WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "검토 이력이 없습니다." });
  res.json({ ...withMemberNames(store.readResult(row.result_json)), completed_at: row.completed_at || null, missed_count: row.missed_count || 0, feedback: db.prepare("SELECT * FROM feedback WHERE review_id=? ORDER BY created_at DESC").all(req.params.id),
    notes: reviewNotes(req.params.id) });
});
app.get("/api/reviews/:id/files/:role", async (req, res) => {
  if (!/^[0-9a-f-]{36}$/.test(req.params.id) || !["registration", "questionnaire", "statistics", "articlePdf"].includes(req.params.role)) return res.sendStatus(404);
  const pending = previewFiles.get(req.params.id)?.files[req.params.role];
  if (pending) return res.type("pdf").send(pending);
  if (!db.prepare("SELECT 1 FROM reviews WHERE id=?").get(req.params.id)) return res.sendStatus(404);
  try { res.type("pdf").send(await readFile(join(dataDir, req.params.id, req.params.role))); }
  catch { res.sendStatus(404); }
});
app.get("/api/reviews/:id/images/:index", async (req, res) => {
  if (!/^[0-9a-f-]{36}$/.test(req.params.id) || !/^[0-7]$/.test(req.params.index)) return res.sendStatus(404);
  const pending = previewFiles.get(req.params.id)?.images.get(req.params.index);
  if (!pending && !db.prepare("SELECT 1 FROM reviews WHERE id=?").get(req.params.id)) return res.sendStatus(404);
  try {
    const raw = pending || await readFile(join(dataDir, req.params.id, `image-${req.params.index}`));
    const type = imageType(raw);
    if (!type) return res.sendStatus(404);
    res.set("X-Content-Type-Options", "nosniff").type(type).send(raw);
  } catch { res.sendStatus(404); }
});
app.post("/api/reviews/:id/feedback", (req, res) => {
  const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(req.params.id);
  if (!row) return res.sendStatus(404);
  const result = store.readResult(row.result_json);
  const { finding_id, corrected_status, error_type, corrected_quote, note, verified, corrected_cell } = req.body || {};
  const original = result.findings.find(f => f.id === finding_id);
  if (!original || !["충족·일치", "누락 의심", "수치 불일치", "내용 불일치", "추가 확인 필요", "비해당", "추출 실패"].includes(corrected_status)) return res.status(400).json({ error: "수정 항목과 판정을 확인하세요." });
  const quote = String(corrected_quote || "").slice(0, 500);
  if (verified && (!quote || ![result.article.text, ...Object.values(result.pdfs).flatMap(pdf => pdf.pages.map(p => p.text))].some(text => text.includes(quote)))) return res.status(400).json({ error: "검증된 사례에는 원문에 실제로 있는 근거 구절이 필요합니다." });
  const wrongLocation = JSON.stringify({ article: original.article, pdf: original.pdf });
  let correctedLocation = null;
  if (corrected_cell) {
    const location = verified === true && verifiedNumericLocation(result, original, corrected_cell, corrected_status);
    if (!location) return res.status(400).json({ error: "근거 확인을 체크하고, 판정과 맞는 문항의 비율 셀을 선택하세요." });
    correctedLocation = JSON.stringify(location);
  } else if (quote) {
    const articleIndex = result.article.text.indexOf(quote);
    if (articleIndex >= 0) correctedLocation = JSON.stringify({ source: "article", start: articleIndex, end: articleIndex + quote.length });
    else for (const [role, pdf] of Object.entries(result.pdfs)) {
      const page = pdf.pages.find(p => p.text.includes(quote));
      if (page) { correctedLocation = JSON.stringify({ source: role, page: page.number }); break; }
    }
  }
  const item = { id: randomUUID(), review_id: req.params.id, finding_id, created_at: new Date().toISOString(), corrected_status,
    error_type: String(error_type || "").slice(0, 100), corrected_quote: quote, note: String(note || "").slice(0, 1000),
    verified: verified ? 1 : 0, wrong_location: wrongLocation, corrected_location: correctedLocation };
  db.prepare("INSERT INTO feedback (id, review_id, finding_id, created_at, corrected_status, error_type, corrected_quote, note, verified, wrong_location, corrected_location) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(...Object.values(item));
  res.json(item);
});

// 이미 검토한 기사를 정답지로 저장한다(담당자가 그 기사의 숫자를 확인했다는 뜻). 기사 그림은 AI가 글자로 옮긴다.
app.post("/api/reviews/:id/answer-sheet", async (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return res.sendStatus(404);
    const row = db.prepare("SELECT result_json, registration_number FROM reviews WHERE id=?").get(req.params.id);
    if (!row) return res.status(404).json({ error: "검토 이력이 없습니다." });
    if (!row.registration_number) return res.status(400).json({ error: "등록번호를 모르는 검토라 정답지로 저장할 수 없습니다." });
    const result = store.readResult(row.result_json);
    const sha = createHash("sha256").update(result.article.text || "").digest("hex");
    const existing = db.prepare("SELECT * FROM answer_sheets WHERE registration_number=? AND article_sha256=?").get(String(row.registration_number), sha);
    if (existing) return res.json({ sheet: sheetMeta(sheetRow(existing)), existed: true });
    const images = [];
    for (const image of result.article.images || []) {
      try {
        const raw = await readFile(join(dataDir, req.params.id, `image-${image.index}`));
        const type = imageType(raw);
        if (type) images.push({ label: `그림 ${image.index + 1}`, type, raw });
      } catch { /* 저장되지 않은 그림은 건너뛴다 */ }
    }
    const built = await withModel(pickModel(req.body?.model), () => answerParts({ text: result.article.text, images }));
    const sheet = saveAnswerSheet(row.registration_number, { ...built, source: "review", title: result.article.title || result.article.url || "검토한 기사",
      url: result.article.url || null, sha }, req.params.id);
    res.json({ sheet: { ...sheetMeta(sheet), imageRead: built.imageRead } });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.get("/api/answer-sheets", (req, res) => {
  const number = String(req.query.registration || "").slice(0, 40);
  if (!number) return res.status(400).json({ error: "등록번호가 필요합니다." });
  res.json(db.prepare("SELECT * FROM answer_sheets WHERE registration_number=? ORDER BY created_at DESC").all(number).map(row => sheetMeta(sheetRow(row))));
});
app.delete("/api/answer-sheets/:id", (req, res) => {
  const info = db.prepare("DELETE FROM answer_sheets WHERE id=?").run(String(req.params.id));
  if (!info.changes) return res.status(404).json({ error: "정답지가 없습니다." });
  res.json({ deleted: true });
});

app.post("/api/reviews/:id/complete", (req, res) => {
  if (!db.prepare("SELECT 1 FROM reviews WHERE id=?").get(req.params.id)) return res.sendStatus(404);
  const completedAt = req.body?.completed === false ? null : new Date().toISOString();
  const missed = Number(req.body?.missed_count ?? 0);
  if (!Number.isInteger(missed) || missed < 0 || missed > 1000) return res.status(400).json({ error: "표시 못한 개수는 0 이상의 정수로 적어 주세요." });
  db.prepare("UPDATE reviews SET completed_at=?, missed_count=? WHERE id=?").run(completedAt, completedAt ? missed : 0, req.params.id);
  res.json({ id: req.params.id, completed_at: completedAt, missed_count: completedAt ? missed : 0 });
});
const noteRow = row => ({ id: row.id, review_id: row.review_id, created_at: row.created_at, text: row.text, context: JSON.parse(row.context_json || "{}"),
  exported_at: row.exported_at || null, delivered_at: row.delivered_at || null });
function reviewNotes(id) { return db.prepare("SELECT * FROM notes WHERE review_id=? ORDER BY created_at DESC").all(id).map(noteRow); }
function noteCounts(agent = false) {
  const pending = agent ? "delivered_at IS NULL" : "exported_at IS NULL AND delivered_at IS NULL";
  return db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(" + pending + "), 0) AS fresh FROM notes").get();
}
app.post("/api/reviews/:id/notes", (req, res) => {
  const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "검토 이력이 없습니다." });
  try {
    const text = cleanNoteText(req.body?.text);
    const findingId = typeof req.body?.finding_id === "string" ? req.body.finding_id : null;
    const note = { id: randomUUID(), review_id: req.params.id, created_at: new Date().toISOString(), text,
      context: noteContext(store.readResult(row.result_json), findingId, req.body?.view), exported_at: null, delivered_at: null };
    db.prepare("INSERT INTO notes (id, review_id, created_at, text, context_json) VALUES (?, ?, ?, ?, ?)").run(note.id, note.review_id, note.created_at, note.text, JSON.stringify(note.context));
    res.json({ note, counts: noteCounts() });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.delete("/api/reviews/:id/notes/:noteId", (req, res) => {
  const done = db.prepare("DELETE FROM notes WHERE id=? AND review_id=?").run(req.params.noteId, req.params.id);
  if (!done.changes) return res.status(404).json({ error: "의견을 찾지 못했습니다." });
  res.json({ counts: noteCounts() });
});
app.get("/api/notes/counts", (req, res) => res.json(noteCounts(req.feedbackAgent)));
app.post("/api/feedback-bundle/received", (req, res) => {
  if (!req.feedbackAgent) return res.sendStatus(403);
  const ids = req.body?.note_ids;
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
    return res.status(400).json({ error: "의견 번호를 확인하세요." });
  }
  const mark = db.prepare("UPDATE notes SET delivered_at=? WHERE id=? AND delivered_at IS NULL");
  const receivedAt = new Date().toISOString();
  db.exec("BEGIN");
  try {
    for (const id of new Set(ids)) mark.run(receivedAt, id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.json({ ok: true });
});
// 의견 꾸러미 내려받기: scope "new"는 아직 안 내려받은 의견이 있는 사례만, "all"은 의견·담당자 수정이 있는 모든 사례.
// 같은 기사의 다른 조사(묶음)도 함께 넣어 기사 전체를 재현할 수 있게 한다.
const BUNDLE_FILE = { registration: "registration.pdf", questionnaire: "questionnaire.pdf", statistics: "statistics.pdf", articlePdf: "article.pdf", articleHtml: "article.html" };
async function reviewFiles(id) {
  const names = await readdir(join(dataDir, id)).catch(() => []);
  const files = [];
  for (const name of names.sort()) {
    const raw = await readFile(join(dataDir, id, name)).catch(() => null);
    if (!raw) continue;
    if (BUNDLE_FILE[name]) files.push({ name: BUNDLE_FILE[name], data: raw });
    else if (/^image-\d$/.test(name)) { const type = imageType(raw); if (type) files.push({ name: `${name}.${type.split("/")[1].replace("jpeg", "jpg")}`, data: raw }); }
  }
  return files;
}
app.post("/api/feedback-bundle", async (req, res) => {
  const scope = req.body?.scope === "all" && !req.feedbackAgent ? "all" : "new";
  const where = scope === "all" ? "" : req.feedbackAgent ? "WHERE delivered_at IS NULL"
    : "WHERE exported_at IS NULL AND delivered_at IS NULL";
  const notes = db.prepare("SELECT * FROM notes " + where + " ORDER BY created_at").all().map(noteRow);
  const corrections = db.prepare("SELECT * FROM feedback ORDER BY created_at").all();
  const ids = new Set(notes.map(n => n.review_id));
  if (scope === "all") for (const fix of corrections) ids.add(fix.review_id);
  if (!ids.size) return res.status(404).json({ error: scope === "new" ? "새로 쓴 의견이 없습니다." : "내려받을 의견이 없습니다." });
  const getReview = db.prepare("SELECT id, created_at, registration_number, article_url, model, completed_at, missed_count, result_json FROM reviews WHERE id=?");
  const rows = new Map();
  for (const id of ids) {
    const row = getReview.get(id);
    if (!row) continue;
    rows.set(id, row);
    for (const member of store.readResult(row.result_json, { withPdfs: false }).group?.members || []) if (!rows.has(member.id)) { const sib = getReview.get(member.id); if (sib) rows.set(member.id, sib); }
  }
  try {
    const cases = [];
    for (const row of rows.values()) {
      const { result_json, ...review } = row;
      const result = store.readResult(result_json);
      const siblings = (result.group?.members || []).filter(m => m.id !== review.id).map(m => rows.get(m.id)).filter(Boolean);
      cases.push({ review, result, siblings, notes: notes.filter(n => n.review_id === review.id),
        corrections: corrections.filter(c => c.review_id === review.id), files: await reviewFiles(review.id) });
    }
    const exportedAt = new Date().toISOString();
    const zip = makeZip(bundleEntries({ exportedAt, scope, cases }));
    if (!req.feedbackAgent) {
      const mark = db.prepare("UPDATE notes SET exported_at=COALESCE(exported_at, ?) WHERE id=?");
      // 수동 내려받기 상태는 자동 수집 여부와 별도로 기록한다.
      res.once("finish", () => { for (const note of notes) mark.run(exportedAt, note.id); });
    }
    const stamp = exportedAt.slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
    res.set("Content-Disposition", `attachment; filename="feedback-${stamp}.zip"`).type("application/zip").send(zip);
  } catch (error) { console.error("[feedback-bundle]", error); res.status(500).json({ error: "꾸러미를 만들지 못했습니다." }); }
});
app.get("/api/accuracy", (_req, res) => {
  const reviews = db.prepare("SELECT id, created_at, registration_number, article_url, completed_at, missed_count, result_json FROM reviews ORDER BY created_at DESC").all()
    .map(({ result_json, ...row }) => ({ ...row, result: store.readResult(result_json, { withPdfs: false }) }));
  res.json(computeAccuracy(reviews, db.prepare("SELECT review_id, finding_id, created_at, corrected_status, error_type, note FROM feedback").all()));
});

const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || "127.0.0.1";
app.listen(port, host, () => console.log(`검토 웹서비스: http://${host}:${port}`));
// 첫 검토가 브라우저 켜는 시간(수 초)을 기다리지 않도록 미리 켜 둔다. 실패해도 검토 때 다시 시도한다.
getBrowser().catch(error => console.error("[browser]", error.message));
// 이미 쌓인 기록의 중복 사본을 한 부로 합친다(기록은 지우지 않음). NESDC_COMPACT=0이면 하지 않는다.
if (process.env.NESDC_COMPACT !== "0") setTimeout(() => store.compact({ log: message => console.log(message) })
  .catch(error => console.error("[storage]", error.message)), 3000).unref();
