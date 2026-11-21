import "./lib/env.mjs";
import express from "express";
import { launchBrowser } from "./lib/browser.mjs";
import { guardedGoto } from "./lib/urlguard.mjs";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { checkArticleUrl, DEFAULT_CHECKLISTS } from "./lib/highlight.mjs";
import { NOISE_SELECTORS, readArticleInPage } from "./lib/articletext.mjs";
import { reviewSources, applyAiSuggestions } from "./lib/review.mjs";
import { computeAccuracy } from "./lib/accuracy.mjs";
import { discoverArticles } from "./lib/discover.mjs";
import { suggestEvidence } from "./lib/ai.mjs";
import { createLogin, passwordProblem } from "./lib/auth.mjs";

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
if (!db.prepare("PRAGMA table_info(reviews)").all().some(row => row.name === "completed_at")) db.exec("ALTER TABLE reviews ADD COLUMN completed_at TEXT");
// 도구가 아예 표시하지 못한 수치·항목 수(담당자 입력) — 정확도의 분모·오답에 더한다.
if (!db.prepare("PRAGMA table_info(reviews)").all().some(row => row.name === "missed_count")) db.exec("ALTER TABLE reviews ADD COLUMN missed_count INTEGER DEFAULT 0");
for (const column of ["wrong_location", "corrected_location"]) {
  if (!db.prepare("PRAGMA table_info(feedback)").all().some(row => row.name === column)) db.exec(`ALTER TABLE feedback ADD COLUMN ${column} TEXT`);
}

const app = express();
const authProblem = passwordProblem();
if (authProblem) { console.error(authProblem); process.exit(1); }
app.get("/healthz", (_req, res) => res.type("text/plain").send("ok"));
// 배포 서비스(Railway 등)의 프록시 뒤에서 실제 접속 주소를 알기 위함(로그인 실패 횟수 제한에 사용).
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
if (process.env.APP_PASSWORD) {
  const login = createLogin({ password: process.env.APP_PASSWORD, user: process.env.APP_USER || "nesdc" });
  app.get("/login", login.showLogin);
  app.post("/login", express.urlencoded({ extended: false, limit: "4kb" }), login.submitLogin);
  app.post("/logout", login.logout);
  app.use(login.guard);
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

// 같은 PDF(sha256)는 다시 추출하지 않는다 — 기사 자동 찾기 때 추출한 결과를 검토 시작 때 그대로 쓴다(2026-11-21).
const extractCache = new Map();
async function pdfExtract(file) {
  if (extractCache.has(file.sha256)) return structuredClone(extractCache.get(file.sha256));
  const result = await pdfExtractRaw(file);
  extractCache.set(file.sha256, result);
  if (extractCache.size > 30) extractCache.delete(extractCache.keys().next().value);
  return structuredClone(result);
}
function pdfExtractRaw(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.PYTHON || "python", [join(root, "extract_pdf.py")],
      { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => child.kill(), 180000);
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
    child.stdin.end(JSON.stringify({ base64: file.raw.toString("base64") }));
  });
}

function safeUrl(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("http(s) 기사 URL만 사용할 수 있습니다.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.|::1$|fc|fd|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) throw new Error("내부 주소는 기사 URL로 사용할 수 없습니다.");
  return url.href;
}

const ARTICLE_SELECTORS = ["#article-view-content-div", "#articleBody", "#article-body", "#articleBodyContents", ".article_body", ".article-veiw-body"];

async function captureUrl(url) {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await guardedGoto(page, safeUrl(url), { waitUntil: "domcontentloaded", timeout: 30000 });
    // 한국 언론사 CMS에서 흔히 쓰는 본문 id를 먼저 찾고(천지일보 등 다수 지역지가 쓰는
    // "article-view-content-div" 포함), 그래도 없으면 <article>이 여러 개 있을 수 있어
    // (예: 상단 날짜 위젯도 <article>인 경우) 그중 텍스트가 가장 긴 것을 고른다
    // (2026-11-20: 천지일보 실제 기사에서 첫 번째 <article>이 날짜 위젯뿐이라 본문을
    // 못 찾던 문제를 고침). 본문 안의 관련기사·저작권·광고는 지운다(lib/articletext.mjs).
    const text = await page.evaluate(readArticleInPage, { selectors: ARTICLE_SELECTORS, noise: NOISE_SELECTORS });
    return {
      text, ...(await page.evaluate(() => ({ title: document.title || "",
        outlet: document.querySelector('meta[property="og:site_name"]')?.content || "",
        published_at: document.querySelector('meta[property="article:published_time"]')?.content || "" }))),
    };
  } finally { await browser.close(); }
}

