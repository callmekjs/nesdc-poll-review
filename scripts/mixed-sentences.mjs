// 섞인 문장 점검(2026-12-22 담당자 "한 문장에 하나는 읽고 하나는 못 읽어" 재발 막기). AI는 부르지 않는다(무료).
// 실제 검토 결과에서 같은 문장에 초록(확인된 숫자)과 회색(이유 없이 못 정한 숫자)이 섞인 곳을 찾아, 지금 규칙으로 다시 돌려도
// 남는 것만 모양별로 보여 준다. 새 모양이 보이면 규칙을 고친다(땜질 말고 --grep으로 비슷한 표현부터).
//   node scripts/mixed-sentences.mjs --fetch 1          → 운영 서버에서 최근 1일 검토를 받아(tmp/live-날짜) 점검
//   node scripts/mixed-sentences.mjs --dir tmp/live-1221-1222   → 이미 받은 폴더 점검
//   --out tmp/mixed.json  숫자별 목록 저장
// '남음' 판정: 저장된 결과(그때 AI 포함)에서도 회색이고, 지금 규칙으로 다시 돌려도 회색(초록·연보라·어림·비해당이 아님)인 숫자.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";
import { greenGaps } from "../webservice/lib/gapgreens.mjs";
import { greenGroupCells } from "../webservice/lib/groupcells.mjs";
import { labelGrayCauses, GROUP_LABELS } from "../webservice/lib/graycause.mjs";
import { segments } from "../webservice/lib/numbers.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
const out = arg("--out");
let dir = arg("--dir");

if (arg("--fetch")) {
  const days = Number(arg("--fetch")) || 1;
  const server = (process.env.FEEDBACK_URL || "https://nesdc-poll-review-production.up.railway.app").replace(/\/+$/, "");
  const inbox = process.env.FEEDBACK_INBOX || join(root, "feedback-inbox");
  const token = (process.env.FEEDBACK_TOKEN || "").trim() || readFileSync(process.env.FEEDBACK_TOKEN_FILE || join(inbox, ".token"), "utf8").trim();
  const call = (path, init = {}) => fetch(server + path, { ...init, signal: AbortSignal.timeout(120_000),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers } });
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const events = [];
  for (let after = 0, i = 0; i < 500; i++) {
    const r = await call(`/api/activity?after=${after}`);
    if (!r.ok) throw new Error(`행동 기록을 읽지 못했습니다(서버 응답 ${r.status}).`);
    const j = await r.json(), list = j.events || [];
    if (!list.length) break;
    events.push(...list);
    const next = j.next ?? list.at(-1).id;
    if (next == null || next === after) break;
    after = next;
  }
  const ids = [...new Set(events.filter(e => e.type === "review_done" && e.at >= since).map(e => e.review_id).filter(Boolean))];
  dir = join(root, "tmp", `live-${new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "")}`);
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < ids.length; i += 10) {
    const r = await call("/api/review-bundle", { method: "POST", body: JSON.stringify({ ids: ids.slice(i, i + 10) }) });
    if (!r.ok) { console.error(`검토 꾸러미를 받지 못했습니다(서버 응답 ${r.status}).`); continue; }
    const name = `live-${i}.zip`;
    writeFileSync(join(dir, name), Buffer.from(await r.arrayBuffer()));
    spawnSync(process.execPath, [join(root, "scripts", "feedback-inbox.mjs"), "--all", "--zip=" + name], { env: { ...process.env, FEEDBACK_INBOX: dir }, encoding: "utf8" });
  }
  console.log(`최근 ${days}일 검토 ${ids.length}건을 ${dir}에 받았습니다.`);
}
if (!dir) { console.error("--fetch 일수 또는 --dir 폴더를 주세요."); process.exit(1); }

const reviews = new Map();
for (const b of readdirSync(dir)) {
  const d = join(dir, b);
  if (!statSync(d).isDirectory()) continue;
  for (const n of readdirSync(d).filter(n => n.startsWith("사례_"))) {
    const f = join(d, n, "review.json");
    if (!existsSync(f)) continue;
    try { const r = JSON.parse(readFileSync(f, "utf8")); if (r?.article?.text && r.findings && r.pdfs?.statistics) reviews.set(`${r.id}|${r.registration_number}`, r); } catch {}
  }
}

