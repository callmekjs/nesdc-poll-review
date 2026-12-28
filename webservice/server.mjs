import "./lib/env.mjs";
import { sheetIndex, lookup as lookupSheet } from "./lib/sheetindex.mjs";
import express from "express";
import { launchBrowser } from "./lib/browser.mjs";
import { assertPublicUrl, guardedGoto } from "./lib/urlguard.mjs";
import { findCareerLines, readBodyLimited } from "./lib/careers.mjs";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, readFile, readdir, rm, statfs } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { checkArticleUrl, DEFAULT_CHECKLISTS } from "./lib/highlight.mjs";
import { NOISE_SELECTORS, bodyLooksWrong, readArticleInPage, trimArticleHead, trimArticleTail } from "./lib/articletext.mjs";
import { reviewSources, applyAiSuggestions } from "./lib/review.mjs";
import { computeAccuracy } from "./lib/accuracy.mjs";
import { suggestEvidence, suggestNumericEvidence, confirmNumbersWithAi, pairInitialWithAi, recheckMissingWithAi, groundedArticleQuote, rescueModel, checkCareersWithAi, readImagesWithAi, readTablePagesWithAi, PAGE_READ_VERSION,
  MODEL_CHOICES, defaultModel, currentModel, pickModel, withModel, fetchResponses } from "./lib/ai.mjs";
import { articleKey, articleTime, registrationFacts, findArticlesWithAi, findInitialWithAi, findArticlesWithNaver, mergeArticles, naverReady, guessKind, sameSurveyHints, topicsOf, articleType, autoStrict, inArea, localOther, AUTO_LIMIT } from "./lib/automode.mjs";
import { addAiPageCells } from "./lib/aipages.mjs";
import { applyAiCellPicks } from "./lib/aicells.mjs";
import { labelGrayCauses } from "./lib/graycause.mjs";
import { greenNamedCells } from "./lib/namedcells.mjs";
import { greenGaps } from "./lib/gapgreens.mjs";
import { greenGroupCells } from "./lib/groupcells.mjs";
import { guardForeignBlocks } from "./lib/foreignblock.mjs";
import { matchInitialByRule, maskedCandidates, applyInitialPicks, markUnmatched, initialSummary } from "./lib/initialcompare.mjs";
import { redOff, redNumberTargets, redMissingTargets, applyRedNumberPicks, applyRedMissingAnswers } from "./lib/aired.mjs";
import { applyImageReadings, markSiblingImageValues, imagesToRescue, mergeImageRescue } from "./lib/aiimages.mjs";
import { IMAGE_LIMITS, collectArticleImages, enlargeForAi, imageType, loadImagesInPage, watchImageResponses } from "./lib/articleimages.mjs";
import { verifiedNumericLocation } from "./lib/numeric_examples.mjs";
import { createLogin, passwordProblem } from "./lib/auth.mjs";
import { feedbackAgent } from "./lib/feedbacktoken.mjs";
import { aiCostItems, createAiLedger } from "./lib/aibudget.mjs";
import { createErrorLog, aiProblems } from "./lib/errorlog.mjs";
import { createActivityStore } from "./lib/activity.mjs";
import { surveyProfile, surveySpans } from "./lib/surveys.mjs";
import { SURVEY_LIMITS, surveyProblems } from "./public/surveygroups.mjs";
import { noteContext, cleanNoteText, bundleEntries } from "./lib/feedbackbundle.mjs";
import { pdfHealth, recordHealthNote } from "./lib/pdfhealth.mjs";
import { makeZip } from "./lib/zip.mjs";
import { createStore } from "./lib/storage.mjs";
import { pruneOldReviews } from "./lib/retention.mjs";
import { pastedArticle, PASTE_HINT } from "./lib/pastedarticle.mjs";
import { sheetRow, checkSheetRow, sheetCounts, sheetUrlKey } from "./lib/sheetrow.mjs";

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
// 서버 오류 기록장(2026-12-28, lib/errorlog.mjs): 오류를 화면에 찍고 /data/errors.json에도 남긴다. 아침 점검(scripts/health-check.mjs)이 읽는다.
const errorLog = createErrorLog(join(dataDir, "errors.json"));
const logError = (where, error, extra) => errorLog.add(where, error, extra);
// 요청 처리 실패: 화면에는 전과 같은 오류 문구(400)를 주고, 기록장에는 어느 주소에서 실패했는지 남긴다.
const failRequest = (req, res, error, status = 400) => { logError(`${req.method} ${req.route?.path || req.path}`, error, req.params?.id ? { review: req.params.id } : null); res.status(status).json({ error: error.message }); };
// 처리하지 못한 오류도 남긴다. 약속(Promise) 실패는 기록만 하고 서버를 계속 돌린다. 그 밖의 예상 못 한 오류는 기록한 뒤 전처럼 서버를 끝내 Railway가 다시 켜게 한다.
process.on("unhandledRejection", error => logError("unhandled-rejection", error));
process.on("uncaughtException", error => { logError("uncaught-exception", error); errorLog.flush().finally(() => process.exit(1)); });
// 담당자 행동 기록(2026-12-08): 화면에 보이지 않고 Claude가 의견 전용 열쇠로 읽는다. 7일 지난 기록은 시작 때와 하루 한 번 지운다.
// 저장 공간이 꽉 찬 채로 켜지면 아래의 기록 쓰기에서 멈춘다(2026-12-16 배포 직후 502). 그래서 7일 지난 자료 정리(파일부터 지움)를
// 무엇보다 먼저 한다. 실패해도 서버는 켠다.
// 시험(NODE_ENV=test)은 옛 날짜 시험 자료를 쓰므로 따로 정하지 않으면 정리하지 않는다.
const RETAIN_DAYS = process.env.NESDC_RETAIN_DAYS === undefined || process.env.NESDC_RETAIN_DAYS === "" ? (process.env.NODE_ENV === "test" ? 0 : 7) : Number(process.env.NESDC_RETAIN_DAYS);
// 기사 그림은 3일만 둔다(2026-12-18 담당자 결정: 저장 공간이 하루 약 40MB씩 줄어 이틀 안에 꽉 찰 상황). 끄려면 NESDC_IMAGE_RETAIN_DAYS=0.
const IMAGE_RETAIN_DAYS = process.env.NESDC_IMAGE_RETAIN_DAYS === undefined || process.env.NESDC_IMAGE_RETAIN_DAYS === "" ? (process.env.NODE_ENV === "test" ? 0 : 3) : Number(process.env.NESDC_IMAGE_RETAIN_DAYS);
const retain = () => pruneOldReviews({ db, dataDir, days: RETAIN_DAYS, imageDays: IMAGE_RETAIN_DAYS, log: message => console.log(message) })
  .catch(error => logError("retention", error));