function htmlToText(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\s+/g, " ").trim();
}

function verifiedPriorCases(articleText) {
  const words = [...new Set(articleText.match(/[가-힣]{3,}/g) || [])].slice(0, 15);
  if (!words.length) return [];
  const rows = db.prepare("SELECT error_type, corrected_quote, note FROM feedback WHERE verified=1 ORDER BY created_at DESC LIMIT 100").all();
  return rows.filter(row => words.some(word => `${row.corrected_quote || ""} ${row.note || ""}`.includes(word))).slice(0, 3);
}

app.get("/api/checklists", (_req, res) => res.json(DEFAULT_CHECKLISTS));
app.post("/api/check", async (req, res) => {
  try {
    const { url, kind, wirelessPercentage, tableValues } = req.body || {};
    if (!url || !["initial", "citation", undefined].includes(kind)) return res.status(400).json({ error: "기사 URL과 검토 모드를 확인하세요." });
    res.json(await checkArticleUrl({ url: safeUrl(url), kind: kind || "initial", wirelessPercentage, tableValues: tableValues || [] }));
  } catch (error) { res.status(400).json({ error: error.message }); }
});

app.post("/api/reviews", async (req, res) => {
  try {
    const { kind = "initial", url, files = {}, wirelessPercentage } = req.body || {};
    if (!["initial", "citation"].includes(kind)) throw new Error("검토 모드를 확인하세요.");
    const id = randomUUID();
    const uploads = {};
    for (const role of ["registration", "questionnaire", "statistics", "articlePdf", "articleHtml"]) uploads[role] = uploaded(files[role], role);
    if (!uploads.registration || !uploads.questionnaire || !uploads.statistics) throw new Error("등록현황·질문지·결과통계표 PDF 3개를 올려주세요.");
    for (const role of ["registration", "questionnaire", "statistics", "articlePdf"]) {
      if (uploads[role] && !uploads[role].raw.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error(`${role}: PDF 파일이 아닙니다.`);
    }
    const pdfs = {};
    for (const role of ["registration", "questionnaire", "statistics"]) {
      pdfs[role] = { ...(await pdfExtract(uploads[role])), name: uploads[role].name, sha256: uploads[role].sha256 };
    }
    let article;
    if (uploads.articlePdf) {
      const extracted = await pdfExtract(uploads.articlePdf);
      article = { text: extracted.pages.map(p => p.text).join("\n"), title: uploads.articlePdf.name, source: "pdf", pages: extracted.pages };
    } else if (uploads.articleHtml) {
      article = { text: htmlToText(uploads.articleHtml.raw.toString("utf8")), title: uploads.articleHtml.name, source: "html" };
    } else if (url) {
      article = { ...(await captureUrl(url)), url: safeUrl(url), source: "url-copy" };
    } else throw new Error("기사 URL 또는 기사 PDF/HTML을 입력하세요.");
    article.captured_at = new Date().toISOString();
    const findings = reviewSources({ article, pdfs, kind,
      wirelessPercentage: wirelessPercentage === null || wirelessPercentage === undefined || wirelessPercentage === "" ? undefined : Number(wirelessPercentage) });
    const priorCases = verifiedPriorCases(article.text);
    const ai = await suggestEvidence(article, pdfs, findings, priorCases);
    applyAiSuggestions(findings, ai, article, pdfs);
    const result = { id, kind, article, pdfs, findings, ai, priorCases, created_at: article.captured_at,
      registration_number: pdfs.registration.pages.map(p => p.text).join(" ").match(/등록\s*(?:글)?번호\s*[:：]?\s*(\d{4,6})/)?.[1] || null,
      files: Object.fromEntries(Object.entries(uploads).filter(([, file]) => file).map(([role, file]) => [role, { name: file.name, sha256: file.sha256 }])) };
    const reviewDir = join(dataDir, id);
    await mkdir(reviewDir);
    for (const [role, file] of Object.entries(uploads)) if (file) await writeFile(join(reviewDir, role), file.raw);
    db.prepare("INSERT INTO reviews (id, created_at, registration_number, article_url, article_sha256, kind, model, rule_version, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, result.created_at, result.registration_number, article.url || null,
        createHash("sha256").update(article.text).digest("hex"), kind, ai.model, "review-1", JSON.stringify(result));
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});

app.get("/api/reviews", (_req, res) => {
  res.json(db.prepare("SELECT id, created_at, registration_number, article_url, kind, model FROM reviews ORDER BY created_at DESC LIMIT 100").all());
});
app.get("/api/reviews/:id", (req, res) => {
  const row = db.prepare("SELECT result_json, completed_at, missed_count FROM reviews WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "검토 이력이 없습니다." });
  res.json({ ...JSON.parse(row.result_json), completed_at: row.completed_at || null, missed_count: row.missed_count || 0, feedback: db.prepare("SELECT * FROM feedback WHERE review_id=? ORDER BY created_at DESC").all(req.params.id) });
});
app.get("/api/reviews/:id/files/:role", async (req, res) => {
  if (!/^[0-9a-f-]{36}$/.test(req.params.id) || !["registration", "questionnaire", "statistics", "articlePdf"].includes(req.params.role)) return res.sendStatus(404);
  if (!db.prepare("SELECT 1 FROM reviews WHERE id=?").get(req.params.id)) return res.sendStatus(404);
  try { res.type("pdf").send(await readFile(join(dataDir, req.params.id, req.params.role))); }
  catch { res.sendStatus(404); }
});
app.post("/api/reviews/:id/feedback", (req, res) => {
  const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(req.params.id);
  if (!row) return res.sendStatus(404);
  const result = JSON.parse(row.result_json);
  const { finding_id, corrected_status, error_type, corrected_quote, note, verified } = req.body || {};
  if (!result.findings.some(f => f.id === finding_id) || !["충족·일치", "누락 의심", "수치 불일치", "내용 불일치", "추가 확인 필요", "비해당", "추출 실패"].includes(corrected_status)) return res.status(400).json({ error: "수정 항목과 판정을 확인하세요." });
  const quote = String(corrected_quote || "").slice(0, 500);
  if (verified && (!quote || ![result.article.text, ...Object.values(result.pdfs).flatMap(pdf => pdf.pages.map(p => p.text))].some(text => text.includes(quote)))) return res.status(400).json({ error: "검증된 사례에는 원문에 실제로 있는 근거 구절이 필요합니다." });
  const original = result.findings.find(f => f.id === finding_id);
  const wrongLocation = JSON.stringify({ article: original.article, pdf: original.pdf });
  let correctedLocation = null;
  if (quote) {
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

// 등록현황(필수)·질문지·결과통계표로 최초/인용 공표 기사를 찾아 후보를 돌려준다(2026-11-21).
app.post("/api/discover", async (req, res) => {
  try {
    const { kind = "initial", files = {} } = req.body || {};
    const registration = uploaded(files.registration, "registration");
    if (!registration) throw new Error("등록현황 PDF를 먼저 올려주세요.");
    const pdfs = {};
    for (const role of ["registration", "questionnaire", "statistics"]) {
      const file = role === "registration" ? registration : uploaded(files[role], role);
      if (!file) continue;
      if (!file.raw.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error(`${role}: PDF 파일이 아닙니다.`);
      pdfs[role] = await pdfExtract(file);
    }
    res.json(await discoverArticles({ pdfs, kind: kind === "citation" ? "citation" : "initial" }));
  } catch (error) { res.status(400).json({ error: error.message }); }
});

app.post("/api/reviews/:id/complete", (req, res) => {
  if (!db.prepare("SELECT 1 FROM reviews WHERE id=?").get(req.params.id)) return res.sendStatus(404);
  const completedAt = req.body?.completed === false ? null : new Date().toISOString();
  const missed = Number(req.body?.missed_count ?? 0);
  if (!Number.isInteger(missed) || missed < 0 || missed > 1000) return res.status(400).json({ error: "표시 못한 개수는 0 이상의 정수로 적어 주세요." });
  db.prepare("UPDATE reviews SET completed_at=?, missed_count=? WHERE id=?").run(completedAt, completedAt ? missed : 0, req.params.id);
  res.json({ id: req.params.id, completed_at: completedAt, missed_count: completedAt ? missed : 0 });
});
app.get("/api/accuracy", (_req, res) => {
  const reviews = db.prepare("SELECT id, created_at, registration_number, article_url, completed_at, missed_count, result_json FROM reviews ORDER BY created_at DESC").all()
    .map(({ result_json, ...row }) => ({ ...row, result: JSON.parse(result_json) }));
  res.json(computeAccuracy(reviews, db.prepare("SELECT review_id, finding_id, created_at, corrected_status, error_type, note FROM feedback").all()));
});

const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || "127.0.0.1";
app.listen(port, host, () => console.log(`검토 웹서비스: http://${host}:${port}`));
