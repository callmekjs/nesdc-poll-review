import "./lib/env.mjs";
import { unifyCompatChars } from "./lib/numbers.mjs";
import { electionItems } from "./lib/electionitems.mjs";
import { judgeElectionWithAi } from "./lib/aielection.mjs";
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
import { suggestEvidence, suggestNumericEvidence, confirmNumbersWithAi, pairInitialWithAi, recheckMissingWithAi, groundedArticleQuote, rescueModel, checkCareersWithAi, readImagesWithAi, readTablePagesWithAi, PAGE_READ_KEY,
  MODEL_CHOICES, defaultModel, currentModel, pickModel, withModel, fetchResponses } from "./lib/ai.mjs";
import { articleKey, naverReady } from "./lib/automode.mjs";
import { addAiPageCells } from "./lib/aipages.mjs";
import { applyAiCellPicks } from "./lib/aicells.mjs";
import { labelGrayCauses } from "./lib/graycause.mjs";
import { greenNamedCells } from "./lib/namedcells.mjs";
import { greenGaps } from "./lib/gapgreens.mjs";
import { greenGroupCells } from "./lib/groupcells.mjs";
import { guardForeignBlocks } from "./lib/foreignblock.mjs";
import { redOff, redNumberTargets, redMissingTargets, applyRedNumberPicks, applyRedMissingAnswers } from "./lib/aired.mjs";
import { applyImageReadings, markSiblingImageValues, imagesToRescue, mergeImageRescue } from "./lib/aiimages.mjs";
import { IMAGE_LIMITS, collectArticleImages, enlargeForAi, imageType, loadImagesInPage, watchImageResponses } from "./lib/articleimages.mjs";
import { createLogin, passwordProblem } from "./lib/auth.mjs";
import { feedbackAgent } from "./lib/feedbacktoken.mjs";
import { aiCostItems, createAiLedger } from "./lib/aibudget.mjs";
import { createErrorLog, aiProblems } from "./lib/errorlog.mjs";
import { createActivityStore } from "./lib/activity.mjs";
import { surveyProfile, surveySpans } from "./lib/surveys.mjs";
import { SURVEY_LIMITS, surveyProblems } from "./public/surveygroups.mjs";
import { pdfHealth, recordHealthNote } from "./lib/pdfhealth.mjs";
import { createStore } from "./lib/storage.mjs";
import { pruneOldReviews } from "./lib/retention.mjs";
import { pastedArticle, PASTE_HINT } from "./lib/pastedarticle.mjs";
import { registerSheetRoutes } from "./routes/sheet.mjs";
import { registerFeedbackRoutes } from "./routes/feedback.mjs";
import { registerRecordRoutes } from "./routes/records.mjs";
import { registerAutoRoutes } from "./routes/auto.mjs";
import { installAiAnswerCache } from "./lib/aicache.mjs";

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
// 판정 프로그램 지문(2026-12-30 담당자: "업데이트된 것이 다 적용되게"): 판정에 쓰는 코드(lib·routes·server.mjs·PDF 읽기)의 내용으로 만든다.
// 검토 결과마다 이 지문을 남겨(reviews.rule_version), 자동 모드가 옛 판 프로그램 결과를 알아보고 다시 판정하게 한다.
// 화면(public)만 바꾼 배포는 지문이 그대로라 다시 판정하지 않는다.
const RULE_FINGERPRINT = await (async () => {
  const hash = createHash("sha256");
  const files = ["server.mjs", "extract_pdf.py",
    ...(await readdir(join(root, "lib"))).filter(n => /\.(?:mjs|js|json|py)$/.test(n)).sort().map(n => `lib/${n}`),
    ...(await readdir(join(root, "routes"))).filter(n => n.endsWith(".mjs")).sort().map(n => `routes/${n}`)];
  for (const name of files) hash.update(name).update("\0").update(await readFile(join(root, name)).catch(() => Buffer.alloc(0)));
  return `${RULE_VERSION}+${hash.digest("hex").slice(0, 12)}`;
})();
// 네이버 상태(2026-12-14): 로그인 없이 웹 서버의 네이버 키가 쓰이는지 확인하려고 상태 확인 주소 머리말에 됨·안 됨만 적는다.
// 키 값은 절대 내보내지 않는다. 이름에 NAVER가 든 설정 '이름'만(오타 확인용), 마지막 검색 결과(건수·HTTP 번호)만.
// 네이버 마지막 호출 결과(자동 모드 창구 routes/auto.mjs가 바꾸고 /healthz가 읽는다 — 그래서 상자에 담아 함께 본다)
const naverStatus = { last: "not_run" };
const naverHealth = () => {
  const names = Object.keys(process.env).filter(k => /naver/i.test(k)).map(k => k.replace(/[^\x21-\x7e]/g, "?")).sort().join(",") || "none";
  return `key=${naverReady() ? "yes" : "no"}; names=${names}; last=${naverStatus.last}`;
};
// 저장 공간(2026-12-16 ENOSPC): 남은 MB·전체 MB만 머리말에 적어 로그인 없이 확인한다. 1분마다 잰다.
let diskHealth = "unknown";
const measureDisk = () => statfs(dataDir).then(d => { diskHealth = `free=${Math.round(d.bavail * d.bsize / 1e6)}MB; total=${Math.round(d.blocks * d.bsize / 1e6)}MB`; }).catch(() => {});
measureDisk(); setInterval(measureDisk, 60_000).unref();
app.get("/healthz", (_req, res) => res.set({
  "X-NESDC-Disk": diskHealth,
  "X-NESDC-Naver": naverHealth(),
  "X-NESDC-Rule-Version": RULE_FINGERPRINT,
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
// AI 답 저장소(lib/aicache.mjs): 같은 질문이면 저장한 답을 다시 써서, 옛 기사를 최신 규칙으로 다시 판정해도 AI 비용이 들지 않게 한다.
if (process.env.NESDC_AI_ANSWER_CACHE !== "0") installAiAnswerCache({ dir: extractCacheDir, base: (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "") });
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
// 꺼 달라는 신호(SIGTERM·SIGINT — Railway가 새 버전으로 바꿀 때, 시험이 서버를 끌 때)를 받으면 브라우저를 닫고 오류 기록장을 저장한 뒤 끝낸다(2026-12-28).
// 전에는 브라우저(Chromium)가 남아 리눅스에서 서버를 끈 시험이 끝나지 않았다. 5초 안에 못 닫으면 그냥 끝낸다.
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => {
  setTimeout(() => process.exit(0), 5000).unref();
  Promise.resolve(sharedBrowser).then(browser => browser?.close()).catch(() => {})
    .then(() => errorLog.flush()).catch(() => {}).finally(() => process.exit(0));
});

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
      // 공표일시(2026-12-29 담당자 "가끔 F 공표일시가 안 나옴"): 사이트마다 날짜를 두는 곳이 달라 차례로 본다 — ① 날짜 태그 여러 이름
      // ② 페이지 속 기계용 정보(JSON-LD datePublished) ③ 본문의 '입력·등록 2026.12.07 08:38' 줄 또는 제목 바로 뒤 날짜(lib/sheetrow.mjs publishedDate).
      published_at: (() => {
        for (const sel of ['meta[property="article:published_time"]', 'meta[name="article:published_time"]', 'meta[property="og:article:published_time"]',
          'meta[name="published_date"]', 'meta[property="published_date"]', 'meta[name="pubdate"]', 'meta[name="pubDate"]', 'meta[property="article:published"]',
          'meta[property="og:regDate"]', 'meta[itemprop="datePublished"]', 'meta[name="date"]', 'meta[name="dc.date.issued"]', 'time[itemprop="datePublished"]']) {
          const el = document.querySelector(sel), v = el?.content || el?.getAttribute?.("datetime") || "";
          if (v) return v;
        }
        for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
          try {
            const walk = x => !x || typeof x !== "object" ? "" : Array.isArray(x) ? x.map(walk).find(Boolean) || "" : x.datePublished || walk(x["@graph"]) || "";
            const v = walk(JSON.parse(script.textContent)); if (v) return String(v);
          } catch {}
        }
        return "";
      })(),
      published_text: (() => {
        const body = (document.body?.innerText || "").replace(/\s+/g, " ");
        const labeled = /(?:기사\s*입력|입력|등록일?|승인|게재일?|발행일?|작성일?|송고)\s*[:：]?\s*20\d\d\s*[.\-/년]\s*\d{1,2}\s*[.\-/월]\s*\d{1,2}[^가-힣]{0,12}/.exec(body);
        if (labeled) return labeled[0];
        const head = (document.querySelector("h1")?.innerText || document.querySelector('meta[property="og:title"]')?.content || "").replace(/\s+/g, " ").trim().slice(0, 20);
        const at = head ? body.indexOf(head) : -1;
        return at >= 0 ? body.slice(at, at + 400) : "";
      })() }));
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
    return { text, imageFiles, title: meta.title, outlet: meta.outlet, published_at: meta.published_at, published_text: meta.published_text, ...(imageFiles.missed ? { imagesMissed: imageFiles.missed } : {}) };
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