await retain();
const activity = createActivityStore(db);
try { activity.prune(); } catch (error) { logError("activity", error); }
setInterval(() => { try { activity.prune(); } catch (error) { logError("activity", error); } }, 86400_000).unref();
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
  catch (error) { logError("failed-urls", error); }
}
// 정답지 표(2026-11-26~12-07): 정답지 기능은 2026-12-07 담당자 결정으로 없앴다("AI가 못 읽으면 기사 본문 붙여넣기").
// 예전에 저장한 정답지는 지우지 않고 표만 남겨 둔다(더 이상 검토에 쓰지 않음).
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
// 네이버 상태(2026-12-14): 로그인 없이 웹 서버의 네이버 키가 쓰이는지 확인하려고 상태 확인 주소 머리말에 됨·안 됨만 적는다.
// 키 값은 절대 내보내지 않는다. 이름에 NAVER가 든 설정 '이름'만(오타 확인용), 마지막 검색 결과(건수·HTTP 번호)만.
let lastNaver = "not_run";
const naverHealth = () => {
  const names = Object.keys(process.env).filter(k => /naver/i.test(k)).map(k => k.replace(/[^\x21-\x7e]/g, "?")).sort().join(",") || "none";
  return `key=${naverReady() ? "yes" : "no"}; names=${names}; last=${lastNaver}`;
};
// 저장 공간(2026-12-16 ENOSPC): 남은 MB·전체 MB만 머리말에 적어 로그인 없이 확인한다. 1분마다 잰다.
let diskHealth = "unknown";
const measureDisk = () => statfs(dataDir).then(d => { diskHealth = `free=${Math.round(d.bavail * d.bsize / 1e6)}MB; total=${Math.round(d.blocks * d.bsize / 1e6)}MB`; }).catch(() => {});
measureDisk(); setInterval(measureDisk, 60_000).unref();
app.get("/healthz", (_req, res) => res.set({
  "X-NESDC-Disk": diskHealth,
  "X-NESDC-Naver": naverHealth(),
  "X-NESDC-Rule-Version": RULE_VERSION,
  "X-NESDC-Revision": process.env.RAILWAY_GIT_COMMIT_SHA || RULE_VERSION,
  "Cache-Control": "no-store",
}).type("text/plain").send("ok"));
// 배포 서비스(Railway 등)의 프록시 뒤에서 실제 접속 주소를 알기 위함(로그인 실패 횟수 제한에 사용).
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
// 보안 머리말(2026-12-28, 친구 점검표 R-07): 다른 사이트가 우리 화면을 몰래 틀 안에 넣지 못하게(frame-ancestors),
// 파일 종류를 브라우저가 멋대로 짐작하지 않게(nosniff), 기사 원본을 열 때 우리 주소를 남기지 않게(Referrer-Policy).
// 화면 코드가 페이지 안 스크립트를 쓰므로 스크립트 제한(script-src)은 걸지 않는다. 기사 원본 틀(iframe)은 남의 사이트를 '우리가' 넣는 것이라 그대로 된다.
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN", "Content-Security-Policy": "frame-ancestors 'self'", "Referrer-Policy": "no-referrer" });
  if (process.env.NODE_ENV === "production") res.set("Strict-Transport-Security", "max-age=15552000");
  next();
});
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
// 화면이 열린 뒤 새 버전이 배포됐는지 알기 위한 버전 값(2026-12-08 담당자: 배포 뒤 예전 화면으로 검토해 그림 결과가 안 보임).
app.get("/api/version", (_req, res) => res.set("Cache-Control", "no-store").json({ revision: process.env.RAILWAY_GIT_COMMIT_SHA || RULE_VERSION }));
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
    await writeFile(cacheFile, JSON.stringify(result)).catch(error => logError("extract-cache", error));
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
  } catch (error) { logError("saved-html", error); }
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
    logError("goto-retry", first, { url });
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
    const readMeta = () => page.evaluate(() => ({ title: document.title || "",
      ogTitle: document.querySelector('meta[property="og:title"]')?.content || "",
      outlet: document.querySelector('meta[property="og:site_name"]')?.content || "",
      published_at: document.querySelector('meta[property="article:published_time"]')?.content || "" }));
    let meta = await readMeta();
    // 본문 대신 메뉴·기사 목록을 읽었으면(2026-12-18 허프포스트 '인기기사', lib/articletext.mjs bodyLooksWrong) 본문이 그려질 때까지
    // 잠깐 기다려 한 번 더 읽는다. 그래도 아니면 엉뚱한 글로 검토하지 않고 붙여넣기를 안내한다.
    const wrongBody = (r, m) => bodyLooksWrong(trimArticleTail(trimArticleHead(r.text, [m.ogTitle, m.title]).text).text, m.ogTitle || m.title, m.outlet);
    if (wrongBody(read, meta)) {
      await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(2500);
      await page.evaluate(loadImagesInPage, 2500).catch(() => {});
      read = await page.evaluate(readArticleInPage, { selectors: ARTICLE_SELECTORS, noise: NOISE_SELECTORS, images: IMAGE_LIMITS });
      meta = await readMeta();
      if (wrongBody(read, meta)) throw new Error("기사 본문 대신 사이트의 메뉴·다른 기사 목록을 읽었습니다(본문이 늦게 뜨는 사이트일 수 있음).");
    }
    // 기사 제목 위의 메뉴 글은 잘라 내고(2026-11-29 TV조선), 기사 끝 뒤의 AI 해설·추천기사도 잘라 낸다(2026-11-27 매경 17380).
    // 잘린 부분의 그림은 빼고, 남은 그림 위치는 앞에서 자른 만큼 당긴다.
    const head = trimArticleHead(read.text, [meta.ogTitle, meta.title]);
    const { text } = trimArticleTail(head.text);
    const shift = head.cutAt || 0;
    const foundImages = read.images.filter(image => image.offset >= shift && image.offset - shift <= text.length)
      .map(image => ({ ...image, offset: image.offset - shift }));
    if (!text) throw new Error("기사 본문을 읽지 못했습니다. 저장한 기사 PDF 또는 HTML로 검토하세요.");
    const imageFiles = await collectArticleImages(foundImages, imageResponses).catch(error => { logError("article-images", error, { url }); return Object.assign([], { missed: foundImages.length }); });
    // 그림 확대는 그림마다 따로 빈 페이지에서 하므로 동시에 한다(2026-11-27 속도).
    await Promise.all(imageFiles.map(async file => { file.aiRaw = await enlargeForAi(context, file); }));
    return { text, imageFiles, title: meta.title, outlet: meta.outlet, published_at: meta.published_at, ...(imageFiles.missed ? { imagesMissed: imageFiles.missed } : {}) };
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
    logError("career-page", error, { url });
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

