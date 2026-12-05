// AI 쪽 읽기 실전 시험(2026-12-05). 저장 기사마다 지금 규칙으로 판정 → AI에게 보낼 쪽 고르기 → (실제 AI 호출) →
// 프로그램 위치 확인 → 회색→초록 채택까지 그대로 돌리고, 쪽마다 제안·통과·버림 이유와 바뀐 초록을 적는다.
//   node scripts/ai-page-test.mjs --dry              → AI 없이 고를 쪽만 센다(무료)
//   node scripts/ai-page-test.mjs [--model gpt-5] [--out tmp/aipage-test.json]
// AI 답은 tmp/aipage-test-cache 에 PDF·쪽·모델·지시문 판별로 저장(다시 돌리면 무료).
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// .env 의 OPENAI_API_KEY 등을 읽는다(서버와 같게).
for (const line of (existsSync(join(root, "webservice", ".env")) ? readFileSync(join(root, "webservice", ".env"), "utf8") : "").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
const dry = process.argv.includes("--dry"), modelArg = arg("--model"), outFile = arg("--out") || "tmp/aipage-test.json";

const { createStore } = await import("../webservice/lib/storage.mjs");
const { reviewSources } = await import("../webservice/lib/review.mjs");
const { surveyProfile } = await import("../webservice/lib/surveys.mjs");
const { pagesNeedingAi, verifyPageTables, adoptAiPageGreens, AI_PAGE_LIMIT } = await import("../webservice/lib/aipages.mjs");
const { readTablePagesWithAi, withModel, currentModel, PAGE_READ_VERSION } = await import("../webservice/lib/ai.mjs");
const sha = buf => createHash("sha256").update(buf).digest("hex");

// 대상 기사: regress-reviews.mjs 와 같은 모음(로컬 검토 기록 + 의견 꾸러미), 같은 기사·등록번호는 하나만.
const cases = [];
const dataDir = join(root, "webservice", "data");
if (existsSync(join(dataDir, "history.sqlite"))) {
  const db = new DatabaseSync(join(dataDir, "history.sqlite"));
  const store = createStore({ db, dataDir });
  for (const row of db.prepare("SELECT id, result_json FROM reviews ORDER BY created_at").all()) {
    const result = store.readResult(row.result_json);
    if (result?.article?.text && result.pdfs?.statistics) cases.push({ source: `db:${row.id.slice(0, 8)}`, result, statisticsFile: join(dataDir, row.id, "statistics") });
  }
}
const inbox = join(root, "feedback-inbox");
if (existsSync(inbox)) for (const bundle of readdirSync(inbox)) {
  const dir = join(inbox, bundle);
  if (!statSync(dir).isDirectory()) continue;
  for (const name of readdirSync(dir).filter(n => n.startsWith("사례_"))) {
    const file = join(dir, name, "review.json");
    if (!existsSync(file)) continue;
    const result = JSON.parse(readFileSync(file, "utf8"));
    if (result?.article?.text && result.pdfs?.statistics) cases.push({ source: `${bundle.slice(5, 18)}/${name}`, result, statisticsFile: join(dir, name, "statistics.pdf") });
  }
}
const unique = new Map();
for (const c of cases) if (existsSync(c.statisticsFile)) unique.set(`${c.result.registration_number}|${sha(c.result.article.text)}`, c);
const list = [...unique.values()].map(c => ({ ...c, textHash: sha(c.result.article.text) }));

// 결과통계표는 지금 리더로 다시 읽는다(regress-reviews --reextract 와 같은 캐시).
const extractor = sha(readFileSync(join(root, "webservice", "extract_pdf.py")));
const py = (input, max = 200) => spawnSync(process.env.PYTHON || "python", [join(root, "webservice", "extract_pdf.py")], {
  input: JSON.stringify(input), encoding: "utf8", maxBuffer: max * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
function statisticsOf(c, raw) {
  const cache = join(root, "tmp", "regress-cache", `${sha(raw).slice(0, 16)}-${extractor.slice(0, 12)}.json`);
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8"));
  const out = py({ base64: raw.toString("base64") });
  if (out.status) throw new Error(`다시 읽기 실패 ${c.source}: ${out.stderr.slice(0, 200)}`);
  mkdirSync(dirname(cache), { recursive: true }); writeFileSync(cache, out.stdout);
  return JSON.parse(out.stdout);
}

const cacheDir = join(root, "tmp", "aipage-test-cache");
mkdirSync(cacheDir, { recursive: true });
const report = [];
const total = { cases: 0, withPages: 0, pages: 0, proposed: 0, accepted: 0, rejected: 0, already: 0, adopted: 0, gray: 0, failed: 0, seconds: 0, prompt: 0, completion: 0 };
const reasons = {};

await withModel(modelArg || undefined, async () => {
  const model = currentModel();
  console.log(`모델 ${model} · 쪽 제한 ${AI_PAGE_LIMIT()} · 기사 ${list.length}건${dry ? " · 시험 운전(AI 안 부름)" : ""}`);
  for (const c of list) {
    const raw = readFileSync(c.statisticsFile), pdfSha = sha(raw);
    const statistics = statisticsOf(c, raw);
    statistics.table_values = (statistics.table_values || []).filter(v => v.source !== "ai_page");
    const pdfs = { ...c.result.pdfs, statistics };
    const siblings = list.filter(o => o !== c && o.textHash === c.textHash && o.result.registration_number !== c.result.registration_number).map(o => surveyProfile(o.result.pdfs));
    const kind = c.result.kind || "citation", article = { text: c.result.article.text };
    const findings = reviewSources({ article, pdfs, kind, siblings });
    const gray = findings.filter(f => f.id.startsWith("number-") && f.status === "추가 확인 필요" && f.article).length;
    total.cases++; total.gray += gray;
    const wanted = pagesNeedingAi(statistics, findings, AI_PAGE_LIMIT(), article.text);
    const entry = { source: c.source, reg: c.result.registration_number, gray, pages: [], adopted: [] };
    report.push(entry);
    if (!wanted.length) continue;
    total.withPages++; total.pages += wanted.length;
    if (dry) { entry.pages = wanted.map(page => ({ page })); console.log(`${c.source} ${c.result.registration_number} 회색 ${gray} → 쪽 ${wanted.join(",")}`); continue; }

    const key = page => join(cacheDir, `${pdfSha.slice(0, 24)}-${page}-${model.replace(/[^\w.-]/g, "_")}-${PAGE_READ_VERSION}.json`);
    const known = new Map(wanted.filter(p => existsSync(key(p))).map(p => [p, JSON.parse(readFileSync(key(p), "utf8"))]));
    const missing = wanted.filter(p => !known.has(p));
    if (missing.length) {
      const rendered = py({ base64: raw.toString("base64"), render: missing }, 400);
      if (rendered.status) { console.error(`그림 만들기 실패 ${c.source}`); continue; }
      const started = Date.now();
      const read = await readTablePagesWithAi(JSON.parse(rendered.stdout).images);
      const seconds = (Date.now() - started) / 1000;
      total.seconds += seconds; total.prompt += read.usage?.prompt || 0; total.completion += read.usage?.completion || 0;
      for (const a of read.pages || []) {
        if (a.state === "ok") { known.set(a.page, a.tables); writeFileSync(key(a.page), JSON.stringify(a.tables)); }
        else total.failed++;
      }
      if (read.reason) console.error(`  AI 실패: ${read.reason}`);
      entry.seconds = Math.round(seconds);
    }
    const cells = [];
    for (const number of wanted) {
      const page = statistics.pages.find(p => p.number === number);
      if (!known.has(number)) { entry.pages.push({ page: number, state: "failed" }); continue; }
      const checked = verifyPageTables(page, known.get(number), [...statistics.table_values, ...cells]);
      cells.push(...checked.cells);
      for (const r of checked.rejected) reasons[r.why.replace(/\d+개/, "N개")] = (reasons[r.why.replace(/\d+개/, "N개")] || 0) + 1;
      entry.pages.push({ page: number, tables: known.get(number).length, ...checked.stats, rejectedSample: checked.rejected.slice(0, 8) });
      for (const k of ["proposed", "accepted", "rejected", "already"]) total[k] += checked.stats[k];
    }
    if (cells.length) {
      const before = findings.map(f => ({ ...f }));
      const second = reviewSources({ article, pdfs: { ...pdfs, statistics: { ...statistics, table_values: [...statistics.table_values, ...cells] } }, kind, siblings });
      const adopted = adoptAiPageGreens(findings, second);
      total.adopted += adopted;
      for (const f of findings.filter((f, i) => f.aiPage && before[i].status !== f.status))
        entry.adopted.push({ quote: f.article.quote, near: article.text.slice(Math.max(0, f.article.start - 30), f.article.end + 8).replace(/\s+/g, " "),
          cell: `${f.pdf.page}쪽 ${f.pdf.row ?? ""} / ${f.pdf.column ?? ""} = ${f.pdf.quote ?? ""}`, table: f.pdf.table ?? "" });
    }
    const p = entry.pages.reduce((s, x) => ({ proposed: s.proposed + (x.proposed || 0), accepted: s.accepted + (x.accepted || 0) }), { proposed: 0, accepted: 0 });
    console.log(`${c.source} ${c.result.registration_number} 회색 ${gray} · 쪽 ${wanted.join(",")} · 제안 ${p.proposed} 통과 ${p.accepted} · 새 초록 ${entry.adopted.length}${entry.seconds ? ` · ${entry.seconds}초` : " · 저장본"}`);
  }
});

console.log("\n== 합계 ==");
console.log(JSON.stringify(total));
console.log("버린 이유:", JSON.stringify(reasons));
mkdirSync(dirname(join(root, outFile)), { recursive: true });
writeFileSync(join(root, outFile), JSON.stringify({ total, reasons, report }, null, 1));
console.log(`저장: ${outFile}`);
