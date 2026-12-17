// 회색 원인 집계표(2026-12-17). 저장된 검토 결과의 회색 숫자에 원인 이름표(lib/graycause.mjs)를 붙여 원인별로 센다.
// AI는 부르지 않는다(무료). 판정은 저장된 그대로 쓴다(그때 AI 결과 포함).
//   node scripts/gray-causes.mjs                      → 의견 꾸러미 전체
//   node scripts/gray-causes.mjs --since 2026-12-14   → 그날 이후 검토만
//   node scripts/gray-causes.mjs --out tmp/gray.json  → 숫자별 목록도 저장
// 대상: FEEDBACK_INBOX(기본 feedback-inbox)/*/사례_*/review.json + webservice/data/history.sqlite. 같은 검토 id는 하나만.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { labelGrayCauses, GROUP_LABELS } from "../webservice/lib/graycause.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
const since = arg("--since"), out = arg("--out");
const inbox = process.env.FEEDBACK_INBOX || join(root, "feedback-inbox");

const reviews = new Map();
const add = result => {
  if (!result?.id || !result.article?.text || !Array.isArray(result.findings)) return;
  if (since && String(result.created_at || "") < since) return;
  reviews.set(result.id, result);
};
if (existsSync(inbox)) for (const bundle of readdirSync(inbox)) {
  const dir = join(inbox, bundle);
  if (!statSync(dir).isDirectory()) continue;
  for (const name of readdirSync(dir).filter(n => n.startsWith("사례_"))) {
    const file = join(dir, name, "review.json");
    if (existsSync(file)) try { add(JSON.parse(readFileSync(file, "utf8"))); } catch {}
  }
}
const dbFile = join(root, "webservice", "data", "history.sqlite");
if (existsSync(dbFile)) {
  const { DatabaseSync } = await import("node:sqlite");
  const { createStore } = await import("../webservice/lib/storage.mjs");
  const db = new DatabaseSync(dbFile);
  const store = createStore({ db, dataDir: join(root, "webservice", "data") });
  for (const row of db.prepare("SELECT id, result_json FROM reviews").all()) {
    try { const r = store.readResult(row.result_json); add({ id: row.id, ...r }); } catch {}
  }
}

const rows = [];
let numbers = 0, green = 0, red = 0;
for (const r of reviews.values()) {
  const findings = structuredClone(r.findings);
  labelGrayCauses(findings, { statistics: r.pdfs?.statistics, articleText: r.article.text, aiUsed: r.ai?.numberCheck?.state === "used" });
  let agency = "";
  try { agency = surveyProfile(r.pdfs || {}).agency || ""; } catch {}
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || !f.article || f.outsidePdf) continue;
    if (f.scope && f.scope !== "own" && f.status !== "추가 확인 필요") continue;
    numbers++;
    if (f.status === "충족·일치") green++;
    if (f.status === "수치 불일치") red++;
    if (!f.grayCause) continue;
    const at = f.article.start, text = r.article.text;
    rows.push({ review: r.id.slice(0, 8), number: r.registration_number, agency, created: String(r.created_at || "").slice(0, 10),
      quote: f.article.quote, near: text.slice(Math.max(0, at - 30), f.article.end + 8).replace(/\s+/g, " "), ...f.grayCause });
  }
}

const count = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
const pct = n => rows.length ? `${Math.round(n / rows.length * 1000) / 10}%` : "-";
console.log(`검토 ${reviews.size}건${since ? ` (${since} 이후)` : ""} · 이번 조사 기사 숫자 ${numbers}개 · 초록 ${green} · 빨강 ${red} · 회색 ${rows.length}`);
console.log("\n[1] 큰 묶음");
for (const [g, n] of count(rows, x => x.group)) console.log(`  ${String(n).padStart(5)}  ${pct(n).padStart(6)}  ${GROUP_LABELS[g]}`);
console.log("\n[2] 묶음 안 자세한 이유 (5개 이상)");
for (const g of Object.keys(GROUP_LABELS)) {
  const part = rows.filter(x => x.group === g);
  if (!part.length) continue;
  console.log(`  ■ ${GROUP_LABELS[g]} (${part.length})`);
  const key = g !== "not_compared" && g !== "rule_only" ? x => x.label
    : x => x.rule.guardLabel ? `${x.rule.label} — ${x.rule.guardLabel}` : x.rule.label;
  for (const [k, n] of count(part, key)) if (n >= 5) console.log(`      ${String(n).padStart(5)}  ${k}`);
}
console.log("\n[3] AI까지 갔는데 회색인 숫자 가운데 결과표에 같은 값 칸이 있는 것: 문장에 그 칸의 줄·칸 이름이 있는가");
const fixable = rows.filter(x => x.sameValueCells > 0 && /^ai_/.test(x.group));
const NAMED = { both: "줄·칸 이름 모두 문장에 있음", column_total: "칸 이름 있음(전체 줄)", column: "칸 이름만 있음", none: "줄·칸 이름 모두 문장에 없음" };
for (const [k, n] of count(fixable, x => x.named)) console.log(`  ${String(n).padStart(5)}  ${NAMED[k] || k}`);
console.log("\n[4] 조사기관별 (회색 많은 순)");
for (const [k, n] of count(rows, x => x.agency || x.number || "?").slice(0, 15)) {
  const part = rows.filter(x => (x.agency || x.number || "?") === k);
  const top = count(part, x => x.group)[0];
  console.log(`  ${String(n).padStart(5)}  ${k} — 가장 많은 묶음: ${GROUP_LABELS[top[0]]} ${top[1]}`);
}
if (out) {
  mkdirSync(dirname(join(root, out)), { recursive: true });
  writeFileSync(join(root, out), JSON.stringify(rows, null, 1));
  console.log(`\n숫자별 목록: ${join(root, out)}`);
}