// 선거 문항 판단(2026-12-29 담당자 결정): 단어가 아니라 AI가 기사를 먼저 읽고 맥락으로 정한다(lib/aielection.mjs, 기사 하나 약 4원).
// 선거 문항 = 정당 지지도·차기 총선·차기 대선. AI가 '없음'이라 하고 근거가 확인될 때만 '대상 아님'. AI 실패·애매·비용 상한이면 대상으로 두고 직접 확인.
// 단어 검사(lib/electionitems.mjs)는 판단에 쓰지 않고, AI와 다르면 참고로만 알린다.
// 같은 기사(주소, 없으면 본문)는 30분 동안 다시 묻지 않는다 — 미리 알림에서 물은 답을 검토 때 그대로 쓴다.
const electionCache = new Map();
function judgeArticleElection(text, title, key) {
  const id = key || createHash("sha256").update(String(text || "")).digest("hex");
  const hit = electionCache.get(id);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.promise;
  const promise = (async () => {
    const words = electionItems(text, [], title);
    const budget = aiLedger.overLimit();
    const ai = budget ? { state: "unavailable", reason: "오늘 AI 비용 상한에 닿음" } : await judgeElectionWithAi(text, title);
    if (ai.usage) { try { aiLedger.record(aiCostItems({ model: ai.model, usage: ai.usage }, ai.model, "election"), "election"); } catch (error) { logError("ai-ledger", error); } }
    const decided = ai.state === "used" && ai.election !== "unsure";
    const found = !decided || ai.election === "yes";
    return { decided, found, items: ai.items || [], evidence: ai.evidence || null, reason: ai.state === "used" ? ai.reason : `AI가 판단하지 못했습니다(${ai.reason || "알 수 없음"}) — 대상으로 두니 직접 확인하세요.`,
      ai: { state: ai.state, model: ai.model || null, election: ai.election || null }, wordsFound: words.found, words: words.words,
      ...(ai.usage ? { usage: ai.usage, model: ai.model } : {}) };
  })();
  promise.catch(() => electionCache.delete(id));
  if (electionCache.size > 300) electionCache.clear();
  electionCache.set(id, { at: Date.now(), promise });
  return promise;
}
const electionView = e => e && { decided: e.decided, found: e.found, items: e.items, evidence: e.evidence, reason: e.reason, ai: e.ai, wordsFound: e.wordsFound };
app.post("/api/election-check", async (req, res) => {
  try {
    const pasted = typeof req.body?.text === "string" && req.body.text.trim().length >= 30 ? req.body.text.slice(0, 60000) : null;
    if (pasted) return res.json(electionView(await judgeArticleElection(unifyCompatChars(pasted), "", null)));
    const url = safeUrl(String(req.body?.url || ""));
    if (/\.pdf(?:$|[?#])/i.test(url)) return res.json({ found: true, decided: false, items: [], reason: "PDF 기사는 미리 확인하지 않습니다." });
    let captured;
    try { captured = await captureUrl(url); }
    catch (error) { return res.json({ found: true, decided: false, items: [], reason: `기사를 읽지 못했습니다: ${String(error.message || error).slice(0, 160)}` }); }
    res.json({ ...electionView(await judgeArticleElection(unifyCompatChars(captured.text || ""), captured.title || "", articleKey(url))), title: captured.title || "" });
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
  const path = page => join(extractCacheDir, `${file.sha256}-aipage-${page}-${model.replace(/[^\w.-]/g, "_")}-${PAGE_READ_KEY}.json`);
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

async function reviewOneSurvey({ baseArticle, imageFiles, pdfs, statisticsFile, profile, siblings, kind, wirelessPercentage, priorCases, timed, onPreview = null, useAi = true, initial = null, election = null }) {
  const article = { ...baseArticle, ...(baseArticle.images ? { images: structuredClone(baseArticle.images) } : {}) };
  article.text = unifyCompatChars(article.text); // 호환용 한자 → 보통 한자(글자 위치 그대로, 2026-12-29)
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
  // 선거 문항이 없는 기사(2026-12-29 담당자 결정, AI가 맥락으로 판단 — judgeArticleElection): 모니터링 대상이 아니다.
  // 상사 지시: 틀린 숫자가 있어도 그냥 둔다. 규칙 판정은 보여 주되 AI 확인은 돌리지 않는다.
  const judged = await election;
  const notTarget = judged?.decided && !judged.found ? { reason: judged.reason, evidence: judged.evidence } : null;
  if (notTarget) useAi = false;
  // 회색 원인 이름표(2026-12-17, lib/graycause.mjs): 판정은 바꾸지 않고, 회색 숫자마다 막힌 단계·이유만 붙인다.
  if (!useAi) {
    guardForeignBlocks(findings, article.text, pdfs);
    labelGrayCauses(findings, { statistics: pdfs.statistics, articleText: article.text, aiUsed: false });
    return { article, findings, ai: { state: "skipped", reason: notTarget ? "not_target" : "rules_only", model: null, suggestions: [] }, initialArticle: finishInitial(findings, initial, initialLeft, null), notTarget };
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
  return { article, findings, ai, initialArticle: finishInitial(findings, initial, initialLeft, initialCheck), notTarget: null };
}

// 검토 화면의 'AI 모델' 선택 칸 목록.
app.get("/api/models", (_req, res) => res.json({ default: defaultModel(), choices: MODEL_CHOICES, ai: Boolean(process.env.OPENAI_API_KEY) }));

// 검토 진행 상황(2026-11-27): 화면이 보낸 진행 번호로 지금 하고 있는 단계와 걸린 시간을 알려 준다(1초마다 물어봄).
const progress = new Map();
const { compareInitialRules, finishInitial, compareInitialAi, readInitialArticle } = registerAutoRoutes(app, { ruleFingerprint: RULE_FINGERPRINT, uploaded, isPdf, pdfExtract, pickModel, db, fetchResponses, aiLedger, logError, naverStatus, failRequest, captureUrl, safeUrl, pairInitialWithAi });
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
    // 선거 문항 판단(AI, 기사 단위로 한 번): 미리 알림에서 같은 주소를 물었으면 그 답을 쓴다.
    // 검토와 동시에 묻고, 각 조사 검토가 'AI 확인을 할지' 정하는 곳에서만 기다린다(먼저 보여 주기 3초는 그대로).
    const electionAsk = timed("election", () => judgeArticleElection(unifyCompatChars(article.text), article.title || "", articleUrl ? articleKey(articleUrl) : null)).catch(() => null);
    const reviewed = await withModel(aiModel, () => mapLimit(surveyPdfs, SURVEY_LANES, (pdfs, k) => reviewOneSurvey({ baseArticle: article, imageFiles, pdfs, statisticsFile: surveyFiles[k].statistics, profile: profiles[k],
      siblings: profiles.filter((_, other) => other !== k), kind, wirelessPercentage, priorCases, timed,
      onPreview: k === 0 && progressId ? onPreview : null, useAi, initial: initials[k], election: electionAsk })));
    const election = await electionAsk;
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
      ...(review.notTarget ? { notTarget: review.notTarget } : {}),
      ...(election ? { election: electionView(election) } : {}),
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
        for (const result of results) insert.run(result.id, result.created_at, result.registration_number, article.url || (articleUploads.articlePdf ? pdfSource : null) || null, articleHash, kind, result.ai.model, RULE_FINGERPRINT, store.packResult(result));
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
    const write = db.prepare("UPDATE reviews SET result_json=?, model=?, rule_version=? WHERE id=?");
    db.exec("BEGIN");
    try {
      updated.forEach((u, k) => { if (members[k].result.ai?.reason === "rules_only") write.run(store.packResult(u), u.ai.model || aiModel, RULE_FINGERPRINT, members[k].id); });
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    recordAiCost(updated.filter((_, k) => members[k].result.ai?.reason === "rules_only"), "ai_button");
    res.json(updated[memberIds.indexOf(id)]);
  } catch (error) { failRequest(req, res, error); }
});

// 옛 판 결과 다시 판정(2026-12-30 담당자: "이전에 AI 돌렸던 것도 선거 문항이 있는지 알고 싶다 · AI가 검토한 부분이라도 업데이트한 것을 다 적용").
// 판정 프로그램 지문(RULE_FINGERPRINT)이 다른 저장 결과를, 기사 사이트에 다시 접속하지 않고 저장해 둔 PDF·본문·그림·최초 공표 글로
// 처음부터 다시 판정한다(PDF도 지금 읽는 프로그램으로 다시 읽음, 선거 문항 판단 포함). 같은 질문의 AI 답은 저장소(lib/aicache.mjs)에서 꺼내 비용이 없다.
// 처음에 AI 없이 규칙만 검토한 결과는 규칙만으로 다시 판정한다(비용 늘리지 않음). 7일이 지나 PDF가 정리됐거나 그림 파일이 지워진 결과는
// 숫자 판정은 그대로 두고 선거 문항만 다시 판단한다(정리된 결과는 기사 주소를 다시 읽음). 묶음(조사 여러 개)은 함께 다시 판정한다.
// 기사 그림은 3일 지나면 먼저 지워진다(lib/retention.mjs imageDays). 그림 파일만 없으면 숫자는 PDF로 다시 판정하고, 그림 판정(image-…)과
// 그림 설명은 예전 결과를 그대로 옮겨 온다(2026-12-30 17424: 그림 한 장 때문에 숫자를 다시 판정하지 못해 옛 표 읽기 결과가 남음).
// 하루 AI 비용 상한에 닿았으면 AI를 썼던 결과는 그대로 둔다(AI 초록이 사라지지 않게) — 다음에 다시 시도한다.
const rejudging = new Map();
let rejudgeActive = 0;
const rejudgeWaiters = [];
const isStale = row => row && row.rule_version !== RULE_FINGERPRINT;
async function rejudgeReview(id) {
  const row = db.prepare("SELECT result_json, rule_version FROM reviews WHERE id=?").get(id);
  if (!row) return null;
  const result = store.readResult(row.result_json);
  if (!isStale(row)) return result;
  const memberIds = result.group?.members?.length > 1 ? result.group.members.map(m => m.id) : [id];
  const key = [...memberIds].sort().join(",");
  if (!rejudging.has(key)) {
    const job = (async () => {
      if (rejudgeActive >= 2) await new Promise(resolve => rejudgeWaiters.push(resolve));
      rejudgeActive++;
      try { await rejudgeMembers(memberIds); }
      finally { rejudgeActive--; rejudgeWaiters.shift()?.(); }
    })();
    rejudging.set(key, job);
    job.finally(() => rejudging.delete(key)).catch(() => {});
  }
  await rejudging.get(key);
  const after = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(id);
  return after ? store.readResult(after.result_json) : result;
}
async function rejudgeMembers(memberIds) {
  const members = memberIds.map(memberId => {
    const r = db.prepare("SELECT result_json, rule_version FROM reviews WHERE id=?").get(memberId);
    return r ? { id: memberId, result: store.readResult(r.result_json), stale: isStale(r) } : null;
  }).filter(Boolean);
  if (!members.some(m => m.stale)) return;
  const readSaved = (memberId, name) => readFile(join(dataDir, memberId, name)).catch(() => null);
  // 다시 판정할 재료가 모두 있는지: 정리되지 않았고, 저장한 PDF와 기사 그림 파일이 모두 남아 있어야 한다.
  const inputs = await Promise.all(members.map(async m => {
    const saved = m.result;
    if (saved.pruned || !saved.pdfs || !saved.article?.text) return null;
    const files = {};
    for (const role of PDF_ROLES) {
      if (!saved.pdfs[role]) continue;
      const raw = await readSaved(m.id, role);
      if (!raw) return null;
      files[role] = { name: saved.pdfs[role].name || `${role}.pdf`, raw, sha256: createHash("sha256").update(raw).digest("hex") };
    }
    if (!files.registration || !files.questionnaire) return null;
    const imageFiles = [];
    for (const meta of saved.article.images || []) {
      const raw = await readSaved(m.id, `image-${meta.index}`);
      if (!raw) return { files, imageFiles: [], keepImages: true };
      imageFiles.push({ ...meta, raw });
    }
    return { files, imageFiles, keepImages: false };
  }));
  const first = members[0].result;
  // 처음에 AI를 썼던 결과인지(규칙만 검토는 규칙만으로 다시 판정한다). 선거 문항 없음으로 AI를 건너뛴 결과도 AI를 쓰던 검토로 본다.
  const usedAi = members.some(m => m.result.ai?.reason !== "rules_only");
  const budgetHit = aiLedger.overLimit();
  const now = new Date().toISOString();
  const write = db.prepare("UPDATE reviews SET result_json=?, model=?, rule_version=? WHERE id=?");
  const full = inputs.every(Boolean) && !(budgetHit && usedAi);
  if (!full) {
    if (budgetHit) return; // 상한: 다음에 다시
    // 선거 문항만 다시 판단(숫자 판정은 그대로). 정리된 결과는 본문이 없어 기사 주소를 다시 읽는다.
    let text = first.article?.text || "", title = first.article?.title || "";
    const url = first.article?.url || null;
    if (!text && url && !/\.pdf(?:$|[?#])/i.test(url)) {
      try { const captured = await captureUrl(safeUrl(url)); text = captured.text || ""; title = captured.title || title; } catch { text = ""; }
    }
    const judged = text ? await judgeArticleElection(unifyCompatChars(text), title, url ? articleKey(url) : null).catch(() => null) : null;
    if (!judged || judged.ai?.state !== "used") return; // 기사를 못 읽었거나 AI가 답하지 못함 → 옛 판 그대로 두고 다음에 다시
    db.exec("BEGIN");
    try {
      for (const m of members) {
        const next = { ...m.result, rejudge: { at: now, partial: true, reason: m.result.pruned ? "7일 지나 PDF가 정리돼 숫자는 다시 판정하지 못하고 선거 문항만 다시 판단했습니다" : "저장된 PDF가 없어 숫자는 다시 판정하지 못하고 선거 문항만 다시 판단했습니다" } };
        next.election = electionView(judged);
        if (judged.decided && !judged.found) next.notTarget = { reason: judged.reason, evidence: judged.evidence }; else delete next.notTarget;
        write.run(store.packResult(next), m.result.ai?.model || null, RULE_FINGERPRINT, m.id);
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return;
  }
  // 처음부터 다시 판정: PDF를 지금 프로그램으로 다시 읽고, 선거 문항을 판단하고, 조사마다 같은 순서로 판정한다.
  const surveyPdfs = await Promise.all(members.map(async (m, k) => Object.fromEntries(await Promise.all(Object.entries(inputs[k].files)
    .map(async ([role, file]) => [role, { ...(await pdfExtract(file)), name: file.name, sha256: file.sha256 }])))));
  const profiles = surveyPdfs.map(pdfs => surveyProfile(pdfs));
  const article = first.article;
  const election = judgeArticleElection(unifyCompatChars(article.text), article.title || "", article.url ? articleKey(article.url) : null).catch(() => null);
  const timings = {};
  const timed = async (name, work) => { const t = performance.now(); try { return await work(); } finally { timings[name] = Math.max(timings[name] || 0, Math.round(performance.now() - t)); } };
  const aiModel = pickModel(first.ai?.model);
  const reviewed = [];
  for (const [k, m] of members.entries()) {
    const saved = m.result;
    const useAi = usedAi && saved.ai?.reason !== "rules_only";
    const imageFiles = inputs[k].imageFiles;
    if (useAi && imageFiles.length) {
      const context = await (await getBrowser()).newContext({ javaScriptEnabled: false });
      try { await Promise.all(imageFiles.map(async file => { file.aiRaw = await enlargeForAi(context, file); })); }
      finally { await context.close().catch(() => {}); }
    }
    const keepImages = inputs[k].keepImages && (saved.article.images || []).length;
    const baseArticle = keepImages ? (({ images, ...rest }) => rest)(saved.article) : saved.article;
    const one = await withModel(aiModel, () => reviewOneSurvey({ baseArticle, imageFiles, pdfs: surveyPdfs[k], statisticsFile: inputs[k].files.statistics || null,
      profile: profiles[k], siblings: profiles.filter((_, other) => other !== k), kind: saved.kind, wirelessPercentage: undefined,
      priorCases: verifiedPriorCases(saved.article.text), timed, useAi, election,
      initial: saved.initialArticle?.text ? saved.initialArticle : null }));
    if (keepImages) {
      one.article = { ...one.article, images: saved.article.images };
      one.findings.push(...structuredClone((saved.findings || []).filter(f => String(f.id).startsWith("image-"))));
      if (saved.ai?.imageCheck && one.ai) one.ai = { ...one.ai, imageCheck: saved.ai.imageCheck };
    }
    reviewed.push(one);
  }
  if (reviewed.length > 1) markSiblingImageValues(reviewed.map((r, k) => ({ findings: r.findings, number: profiles[k].number })));
  const judged = await election;
  const issues = r => r.findings.filter(f => f.status === "수치 불일치" || f.status === "내용 불일치").length;
  const updated = members.map((m, k) => {
    const saved = m.result, r = reviewed[k];
    const next = { ...saved, pdfs: surveyPdfs[k], article: r.article, findings: r.findings, ai: r.ai, timings: { ...saved.timings, rejudge: timings },
      rejudge: { at: now, from: saved.created_at, ...(inputs[k].keepImages ? { imagesKept: true } : {}) } };
    if (r.initialArticle) next.initialArticle = r.initialArticle; else delete next.initialArticle;
    if (r.notTarget) next.notTarget = r.notTarget; else delete next.notTarget;
    if (judged) next.election = electionView(judged);
    if (surveyPdfs[k].statistics) next.pdfHealth = pdfHealth(surveyPdfs[k].statistics);
    if (next.group?.members) next.group = { ...next.group, members: next.group.members.map((g, j) => ({ ...g, issues: reviewed[j] ? issues(reviewed[j]) : g.issues })) };
    return next;
  });
  db.exec("BEGIN");
  try {
    updated.forEach((u, k) => write.run(store.packResult(u), u.ai?.model || members[k].result.ai?.model || null, RULE_FINGERPRINT, members[k].id));
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  recordAiCost(updated, "rejudge");
}
app.post("/api/reviews/:id/rejudge", async (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return res.status(404).json({ error: "검토 이력이 없습니다." });
    const result = await rejudgeReview(req.params.id);
    if (!result) return res.status(404).json({ error: "검토 이력이 없습니다." });
    const row = db.prepare("SELECT completed_at, missed_count, rule_version FROM reviews WHERE id=?").get(req.params.id);
    res.json({ ...withMemberNames(result), stale: isStale(row), completed_at: row?.completed_at || null, missed_count: row?.missed_count || 0,
      feedback: db.prepare("SELECT * FROM feedback WHERE review_id=? ORDER BY created_at DESC").all(req.params.id), notes: reviewNotes(req.params.id) });
  } catch (error) { logError("rejudge", error, { review: req.params.id }); failRequest(req, res, error); }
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
  const row = db.prepare("SELECT result_json, completed_at, missed_count, rule_version FROM reviews WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "검토 이력이 없습니다." });
  // stale: 옛 판 프로그램 결과(2026-12-30) — 화면이 POST /api/reviews/:id/rejudge로 최신 규칙 다시 판정을 부른다.
  res.json({ ...withMemberNames(store.readResult(row.result_json)), stale: isStale(row), completed_at: row.completed_at || null, missed_count: row.missed_count || 0, feedback: db.prepare("SELECT * FROM feedback WHERE review_id=? ORDER BY created_at DESC").all(req.params.id),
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
const { reviewNotes, reviewBundleZip } = registerFeedbackRoutes(app, { db, store, failRequest, dataDir, logError });
// 행동 기록(2026-12-08): 화면이 쓰고(로그인), Claude가 의견 전용 열쇠로 읽는다. 검토 꾸러미는 의견 없이도 받는다(최대 10건).
registerSheetRoutes(app, { db, store, activity, failRequest, logError });
registerRecordRoutes(app, { activity, reviewBundleZip, logError, errorLog, aiLedger, db, store });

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