app.get("/api/checklists", (_req, res) => res.json(DEFAULT_CHECKLISTS));
app.post("/api/check", async (req, res) => {
  try {
    const { url, kind, wirelessPercentage, tableValues } = req.body || {};
    if (!url || !["initial", "citation", undefined].includes(kind)) return res.status(400).json({ error: "기사 URL과 검토 모드를 확인하세요." });
    res.json(await checkArticleUrl({ url: safeUrl(url), kind: kind || "initial", wirelessPercentage, tableValues: tableValues || [] }));
  } catch (error) { failRequest(req, res, error); }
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

// 조사별 검토를 동시에 몇 개 돌릴지(2026-12-24 담당자 결정 3→6). AI에게 묻는 양은 같고 기다리는 시간만 준다.
// 너무 크면 OpenAI가 한꺼번에 몰린 요청을 거절할 수 있어 6으로 둔다. 바꾸려면 NESDC_SURVEY_LANES.
const SURVEY_LANES = Math.max(1, Number(process.env.NESDC_SURVEY_LANES) || 6);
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

// AI 비용 장부·하루 상한(2026-12-28, lib/aibudget.mjs). 장부는 /data에 두어 서버를 다시 켜도 이어진다.
const aiLedger = createAiLedger(join(dataDir, "ai-ledger.json"));
const recordAiCost = (results, kind) => {
  try {
    const items = results.flatMap(r => [...aiCostItems(r.ai), ...aiCostItems(r.initialArticle, r.ai?.model, "initial")]);
    return aiLedger.record(items, kind);
  } catch (error) { logError("ai-ledger", error); return 0; }
};
const budgetNote = hit => `오늘 AI 비용이 하루 상한(${hit.limitUsd}달러, 지금까지 약 ${hit.spentUsd}달러)에 닿아 AI 확인 없이 규칙만 검토했습니다. 한국 시간 0시에 풀립니다.`;

// 경력 확인 답 저장소(2026-12-28, lib/ai.mjs careerCacheKey): 숫자 칸 답처럼 PDF 읽기 임시 사본 폴더에 둔다(7일 안 쓰면 정리). 끄려면 NESDC_AI_CAREER_CACHE=0.
const careerCache = process.env.NESDC_AI_CAREER_CACHE === "0" ? null : {
  get: async key => JSON.parse(await readFile(join(extractCacheDir, `career-${key}.json`), "utf8")),
  set: async (key, answer) => { await mkdir(extractCacheDir, { recursive: true }); await writeFile(join(extractCacheDir, `career-${key}.json`), JSON.stringify(answer)); },
};

// AI 숫자 칸 고르기 답 저장소(2026-12-18, lib/ai.mjs confirmTaskKey): 같은 질문이면 저장한 답을 다시 쓴다(결과 일정·비용 절약).
// PDF 읽기 임시 사본과 같은 곳에 두어 7일 동안 쓰지 않으면 정리된다(lib/retention.mjs). 끄려면 NESDC_AI_CONFIRM_CACHE=0.
const confirmCache = process.env.NESDC_AI_CONFIRM_CACHE === "0" ? null : {
  get: async key => JSON.parse(await readFile(join(extractCacheDir, `confirm-${key}.json`), "utf8")),
  set: async (key, answer) => { await mkdir(extractCacheDir, { recursive: true }); await writeFile(join(extractCacheDir, `confirm-${key}.json`), JSON.stringify(answer)); },
};

async function reviewOneSurvey({ baseArticle, imageFiles, pdfs, statisticsFile, profile, siblings, kind, wirelessPercentage, priorCases, timed, onPreview = null, useAi = true, initial = null }) {
  const article = { ...baseArticle, ...(baseArticle.images ? { images: structuredClone(baseArticle.images) } : {}) };
  const spans = surveySpans(article.text, profile, siblings);
  const aiArticle = { ...article, text: spans.ownText };
  // 숫자 칸 고르기(확인·다시 묻기·빨강 다시 읽기)에는 섞인 문단도 남긴 글을 보낸다(lib/surveys.mjs askText).
  const askArticle = { ...article, text: spans.askText ?? spans.ownText };
  const surveyInfo = spans.active ? {
    own: { method: profile.modes.join("·"), sample: profile.sample },
    others: spans.others.map(other => ({ method: other.modes.join("·"), sample: other.sample })),
  } : null;
  const findings = await timed("compare", () => reviewSources({ article, pdfs, kind, siblings, wirelessPercentage }));
  // 이름으로 찾은 칸(2026-12-17, lib/namedcells.mjs): 줄·칸 이름이 숫자 바로 앞에 있고 값이 정확히 같은 칸이 하나뿐이면 초록(빨강 없음).
  // AI보다 먼저 돌려 AI에게 묻는 숫자를 줄인다(토큰 절약).
  greenNamedCells(findings, pdfs.statistics, article.text);
  greenGaps(findings, article.text);
  greenGroupCells(findings, pdfs.statistics, article.text);
  // 먼저 보여 주기(2026-12-05 속도): AI를 기다리지 않고 프로그램 판정을 바로 화면에 보낸다. 아래 AI 단계가 findings를
  // 고치므로 지금 모습을 복사해 넘긴다(최종 결과에는 영향 없음).
  if (onPreview) { try { onPreview(structuredClone({ article, findings })); } catch (error) { logError("preview", error); } }
  // 자동 모드 비용 줄이기(2026-12-13 담당자 결정): 많은 기사를 한꺼번에 볼 때는 규칙 판정만 하고 AI(근거 찾기·칸 고르기·그림·쪽 읽기)는
  // 담당자가 [AI 확인]을 누른 기사에만 돌린다(POST /api/reviews/:id/ai). 빨강은 원래 규칙이 정하므로 그대로이고, AI 초록만 나중에 붙는다.
  // 최초 공표 기사와 비교(2026-12-16) 1단계는 규칙만 검토에서도 한다(무료).
  const initialLeft = compareInitialRules(findings, article.text, initial);
  // 회색 원인 이름표(2026-12-17, lib/graycause.mjs): 판정은 바꾸지 않고, 회색 숫자마다 막힌 단계·이유만 붙인다.
  if (!useAi) {
    guardForeignBlocks(findings, article.text, pdfs);
    labelGrayCauses(findings, { statistics: pdfs.statistics, articleText: article.text, aiUsed: false });
    return { article, findings, ai: { state: "skipped", reason: "rules_only", model: null, suggestions: [] }, initialArticle: finishInitial(findings, initial, initialLeft, null) };
  }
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
  const initialEarlyRef = {};
  const ai = await timed("ai", async () => {
    const numericExamples = process.env.NESDC_AI_NUMBER_EVIDENCE === "1" && process.env.OPENAI_API_KEY ? verifiedNumericExamples() : [];
    // 작업별 시간(ai_*)도 남겨, 어느 AI 작업이 가장 오래 걸리는지 볼 수 있게 한다.
    // 후보자 경력 사실 확인(2026-12-06): 질문지에 '이름 현/전 경력' 보기가 있을 때만.
    const careerLines = findCareerLines(pdfs.questionnaire);
    const regText = (pdfs.registration?.pages || []).map(p => p.text).join(" ").replace(/\s+/g, " ");
    const careerContext = { surveyDate: [...new Set(regText.match(/\d{4}-\d{2}-\d{2}/g) || [])].slice(0, 2).join(" ~ "), // 앞 두 날짜(조사 기간). 세 번째는 최초 공표일
      region: /조사대상\s*(.{0,60}?)(?:에\s*거주|표본)/.exec(regText)?.[1]?.trim() || "" };
    // 빨강 다시 읽기(2026-12-16 담당자, lib/aired.mjs): 규칙이 낸 빨강(숫자·누락 의심)을 AI가 다시 읽는다. 다른 AI 작업과 함께 묻는다.
    // 빨강을 회색으로 낮추기만 한다(초록·빨강을 새로 만들지 않음). 끄려면 NESDC_AI_RED_RECHECK=0.
    const redNumbers = redOff() ? [] : redNumberTargets(findings), redMissing = redOff() ? [] : redMissingTargets(findings);
    const redNumberAsk = redNumbers.length ? timed("ai_red_numbers", () => confirmNumbersWithAi(askArticle, findings, pdfs, { targets: redNumbers, cache: confirmCache })) : null;
    const redMissingAsk = redMissing.length ? timed("ai_red_missing", () => recheckMissingWithAi(aiArticle, redMissing)) : null;
    const [suggestion, numeric, confirm, imageRead, careerCheck] = await Promise.all([
      evidence, timed("ai_numeric", () => suggestNumericEvidence(aiArticle, findings, numericExamples)),
      timed("ai_confirm", () => confirmNumbersWithAi(askArticle, findings, pdfs, { cache: confirmCache })), imageReading,
      careerLines.length ? timed("ai_career", () => checkCareersWithAi(careerLines, careerContext, { loadPage: loadCareerPage, cache: careerCache })).catch(error => ({ state: "unavailable", items: [], reason: String(error.message || error) })) : null,
    ]);
    if (careerCheck) suggestion.careerCheck = careerCheck;
    // 결과통계표가 없으면 AI 칸 고르기가 돌지 않으므로 최초 공표 짝 고르기를 바로 시작한다(아래에서 기다림). 있으면 칸 고르기 뒤 남은 회색만.
    initialEarlyRef.promise = initial?.text && !pdfs.statistics ? compareInitialAi(findings, article.text, initial, initialLeft, timed).catch(error => ({ state: "unavailable", reason: String(error.message || error) })) : null;
    // 그림 숫자는 표의 칸과 값이 같을 때만 초록, 달라도 회색이다(빨강 금지).
    if (article.images?.length) {
      const checkedImages = applyImageReadings(article.images, imageRead.answers, pdfs, article.text, spans);
      findings.push(...checkedImages.findings);
      suggestion.imageCheck = { state: imageRead.state, model: imageRead.model, usage: imageRead.usage, reason: imageRead.reason, ...checkedImages.stats };
    }
    // 그림 다시 읽기(2026-12-08): 회색 그림 숫자가 남은 그림만 gpt-5로 다시 읽어, 초록이 된 숫자만 받아들인다(아래 숫자 다시 묻기와 동시에).
    const imageRescueModel = article.images?.length && imageRead.state === "used" ? rescueModel(imageRead.model) : null;
    const rescueImages = imageRescueModel ? imagesToRescue(findings) : new Set();
    const imageRescue = rescueImages.size ? timed("ai_image_rescue", async () => {
      const again = await readImagesWithAi(aiArticle, imageFiles, pdfs, surveyInfo, { model: imageRescueModel, only: rescueImages });
      if (again.state !== "used") return { state: again.state, model: imageRescueModel, images: rescueImages.size, adopted: 0, reason: again.reason, usage: again.usage };
      const copies = article.images.filter(image => rescueImages.has(image.index)).map(image => ({ ...image }));
      const reread = applyImageReadings(copies, again.answers, pdfs, article.text, spans);
      return { state: "used", model: imageRescueModel, images: rescueImages.size, usage: again.usage, rescued: reread.findings };
    }).catch(error => ({ state: "unavailable", model: imageRescueModel, images: rescueImages.size, adopted: 0, reason: String(error.message || error) })) : null;
    // AI가 고른 칸의 값이 기사 숫자와 같으면 초록(AI 확인). 다르면 회색, 단 프로그램이 줄·칸을 직접 확인한 경우만 빨강(D2).
    // 이번 조사 기관 이름(2026-12-22): AI가 '다른 조사 값'이라 답한 숫자를 연보라로 바꿀 때, 가장 가까운 기관 이름이 이번 조사 것이 아닌지 본다.
    const ownProfile = surveyProfile(pdfs);
    const ownNames = [...(ownProfile.names || []), ownProfile.agency].filter(Boolean);
    const checked = applyAiCellPicks(findings, confirm.picks, confirm.tables, article.text, { ownNames });
    suggestion.numberCheck = { state: confirm.state, model: confirm.model, asked: confirm.asked, cached: confirm.cached || 0, failed: confirm.failed || 0,
      usage: confirm.usage, reason: confirm.reason, ...checked };
    if (redNumberAsk || redMissingAsk) {
      const [rn, rm] = await Promise.all([redNumberAsk?.catch(error => ({ state: "unavailable", reason: String(error.message || error) })), redMissingAsk?.catch(error => ({ state: "unavailable", reason: String(error.message || error) }))]);
      suggestion.redCheck = {
        numbers: rn ? { state: rn.state, model: rn.model, usage: rn.usage, reason: rn.reason, ...(rn.state === "used" ? applyRedNumberPicks(findings, rn.picks, rn.tables) : {}) } : null,
        missing: rm ? { state: rm.state, model: rm.model, usage: rm.usage, reason: rm.reason, ...(rm.state === "used" ? applyRedMissingAnswers(findings, rm.answers, aiArticle.text, groundedArticleQuote) : {}) } : null,
      };
    }
    // 다시 묻기(2026-12-06): mini가 고른 뒤에도 회색인 숫자만 gpt-5에게 한 번 더 묻는다. 초록만 만들고 빨강은 만들지 않는다.
    const rescue = confirm.state === "used" ? rescueModel(confirm.model) : null;
    if (rescue) {
      const again = await timed("ai_rescue", () => confirmNumbersWithAi(askArticle, findings, pdfs, { model: rescue, cache: confirmCache }));
      const rescued = again.state === "used" ? applyAiCellPicks(findings, again.picks, again.tables, article.text, { allowRed: false, rescue, ownNames }) : null;
      suggestion.numberRescue = { state: again.state, model: rescue, asked: again.asked, cached: again.cached || 0, failed: again.failed || 0, usage: again.usage, reason: again.reason, ...(rescued || {}) };
    }
    if (imageRescue) {
      const { rescued, ...info } = await imageRescue;
      suggestion.imageRescue = { ...info, adopted: rescued ? mergeImageRescue(findings, rescued, info.model) : 0 };
      if (suggestion.imageCheck && suggestion.imageRescue.adopted) suggestion.imageCheck.confirmed = (suggestion.imageCheck.confirmed || 0) + suggestion.imageRescue.adopted;
    }
    if (numeric.length) {
      suggestion.suggestions.push(...numeric);
      suggestion.state = "used";
    }
    applyAiSuggestions(findings, suggestion, aiArticle, pdfs);
    if (pageRead) suggestion.pageRead = pageRead;
    return suggestion;
  });
  const initialCheck = initial?.text ? await (async () => { try { return pdfs.statistics ? await compareInitialAi(findings, article.text, initial, initialLeft, timed) : await (initialEarlyRef.promise || null); } catch (error) { return { state: "unavailable", reason: String(error.message || error) }; } })() : null;
  // AI 쪽 읽기로 결과표 칸이 늘었으면 한 번 더(남은 회색만).
  if (pageRead?.cells) greenNamedCells(findings, pdfs.statistics, article.text);
  // 격차(%p) 마지막 확인(lib/gapgreens.mjs): 확인이 다 끝난 뒤 초록인 두 숫자의 차이와 정확히 같을 때만 초록.
  greenGaps(findings, article.text);
  greenGroupCells(findings, pdfs.statistics, article.text);
  // 다른 조사·지난 회차를 설명하는 괄호 속 숫자(lib/foreignblock.mjs): AI까지 끝난 뒤 초록·빨강을 거둬 연보라로(2026-12-23 QA).
  guardForeignBlocks(findings, article.text, pdfs);
  labelGrayCauses(findings, { statistics: pdfs.statistics, articleText: article.text, aiUsed: ai?.numberCheck?.state === "used" });
  return { article, findings, ai, initialArticle: finishInitial(findings, initial, initialLeft, initialCheck) };
}

// 검토 화면의 'AI 모델' 선택 칸 목록.
app.get("/api/models", (_req, res) => res.json({ default: defaultModel(), choices: MODEL_CHOICES, ai: Boolean(process.env.OPENAI_API_KEY) }));

// 검토 진행 상황(2026-11-27): 화면이 보낸 진행 번호로 지금 하고 있는 단계와 걸린 시간을 알려 준다(1초마다 물어봄).
const progress = new Map();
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
    lastNaver = naver.state === "used" ? `used(raw ${naver.raw}, kept ${naver.articles.length})` : naver.state === "no_key" ? "no_key"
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
    for (const row of db.prepare("SELECT id, created_at, article_url FROM reviews WHERE registration_number=? AND article_url IS NOT NULL ORDER BY created_at DESC").all(number)) {
      const key = sameUrl(row.article_url);
      if (wanted.has(key) && !found[key]) found[key] = { id: row.id, created_at: row.created_at };
    }
  }
  res.json({ reviewed: found });
});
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
    const { kind = "initial", url, files = {}, surveys: requested, wirelessPercentage: rawWireless, model: requestedModel } = req.body || {};
    // 하루 상한(lib/aibudget.mjs): 넘었으면 규칙만 검토(자동 모드처럼 [AI 확인]으로 나중에 이어 할 수 있음).
    const budgetHit = req.body?.ai !== false && process.env.OPENAI_API_KEY ? aiLedger.overLimit() : null;
    const useAi = req.body?.ai !== false && !budgetHit;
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
    // 자동 모드가 내려받은 PDF 기사는 원래 주소를 기록에만 남긴다(다시 돌릴 때 이미 검토한 기사로 알아보려고, 12-14).
    const pdfSource = /^https?:\/\//i.test(String(req.body?.sourceUrl || "")) ? String(req.body.sourceUrl).slice(0, 2000) : null;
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
    const pdfJobs = surveyFiles.flatMap((survey, k) => PDF_ROLES.filter(role => survey[role]).map(role => ({ k, role, file: survey[role] })));
    // 최초 공표 기사 주소(2026-12-16): initialUrls는 조사마다(자동 모드), initialUrl은 모든 조사에 같은 주소(반자동 칸). 이 기사 자신이면 비교하지 않는다.
    const initialUrlFor = k => { const raw = Array.isArray(req.body?.initialUrls) ? req.body.initialUrls[k] : req.body?.initialUrl;
      if (typeof raw !== "string" || !/^https?:\/\//i.test(raw.trim())) return null;
      const u = raw.trim().slice(0, 2000);
      return articleUrl && articleKey(u) === articleKey(articleUrl) || pdfSource && articleKey(u) === articleKey(pdfSource) ? null : u; };
    const initialUrls = surveyFiles.map((_, k) => initialUrlFor(k));
    const initialPaste = typeof req.body?.initialText === "string" && req.body.initialText.trim().length >= 30 ? req.body.initialText.trim().slice(0, 60000) : "";
    const [article, extracted, initials] = await Promise.all([
      timed("article", readArticle),
      timed("pdf", () => mapLimit(pdfJobs, 3, job => pdfExtract(job.file))),
      // 최초 공표 기사 본문 붙여넣기(2026-12-16 17410 쿠키뉴스 403): 붙여 넣은 글이 있으면 주소를 열지 않고 그 글과 비교한다.
      timed("initial", () => Promise.all(initialUrls.map(u => initialPaste ? { url: u || "", title: "붙여 넣은 최초 공표 기사", text: initialPaste, pasted: true } : u ? readInitialArticle(u) : null))),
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
    const reviewed = await withModel(aiModel, () => mapLimit(surveyPdfs, SURVEY_LANES, (pdfs, k) => reviewOneSurvey({ baseArticle: article, imageFiles, pdfs, statisticsFile: surveyFiles[k].statistics, profile: profiles[k],
      siblings: profiles.filter((_, other) => other !== k), kind, wirelessPercentage, priorCases, timed,
      onPreview: k === 0 && progressId ? onPreview : null, useAi, initial: initials[k] })));
    // 같은 그림에서 다른 조사 탭이 일치를 확인한 숫자는 이 탭에서 연보라(함께 실린 다른 조사 값)로 둔다.
    if (reviewed.length > 1) markSiblingImageValues(reviewed.map((review, k) => ({ findings: review.findings, number: profiles[k].number })));
    // 조사마다 검토 기록을 따로 만들어 수정 의견·완료 표시·정확도를 그대로 쓴다. 묶음 정보로 탭을 만든다.
    const group = surveyFiles.length > 1 ? { id: randomUUID(), members: reviewed.map((review, k) => ({ id: ids[k],
      registration_number: profiles[k].number, method: profiles[k].modes.join("·"), sample: profiles[k].sample,
      agency: profiles[k].agency, requester: profiles[k].requester,
      hasStatistics: Boolean(surveyPdfs[k].statistics),
      issues: review.findings.filter(f => f.status === "수치 불일치" || f.status === "내용 불일치").length })) } : null;
    const results = reviewed.map((review, k) => ({ id: ids[k], kind, article: review.article, pdfs: surveyPdfs[k], findings: review.findings,
      ai: budgetHit ? { ...review.ai, budget: { ...budgetHit, note: budgetNote(budgetHit) } } : review.ai,
      ...(review.initialArticle ? { initialArticle: review.initialArticle } : {}),
      priorCases, created_at: article.captured_at, timings, registration_number: profiles[k].number, ...(group ? { group } : {}),
      // 결과통계표 읽기 건강 검사(lib/pdfhealth.mjs): 이상하면 화면 안내 + 자동 의견.
      ...(surveyPdfs[k].statistics ? { pdfHealth: pdfHealth(surveyPdfs[k].statistics) } : {}),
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
        for (const result of results) insert.run(result.id, result.created_at, result.registration_number, article.url || (articleUploads.articlePdf ? pdfSource : null) || null, articleHash, kind, result.ai.model, RULE_VERSION, store.packResult(result));
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    } catch (error) {
      await Promise.all(reviewDirs.map(dir => rm(dir, { recursive: true, force: true }).catch(() => {})));
      throw error;
    }
    recordAiCost(results, "review");
    for (const result of results) for (const problem of aiProblems(result.ai)) logError(`ai:${problem.step}`, problem.reason, { review: result.id });
    // 표를 제대로 못 읽은 결과통계표는 의견 꾸러미에 자동 의견을 남긴다(같은 PDF는 한 번만). 실패해도 검토 결과는 그대로 보여 준다.
    results.forEach((result, k) => {
      try { recordHealthNote(db, { ...result, agency: profiles[k].agency }, { id: randomUUID() }); }
      catch (error) { logError("pdf-health", error); }
    });
    res.json(results[0]);
  } catch (error) { failRequest(req, res, error); }
  finally {
    for (const id of previewIds) previewFiles.delete(id);
    delete tracker.preview;
    if (progressId) setTimeout(() => progress.delete(progressId), 60_000).unref();
  }
});

// 규칙만으로 저장한 검토(자동 모드)에 AI 단계를 나중에 돌린다. 저장된 PDF·본문·그림을 쓰므로 기사 사이트에 다시 접속하지 않는다.
// 같은 검토 번호의 기록을 새 결과로 바꾼다. 여러 조사를 묶은 검토(2026-12-16, 자동 모드 조사 여러 개)는 묶음의 모든 탭을
// 처음 검토 때처럼 서로를 '다른 조사'로 알려 주며 함께 다시 돌린다(다른 조사 숫자를 이 조사 숫자로 잘못 보지 않게).
app.post("/api/reviews/:id/ai", async (req, res) => {
  try {
    const id = req.params.id;
    if (!/^[0-9a-f-]{36}$/.test(id)) return res.status(404).json({ error: "검토 이력이 없습니다." });
    const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(id);
    if (!row) return res.status(404).json({ error: "검토 이력이 없습니다." });
    const result = store.readResult(row.result_json);
    if (result.ai?.reason !== "rules_only") return res.json(result); // 이미 AI까지 한 검토
    const budgetHit = aiLedger.overLimit();
    if (budgetHit) return res.status(429).json({ error: budgetNote(budgetHit).replace("AI 확인 없이 규칙만 검토했습니다", "AI 확인을 하지 않았습니다") });
    const memberIds = result.group?.members?.length > 1 ? result.group.members.map(m => m.id) : [id];
    const members = memberIds.map(memberId => {
      if (memberId === id) return { id, result };
      const other = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(memberId);
      return other ? { id: memberId, result: store.readResult(other.result_json) } : null;
    }).filter(Boolean);
    if (members.length !== memberIds.length) throw new Error("묶음 검토의 일부 탭을 찾지 못해 AI 확인을 할 수 없습니다.");
    const profiles = members.map(m => surveyProfile(m.result.pdfs));
    const timings = {};
    const timed = async (name, work) => { const t = performance.now(); try { return await work(); } finally { timings[name] = Math.max(timings[name] || 0, Math.round(performance.now() - t)); } };
    const aiModel = pickModel(req.body?.model);
    const updated = [];
    for (const [k, member] of members.entries()) {
      const saved = member.result;
      if (saved.ai?.reason !== "rules_only") { updated.push(saved); continue; }
      const readSaved = async name => readFile(join(dataDir, member.id, name)).catch(() => null);
      const statsRaw = saved.pdfs.statistics ? await readSaved("statistics") : null;
      const statisticsFile = statsRaw ? { name: saved.pdfs.statistics.name || "statistics.pdf", raw: statsRaw, sha256: createHash("sha256").update(statsRaw).digest("hex") } : null;
      const imageFiles = [];
      for (const meta of saved.article.images || []) { const raw = await readSaved(`image-${meta.index}`); if (raw) imageFiles.push({ ...meta, raw }); }
      // 처음 검토 때처럼 작은 그림은 AI용으로 키워 보낸다(키우지 않으면 그림 속 숫자를 덜 읽음: 시험 24개 → 13개).
      if (imageFiles.length) {
        const context = await (await getBrowser()).newContext({ javaScriptEnabled: false });
        try { await Promise.all(imageFiles.map(async file => { file.aiRaw = await enlargeForAi(context, file); })); }
        finally { await context.close().catch(() => {}); }
      }
      const reviewed = await withModel(aiModel, () => reviewOneSurvey({ baseArticle: saved.article, imageFiles, pdfs: saved.pdfs, statisticsFile,
        profile: profiles[k], siblings: profiles.filter((_, other) => other !== k), kind: saved.kind, wirelessPercentage: undefined,
        priorCases: verifiedPriorCases(saved.article.text), timed,
        // 저장해 둔 최초 공표 기사 본문으로 다시 비교한다(사이트에 다시 접속하지 않음). 못 읽었던 경우는 그대로.
        initial: saved.initialArticle?.text ? saved.initialArticle : null }));
      updated.push({ ...saved, article: reviewed.article, findings: reviewed.findings, ai: reviewed.ai, timings: { ...saved.timings, ...timings },
        ...(reviewed.initialArticle ? { initialArticle: reviewed.initialArticle } : {}) });
    }
    // 같은 그림에서 다른 조사 탭이 일치를 확인한 숫자는 이 탭에서 연보라(함께 실린 다른 조사 값)로 둔다(처음 검토와 같음).
    if (updated.length > 1) markSiblingImageValues(updated.map((u, k) => ({ findings: u.findings, number: profiles[k].number })));
    const write = db.prepare("UPDATE reviews SET result_json=?, model=? WHERE id=?");
    db.exec("BEGIN");
    try {
      updated.forEach((u, k) => { if (members[k].result.ai?.reason === "rules_only") write.run(store.packResult(u), u.ai.model || aiModel, members[k].id); });
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    recordAiCost(updated.filter((_, k) => members[k].result.ai?.reason === "rules_only"), "ai_button");
    res.json(updated[memberIds.indexOf(id)]);
  } catch (error) { failRequest(req, res, error); }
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
  } catch (error) { failRequest(req, res, error); }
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
// 검토 꾸러미 zip(review.json·PDF·그림). 묶음 검토면 같은 묶음의 다른 조사도 함께 넣는다.
async function reviewBundleZip({ ids, notes = [], corrections = [], scope, exportedAt }) {
  const getReview = db.prepare("SELECT id, created_at, registration_number, article_url, model, completed_at, missed_count, result_json FROM reviews WHERE id=?");
  const rows = new Map();
  for (const id of ids) {
    const row = getReview.get(id);
    if (!row) continue;
    rows.set(id, row);
    for (const member of store.readResult(row.result_json, { withPdfs: false }).group?.members || []) if (!rows.has(member.id)) { const sib = getReview.get(member.id); if (sib) rows.set(member.id, sib); }
  }
  const cases = [];
  for (const row of rows.values()) {
    const { result_json, ...review } = row;
    const result = store.readResult(result_json);
    const siblings = (result.group?.members || []).filter(m => m.id !== review.id).map(m => rows.get(m.id)).filter(Boolean);
    cases.push({ review, result, siblings, notes: notes.filter(n => n.review_id === review.id),
      corrections: corrections.filter(c => c.review_id === review.id), files: await reviewFiles(review.id) });
  }
  return { zip: makeZip(bundleEntries({ exportedAt, scope, cases })), count: cases.length };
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
  try {
    const exportedAt = new Date().toISOString();
    const { zip } = await reviewBundleZip({ ids, notes, corrections, scope, exportedAt });
    if (!req.feedbackAgent) {
      const mark = db.prepare("UPDATE notes SET exported_at=COALESCE(exported_at, ?) WHERE id=?");
      // 수동 내려받기 상태는 자동 수집 여부와 별도로 기록한다.
      res.once("finish", () => { for (const note of notes) mark.run(exportedAt, note.id); });
    }
    const stamp = exportedAt.slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
    res.set("Content-Disposition", `attachment; filename="feedback-${stamp}.zip"`).type("application/zip").send(zip);
  } catch (error) { logError("feedback-bundle", error); res.status(500).json({ error: "꾸러미를 만들지 못했습니다." }); }
});
// 행동 기록(2026-12-08): 화면이 쓰고(로그인), Claude가 의견 전용 열쇠로 읽는다. 검토 꾸러미는 의견 없이도 받는다(최대 10건).
// 구글 시트 '공표' 탭 기록(2026-12-22). 동료와 함께 쓰는 실무 시트라 담당자가 내용을 보고 단추를 눌렀을 때만 쓴다.
// - 자동·반자동 모드에서 검토가 끝난 기사는 '시트 기록 대기 목록'에 쌓이고, 담당자가 고른 것을 [선택한 N건 시트에 기록] 한 번으로 쓴다.
// - 시트 쪽 Apps Script(docs/sheet-apps-script.gs): 같은 URL 찾기, 동료가 쓰는 줄 아래 빈 줄에 추가(골든룰),
//   A열에 '먼저 검토한 사람 이름'이 뜬 '이 서버가 쓴 줄'만 담당자 단추로 지우기.
db.exec(`CREATE TABLE IF NOT EXISTS sheet_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, url_key TEXT NOT NULL, review_id TEXT, status TEXT NOT NULL,
    sheet_row INTEGER, row_json TEXT, already TEXT
  ); CREATE INDEX IF NOT EXISTS sheet_log_key ON sheet_log(url_key);`);
const SHEET_PENDING_DAYS = 3;
// 시트 연결(12-23) 전에 한 검토는 대기 목록에 안 보인다(2026-12-23 담당자: "이전에 했던 건 나오지 않게, 헷갈려") — 이 시각 뒤 검토만
const SHEET_QUEUE_FROM = process.env.NESDC_SHEET_QUEUE_FROM || "2026-12-23T07:10:00.000Z";
const sheetReady = () => Boolean(process.env.NESDC_SHEET_URL && process.env.NESDC_SHEET_KEY);
async function callSheet(body) {
  const response = await fetch(process.env.NESDC_SHEET_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ ...body, key: process.env.NESDC_SHEET_KEY }), redirect: "follow", signal: AbortSignal.timeout(60000) });
  const text = await response.text();
  try { return JSON.parse(text); } catch { throw new Error(`시트 응답을 읽지 못했습니다(${response.status}).`); }
}
function sheetResults(id) {
  const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(id);
  if (!row) return null;
  const result = store.readResult(row.result_json, { withPdfs: false });
  const others = (result.group?.members || []).filter(m => m.id !== id)
    .map(m => db.prepare("SELECT result_json FROM reviews WHERE id=?").get(m.id)).filter(Boolean)
    .map(r => store.readResult(r.result_json, { withPdfs: false }));
  return [result, ...others];
}
const sheetLogged = key => db.prepare("SELECT status, sheet_row, already, review_id FROM sheet_log WHERE url_key=? ORDER BY id DESC LIMIT 1").get(key);
function sheetLog(entry) {
  db.prepare("INSERT INTO sheet_log (at, url_key, review_id, status, sheet_row, row_json, already) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(new Date().toISOString(), entry.key, entry.review_id || null, entry.status, entry.sheet_row ?? null, entry.row ? JSON.stringify(entry.row) : null, entry.already || null);
}
// 한 줄 쓰기(담당자 승인 뒤에만 불림). 결과: { ok, sheetRow, already } 또는 { ok:false, error, duplicate }
async function writeSheetRow(reviewId, input) {
  if (!sheetResults(reviewId)) return { ok: false, error: "검토 이력이 없습니다." };
  const { row, error } = checkSheetRow(input);
  if (error) return { ok: false, error };
  const answer = await callSheet({ action: "append", row });
  const key = sheetUrlKey(row.url);
  if (!answer.ok) {
    if (answer.duplicate) sheetLog({ key, review_id: reviewId, status: "duplicate", sheet_row: answer.duplicate.row });
    return { ok: false, error: answer.error || "시트에 쓰지 못했습니다.", duplicate: answer.duplicate || null };
  }
  sheetLog({ key, review_id: reviewId, status: "written", sheet_row: answer.row, row, already: answer.already || null });
  activity.add("server", [{ type: "sheet_row", review_id: reviewId, detail: { row: answer.row, codes: row.codes, already: answer.already || null } }]);
  return { ok: true, sheetRow: answer.row, already: answer.already || null };
}
// 시트에 쓰는 것은 담당자가 [작성] 단추를 누르고 확인 창까지 눌렀을 때뿐이다(2026-12-22 담당자: "작성 버튼을 눌러야 적어야 해, 나한테 허락을 받아야").
// 검토가 끝났다고 저절로 쓰지 않는다. 검토가 끝난 기사는 '시트 기록 대기 목록'에 쌓인다.
const humanOnly = (req, res) => {
  if (req.feedbackAgent) { res.sendStatus(403); return false; } // 자동 도구(의견 열쇠)는 쓰지도 지우지도 못함
  if (!sheetReady()) { res.status(400).json({ error: "시트 기록이 아직 설정되지 않았습니다." }); return false; }
  if (req.body?.confirmed !== true) { res.status(400).json({ error: "담당자 확인 없이 시트를 바꾸지 않습니다." }); return false; }
  return true;
};
app.get("/api/sheet/available", (_req, res) => res.json({ on: sheetReady() }));
// 자동 모드가 찾은 기사 중 이미 시트에 적힌 기사 찾기(2026-12-23 담당자): 시트를 링크 공개 CSV로 한 번 읽어(읽기만) 주소·제목으로 맞춘다.
app.post("/api/sheet/lookup", async (req, res) => {
  const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 2000).map(i => ({ url: String(i?.url || ""), title: String(i?.title || "") }));
  try { const index = await sheetIndex({ fresh: req.body?.fresh === true }); res.json({ rows: index.rows, found: lookupSheet(index, items) }); }
  catch (error) { failRequest(req, res, error, 502); }
});
// 시트 기록 대기 목록: 최근 3일 검토 중 URL이 있고 아직 기록·'기록 안 함'·중복 처리하지 않은 기사(여러 조사 기사는 한 줄)
app.get("/api/sheet/pending", async (_req, res) => {
  const recent = new Date(Date.now() - SHEET_PENDING_DAYS * 86400e3).toISOString();
  const since = recent > SHEET_QUEUE_FROM ? recent : SHEET_QUEUE_FROM;
  const rows = db.prepare("SELECT id, created_at, article_url FROM reviews WHERE created_at >= ? AND article_url IS NOT NULL AND article_url <> '' ORDER BY created_at DESC LIMIT 400").all(since);
  const seen = new Set(), items = [];
  for (const r of rows) {
    const key = sheetUrlKey(r.article_url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (sheetLogged(key)) continue; // 기록함·기록 안 함·이미 시트에 있음·중복이라 지움 → 다시 안 보임
    try {
      const results = sheetResults(r.id);
      if (!results?.[0]?.findings) continue; // 정리된(7일 지난) 검토
      items.push({ review_id: r.id, created_at: r.created_at, key, row: sheetRow(results), counts: sheetCounts(results), registration: results.map(x => x.registration_number).filter(Boolean) });
    } catch (error) { logError("sheet-pending", error); }
    if (items.length >= 100) break;
  }
  let checkError = null;
  if (sheetReady() && items.length) {
    try {
      const answer = await callSheet({ action: "checkMany", urls: items.map(i => i.row.url) });
      if (!answer.ok) checkError = answer.error;
      else items.forEach((item, k) => { item.found = answer.found?.[k] || null; if (answer.outlets?.[k]) item.row.outlet = answer.outlets[k]; });
    } catch (error) { checkError = error.message; }
  }
  // A열에 '먼저 검토한 사람 이름'이 뜬 채로 남아 있는 줄(이 서버가 쓴 줄, 아직 안 지움)
  const alerts = db.prepare(`SELECT l.review_id, l.sheet_row, l.already, l.row_json, l.at FROM sheet_log l WHERE l.status='written' AND l.already IS NOT NULL AND l.at >= ?
    AND NOT EXISTS (SELECT 1 FROM sheet_log r WHERE r.url_key=l.url_key AND r.id > l.id) ORDER BY l.id DESC LIMIT 50`).all(recent)
    .map(a => ({ review_id: a.review_id, row: a.sheet_row, already: a.already, at: a.at, title: JSON.parse(a.row_json || "{}").title || "" }));
  const writtenToday = db.prepare("SELECT COUNT(*) AS n FROM sheet_log WHERE status='written' AND at >= ?").get(new Date(Date.now() - 86400e3).toISOString()).n;
  res.json({ on: sheetReady(), days: SHEET_PENDING_DAYS, items, alerts, writtenToday, checkError });
});
// 담당자가 고른 여러 건을 한 번에 기록(차례대로 하나씩, 골든룰은 Apps Script가 매번 확인)
app.post("/api/sheet/write", async (req, res) => {
  if (!humanOnly(req, res)) return;
  const list = Array.isArray(req.body.items) ? req.body.items.slice(0, 100) : [];
  if (!list.length) return res.status(400).json({ error: "기록할 기사를 고르지 않았습니다." });
  const results = [];
  for (const item of list) {
    try { results.push({ review_id: item.review_id, ...(await writeSheetRow(String(item.review_id || ""), item.row)) }); }
    catch (error) { results.push({ review_id: item.review_id, ok: false, error: `시트에 쓰지 못했습니다: ${error.message}` }); break; }
  }
  res.json({ results });
});
// '기록 안 함': 대기 목록에서 뺀다(시트는 건드리지 않음)
app.post("/api/sheet/skip", (req, res) => {
  if (req.feedbackAgent) return res.sendStatus(403);
  const key = sheetUrlKey(req.body?.url);
  if (!key) return res.status(400).json({ error: "기사 URL이 없습니다." });
  sheetLog({ key, review_id: req.body?.review_id || null, status: "skipped" });
  res.json({ ok: true });
});
// A열에 이름이 뜬 줄(이미 다른 사람이 검토한 공표) 지우기: 담당자 단추 + 확인 창 뒤에만, 이 서버가 쓴 그 줄만.
app.post("/api/sheet/remove", async (req, res) => {
  if (!humanOnly(req, res)) return;
  const mine = db.prepare("SELECT * FROM sheet_log WHERE review_id=? AND status='written' ORDER BY id DESC LIMIT 1").get(String(req.body.review_id || ""));
  if (!mine || Number(req.body.row) !== mine.sheet_row || !mine.already) return res.status(400).json({ error: "이 프로그램이 쓴 줄 중 A열에 이름이 뜬 줄만 지울 수 있습니다. 시트에서 직접 확인해 주세요." });
  const row = JSON.parse(mine.row_json || "{}");
  try {
    const answer = await callSheet({ action: "remove", row: mine.sheet_row, url: row.url, checker: row.checker, title: row.title });
    if (!answer.ok) return res.status(409).json({ error: answer.error || "지우지 못했습니다." });
    sheetLog({ key: mine.url_key, review_id: mine.review_id, status: "removed_duplicate", sheet_row: mine.sheet_row, already: answer.already || mine.already });
    activity.add("server", [{ type: "sheet_row_removed", review_id: mine.review_id, detail: { row: mine.sheet_row, already: answer.already || null } }]);
    res.json({ ok: true, removed: answer.removed, already: answer.already || mine.already });
  } catch (err) { res.status(502).json({ error: `시트에서 지우지 못했습니다: ${err.message}` }); }
});
// 검토 화면 한 건 미리보기·기록(같은 안전장치)
app.get("/api/reviews/:id/sheet-row", async (req, res) => {
  const results = sheetResults(req.params.id);
  if (!results) return res.status(404).json({ error: "검토 이력이 없습니다." });
  const row = sheetRow(results);
  let found = null, checkError = null;
  if (sheetReady() && row.url) {
    try {
      const answer = await callSheet({ action: "check", url: row.url });
      if (answer.ok) { found = answer.found || null; if (answer.outlet) row.outlet = answer.outlet; } // 시트에서 동료들이 쓰는 언론사 이름
      else checkError = answer.error;
    } catch (error) { checkError = error.message; }
  }
  res.json({ on: sheetReady(), row, found, checkError, logged: row.url ? sheetLogged(sheetUrlKey(row.url)) || null : null });
});
app.post("/api/reviews/:id/sheet-row", async (req, res) => {
  if (!humanOnly(req, res)) return;
  try {
    const out = await writeSheetRow(req.params.id, req.body.row);
    res.status(out.ok ? 200 : 409).json(out);
  } catch (err) { res.status(502).json({ error: `시트에 쓰지 못했습니다: ${err.message}` }); }
});
app.post("/api/activity", (req, res) => {
  if (req.feedbackAgent) return res.sendStatus(403);
  res.json({ saved: activity.add(req.body?.session, req.body?.events) });
});
app.get("/api/activity", (req, res) => res.set("Cache-Control", "no-store").json(activity.after(req.query.after)));
app.post("/api/review-bundle", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
  if (!ids.length || ids.length > 10 || req.body.ids.length > 10) return res.status(400).json({ error: "검토 id를 1~10개 보내 주세요." });
  try {
    const exportedAt = new Date().toISOString();
    const { zip, count } = await reviewBundleZip({ ids, scope: "live", exportedAt });
    if (!count) return res.status(404).json({ error: "그 검토가 없습니다." });
    res.type("application/zip").send(zip);
  } catch (error) { logError("review-bundle", error); res.status(500).json({ error: "꾸러미를 만들지 못했습니다." }); }
});
// AI 비용 장부(2026-12-28): 최근 날짜별·기능별 추정 금액. scripts/ai-cost.mjs가 의견 열쇠로 읽는다.
// 서버 오류 기록장(2026-12-28, lib/errorlog.mjs): 최근 hours시간(기본 24, 최대 168). scripts/health-check.mjs가 의견 열쇠로 읽는다.
app.get("/api/errors", (req, res) => res.set("Cache-Control", "no-store").json({ errors: errorLog.recent(Math.min(168, Math.max(1, Number(req.query.hours) || 24))) }));
app.get("/api/ai-cost", (req, res) => res.set("Cache-Control", "no-store").json(aiLedger.report(Math.min(60, Math.max(1, Number(req.query.days) || 14)))));
app.get("/api/accuracy", (_req, res) => {
  const reviews = db.prepare("SELECT id, created_at, registration_number, article_url, completed_at, missed_count, result_json FROM reviews ORDER BY created_at DESC").all()
    .map(({ result_json, ...row }) => ({ ...row, result: store.readResult(result_json, { withPdfs: false }) }));
  res.json(computeAccuracy(reviews, db.prepare("SELECT review_id, finding_id, created_at, corrected_status, error_type, note FROM feedback").all()));
});

const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || "127.0.0.1";
app.listen(port, host, () => console.log(`검토 웹서비스: http://${host}:${port}`));
// 첫 검토가 브라우저 켜는 시간(수 초)을 기다리지 않도록 미리 켜 둔다. 실패해도 검토 때 다시 시도한다.
getBrowser().catch(error => logError("browser", error));
// 이미 쌓인 기록의 중복 사본을 한 부로 합친다(기록은 지우지 않음). NESDC_COMPACT=0이면 하지 않는다.
// 7일 지난 검토 자료 정리(2026-12-16, lib/retention.mjs)를 먼저 해서 공간을 비운 뒤 중복을 합친다. 정리는 하루 한 번 더 한다.
setTimeout(async () => {
  if (process.env.NESDC_COMPACT !== "0") await store.compact({ log: message => console.log(message) }).catch(error => logError("storage", error));
}, 3000).unref();
setInterval(retain, 86400_000).unref();
