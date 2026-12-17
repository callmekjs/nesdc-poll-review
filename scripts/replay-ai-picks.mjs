// AI 답 다시 적용(2026-12-17). 저장된 검토에서 회색으로 남은 숫자에 AI가 골랐던 칸(aiCell)을 지금 규칙(lib/aicells.mjs)에
// 다시 넣어, 규칙을 고친 뒤 무엇이 초록으로 바뀌는지 본다. AI는 부르지 않는다(무료). 빨강은 만들지 않는다(allowRed: false).
//   node scripts/replay-ai-picks.mjs [--since 2026-12-14] [--out tmp/replay.json]
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAiCellPicks, buildAiTables } from "../webservice/lib/aicells.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
const since = arg("--since"), out = arg("--out");
const inbox = process.env.FEEDBACK_INBOX || join(root, "feedback-inbox");

const reviews = new Map();
if (existsSync(inbox)) for (const bundle of readdirSync(inbox)) {
  const dir = join(inbox, bundle);
  if (!statSync(dir).isDirectory()) continue;
  for (const name of readdirSync(dir).filter(n => n.startsWith("사례_"))) {
    const file = join(dir, name, "review.json");
    if (!existsSync(file)) continue;
    try {
      const r = JSON.parse(readFileSync(file, "utf8"));
      if (r?.id && r.article?.text && Array.isArray(r.findings) && (!since || String(r.created_at || "") >= since)) reviews.set(r.id, r);
    } catch {}
  }
}

const flips = [];
let tried = 0;
for (const r of reviews.values()) {
  if (!r.pdfs?.statistics) continue;
  const findings = structuredClone(r.findings);
  const tables = buildAiTables(r.pdfs, { counts: true });
  const picks = [];
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.aiCell?.tableId) continue;
    const table_id = tables.findIndex(t => t.key === f.aiCell.tableId);
    if (table_id < 0) continue;
    picks.push({ id: f.id, table_id, row: f.aiCell.row, column: f.aiCell.column });
  }
  if (!picks.length) continue;
  tried += picks.length;
  applyAiCellPicks(findings, picks, tables, r.article.text, { allowRed: false });
  for (const f of findings) {
    const before = r.findings.find(x => x.id === f.id);
    if (before?.status === f.status) continue;
    const at = f.article.start, text = r.article.text;
    flips.push({ review: r.id.slice(0, 8), number: r.registration_number, quote: f.article.quote, from: before?.status, to: f.status,
      cell: `${f.pdf?.table} / ${f.pdf?.row} / ${f.pdf?.column} ${f.pdf?.quote} (${f.pdf?.page}쪽)`,
      near: text.slice(Math.max(0, at - 50), f.article.end + 20).replace(/\s+/g, " ") });
  }
}
console.log(`검토 ${reviews.size}건 · AI가 골랐던 칸 다시 적용 ${tried}개 · 판정이 바뀐 숫자 ${flips.length}개`);
for (const x of flips) console.log(`  [${x.number} ${x.review}] ${x.quote} ${x.from} → ${x.to}\n      칸: ${x.cell}\n      글: ${x.near}`);
if (out) { mkdirSync(dirname(join(root, out)), { recursive: true }); writeFileSync(join(root, out), JSON.stringify(flips, null, 1)); }