const isPct = f => f.id?.startsWith("number-") && f.article && /%$/.test(f.article.quote || "");
const resolved = f => f.status === "충족·일치" || f.outsidePdf || f.status === "비해당" || f.comparisonReason === "approximate_expression" || /불일치/.test(f.status);
const rows = [];
let sentencesMixed = 0, numbers = 0, grays = 0;
for (const r of reviews.values()) {
  const text = r.article.text;
  const stored = structuredClone(r.findings);
  labelGrayCauses(stored, { statistics: r.pdfs.statistics, articleText: text, aiUsed: r.ai?.numberCheck?.state === "used" });
  const pdfs = { ...r.pdfs, statistics: { ...r.pdfs.statistics, table_values: (r.pdfs.statistics.table_values || []).filter(v => v.source !== "ai_page") } };
  const now = reviewSources({ article: { text }, pdfs, kind: r.kind || "citation", siblings: [] });
  greenNamedCells(now, pdfs.statistics, text);
  greenGaps(now, text);
  greenGroupCells(now, pdfs.statistics, text);
  const nowAt = new Map(now.filter(f => f.article).map(f => [`${f.article.start}|${f.article.quote}`, f]));
  const own = stored.filter(f => isPct(f) && (!f.scope || f.scope === "own") && !f.outsidePdf);
  numbers += own.length;
  for (const s of segments(text)) {
    const inS = own.filter(f => f.article.start >= s.start && f.article.start < s.end);
    const green = inS.filter(f => f.status === "충족·일치" || nowAt.get(`${f.article.start}|${f.article.quote}`)?.status === "충족·일치");
    const left = inS.filter(f => f.status === "추가 확인 필요" && !resolved(nowAt.get(`${f.article.start}|${f.article.quote}`) || f));
    grays += inS.filter(f => f.status === "추가 확인 필요").length;
    if (!green.length || !left.length) continue;
    sentencesMixed++;
    for (const f of left) rows.push({ number: r.registration_number, review: String(r.id).slice(0, 8), quote: f.article.quote,
      cause: f.grayCause ? `${f.grayCause.groupLabel}${f.grayCause.label && f.grayCause.label !== f.grayCause.groupLabel ? " — " + f.grayCause.label : ""}` : "?",
      group: f.grayCause?.group, greens: green.map(g => g.article.quote).join(","), sentence: text.slice(s.start, s.end).replace(/\s+/g, " ").trim() });
  }
}
// 같은 기사를 여러 번 검토한 것은 하나로(문장+숫자).
const unique = [...new Map(rows.map(x => [`${x.sentence}|${x.quote}`, x])).values()];
console.log(`검토 ${reviews.size}건 · 이번 조사 % 숫자 ${numbers}개 · 회색 ${grays}개`);
console.log(`섞인 문장에 남은 회색: ${rows.length}개(중복 빼면 숫자 ${unique.length}개, 문장 ${new Set(unique.map(x => x.sentence)).size}개)`);
const by = new Map();
for (const x of unique) by.set(x.cause, (by.get(x.cause) || 0) + 1);
for (const [k, v] of [...by].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(4)}  ${k}`);
console.log("\n[문장별]");
const bySentence = new Map();
for (const x of unique) { if (!bySentence.has(x.sentence)) bySentence.set(x.sentence, []); bySentence.get(x.sentence).push(x); }
for (const [s, xs] of bySentence) console.log(`■ ${xs[0].number} 초록 ${xs[0].greens} | 회색 ${xs.map(x => `${x.quote}(${x.cause})`).join(" ")}\n   ${s.slice(0, 200)}`);
if (out) { writeFileSync(join(root, out), JSON.stringify(unique, null, 1)); console.log(`\n목록: ${join(root, out)}`); }
void GROUP_LABELS;
