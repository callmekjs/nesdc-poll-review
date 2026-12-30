// 저장 기사 회귀 측정기(2026-12-02). 규칙을 고친 뒤 "초록 감소 0·새 빨강 0"을 확인한다. AI는 부르지 않는다(무료).
//   node scripts/regress-reviews.mjs --save tmp/base.json       → 지금 규칙의 판정을 저장
//   node scripts/regress-reviews.mjs --against tmp/base.json    → 저장본과 비교해 바뀐 숫자를 보여 줌
//   --reextract  결과통계표를 PDF에서 다시 읽는다(extract_pdf.py를 고쳤을 때). 결과는 tmp/regress-cache에 보관.
//   --causes  회색 숫자에 원인 이름표(lib/graycause.mjs)를 붙여 지금 규칙 기준으로 센다(AI 없이, 2026-12-23). --out 파일로 목록 저장.
//   --grep "정규식"  숫자 앞뒤 글자(앞 40·뒤 15)가 맞는 숫자를 모두 판정·이유와 함께 보여 준다(2026-12-22 담당자 결정 '라':
//                    의견 하나를 고칠 때 저장 기사 전체에서 비슷한 표현을 먼저 찾아 같이 고친다 — 표현 하나씩 땜질하지 않기).
//                    예: --grep "웃[돌돈도]|선을\s*넘"  /  --grep "주\s*전"  (--status 회색|빨강|초록 으로 좁힐 수 있음)
// 대상: webservice/data/history.sqlite의 검토 기록 + feedback-inbox/*/사례_*/review.json. 같은 기사·같은 등록번호는 하나만.
// AI 쪽 읽기로 더해진 칸(source "ai_page")은 빼고 프로그램 판정만 잰다.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createStore } from "../webservice/lib/storage.mjs";
import { reviewSources } from "../webservice/lib/review.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";
import { greenGaps } from "../webservice/lib/gapgreens.mjs";
import { greenGroupCells } from "../webservice/lib/groupcells.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";
import { labelGrayCauses } from "../webservice/lib/graycause.mjs";
import { guardForeignBlocks } from "../webservice/lib/foreignblock.mjs";
import { unifyCompatChars } from "../webservice/lib/numbers.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
const saveTo = arg("--save"), against = arg("--against"), reextract = process.argv.includes("--reextract");
const causes = process.argv.includes("--causes"), causesOut = arg("--out"), causeList = [];
const grep = arg("--grep") ? new RegExp(arg("--grep")) : null, onlyStatus = arg("--status");
const sha = text => createHash("sha256").update(text).digest("hex");

const cases = [];
// 1) 로컬 검토 기록
const dataDir = process.env.REGRESS_DATA_DIR || join(root, "webservice", "data");
if (existsSync(join(dataDir, "history.sqlite"))) {
  const db = new DatabaseSync(join(dataDir, "history.sqlite"));
  const store = createStore({ db, dataDir });
  for (const row of db.prepare("SELECT id, result_json FROM reviews ORDER BY created_at").all()) {
    const result = store.readResult(row.result_json);
    if (!result?.article?.text || !result.pdfs) continue;
    result.article.raw = result.article.text; result.article.text = unifyCompatChars(result.article.text); // 서버와 같게(2026-12-29), 기사 구분 지문은 원래 글자로
    cases.push({ source: `db:${row.id.slice(0, 8)}`, result, statisticsFile: join(dataDir, row.id, "statistics") });
  }
}
// 2) 의견 꾸러미
const inbox = process.env.FEEDBACK_INBOX || join(root, "feedback-inbox");
if (existsSync(inbox)) for (const bundle of readdirSync(inbox)) {
  const dir = join(inbox, bundle);
  if (!statSync(dir).isDirectory()) continue;
  for (const name of readdirSync(dir).filter(n => n.startsWith("사례_"))) {
    const file = join(dir, name, "review.json");
    if (!existsSync(file)) continue;
    const result = JSON.parse(readFileSync(file, "utf8"));
    if (!result?.article?.text || !result.pdfs) continue;
    result.article.raw = result.article.text; result.article.text = unifyCompatChars(result.article.text);
    cases.push({ source: `${bundle.slice(5, 18)}/${name}`, result, statisticsFile: join(dir, name, "statistics.pdf") });
  }
}

// 같은 기사·같은 등록번호는 가장 나중 것 하나만(규칙이 같으면 판정도 같다).
const unique = new Map();
for (const c of cases) unique.set(`${c.result.registration_number}|${sha(c.result.article.raw ?? c.result.article.text)}`, c);
const list = [...unique.entries()].map(([key, c]) => ({ key, ...c, textHash: sha(c.result.article.raw ?? c.result.article.text) }));

const extractor = sha(readFileSync(join(root, "webservice", "extract_pdf.py")));
const cacheDir = join(root, "tmp", "regress-cache");
function statisticsOf(c) {
  const saved = c.result.pdfs.statistics;
  if (!saved) return saved;
  if (reextract && existsSync(c.statisticsFile)) {
    const raw = readFileSync(c.statisticsFile);
    const cache = join(cacheDir, `${sha(raw).slice(0, 16)}-${extractor.slice(0, 12)}.json`);
    if (existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8"));
    const out = spawnSync(process.env.PYTHON || "python", [join(root, "webservice", "extract_pdf.py")], {
      input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });
    if (out.status === 0) { mkdirSync(cacheDir, { recursive: true }); writeFileSync(cache, out.stdout); return JSON.parse(out.stdout); }
    console.error(`다시 읽기 실패 ${c.source}: ${out.stderr.slice(0, 200)}`);
  }
  return { ...saved, table_values: (saved.table_values || []).filter(v => v.source !== "ai_page") };
}

const outcome = {};
for (const c of list) {
  const pdfs = { ...c.result.pdfs, statistics: statisticsOf(c) };
  const siblings = list.filter(o => o !== c && o.textHash === c.textHash && o.result.registration_number !== c.result.registration_number)
    .map(o => surveyProfile(o.result.pdfs));
  const findings = reviewSources({ article: { text: c.result.article.text }, pdfs, kind: c.result.kind || "citation", siblings });
  greenNamedCells(findings, pdfs.statistics, c.result.article.text); // 서버와 같은 순서(2026-12-17 회색 2단계)
  greenGaps(findings, c.result.article.text);
  greenGroupCells(findings, pdfs.statistics, c.result.article.text);
  guardForeignBlocks(findings, c.result.article.text, pdfs);
  if (causes) {
    labelGrayCauses(findings, { statistics: pdfs.statistics, articleText: c.result.article.text, aiUsed: false });
    for (const f of findings) if (f.grayCause) causeList.push({ source: c.source, number: c.result.registration_number, quote: f.article.quote,
      near: c.result.article.text.slice(Math.max(0, f.article.start - 50), f.article.end + 20).replace(/\s+/g, " "), ...f.grayCause });
  }
  outcome[c.key] = { source: c.source, items: findings.filter(f => f.article).map(f => ({
    id: f.id, at: f.article.start, quote: f.article.quote, status: f.status, outside: Boolean(f.outsidePdf), reason: f.comparisonReason || "",
    wide: c.result.article.text.slice(Math.max(0, f.article.start - 40), f.article.end + 15).replace(/\s+/g, " "),
    near: c.result.article.text.slice(Math.max(0, f.article.start - 25), f.article.end + 5).replace(/\s+/g, " "),
    detail: process.env.REGRESS_DETAIL ? f.detail : undefined,
    cell: f.pdf ? `${f.pdf.page}쪽 ${f.pdf.row ?? ""}/${f.pdf.column ?? ""} ${f.pdf.quote ?? ""}` : "" })) };
}

const count = (o, status) => Object.values(o).reduce((n, c) => n + c.items.filter(i => i.status === status).length, 0);
const GREEN = "충족·일치", RED_SET = new Set(["수치 불일치", "내용 불일치", "누락 의심"]);
console.log(`기사 ${list.length}건 · 초록 ${count(outcome, GREEN)} · 빨강(수치) ${count(outcome, "수치 불일치")}`);
if (causes) {
  const tally = {};
  for (const x of causeList) { const k = `${x.group} · ${x.code} · ${x.label}`; tally[k] = (tally[k] || 0) + 1; }
  console.log(`회색 ${causeList.length}개 (지금 규칙, AI 없음)`);
  for (const [k, n] of Object.entries(tally).sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(6), k);
  if (causesOut) { mkdirSync(dirname(join(root, causesOut)), { recursive: true }); writeFileSync(join(root, causesOut), JSON.stringify(causeList, null, 1)); }
}
if (grep) {
  const colorOf = i => i.status === GREEN ? "초록" : i.status === "수치 불일치" || i.status === "내용 불일치" ? "빨강" : i.outside ? "연보라" : i.status === "추가 확인 필요" ? (i.reason === "approximate_expression" ? "어림" : "회색") : "비해당";
  const hits = Object.values(outcome).flatMap(c => c.items.filter(i => i.id.startsWith("number-") && grep.test(i.wide)).map(i => ({ c, i, color: colorOf(i) })))
    .filter(h => !onlyStatus || onlyStatus.split("|").includes(h.color));
  const tally = {}; for (const h of hits) tally[h.color] = (tally[h.color] || 0) + 1;
  console.log(`--grep 맞은 숫자 ${hits.length}개 ${JSON.stringify(tally)}`);
  for (const h of hits) console.log(`[${h.color}] ${h.c.source} ${h.i.quote} ${h.i.reason} "…${h.i.wide}…"${h.i.detail ? `\n    ${h.i.cell} · ${h.i.detail}` : ""}`);
}
if (saveTo) { mkdirSync(dirname(join(root, saveTo)), { recursive: true }); writeFileSync(join(root, saveTo), JSON.stringify(outcome)); console.log(`저장: ${saveTo}`); }
if (against) {
  const base = JSON.parse(readFileSync(join(root, against), "utf8"));
  let lost = 0, newRed = 0, newGreen = 0, lavender = 0, unLavender = 0;
  for (const [key, now] of Object.entries(outcome)) {
    const before = base[key];
    if (!before) { console.log(`(새 기사) ${now.source}`); continue; }
    const keyOf = i => i.id.startsWith("check-") ? i.id : `${i.at}|${i.quote}|${i.id.split("-")[0]}`;
    const old = new Map(before.items.map(i => [keyOf(i), i]));
    for (const item of now.items) {
      const prev = old.get(keyOf(item));
      if (prev && prev.status === item.status && prev.outside !== undefined && Boolean(prev.outside) !== item.outside) {
        // 연보라(PDF에 원래 없는 정보) 표시가 새로 붙거나 떨어진 숫자(2026-12-06 추가)
        item.outside ? lavender++ : unLavender++;
        console.log(`[${item.outside ? "연보라 새로" : "연보라 해제"}] ${now.source} ${item.quote} "…${item.near}…" ${item.status}`);
        continue;
      }
      if (!prev || prev.status === item.status) continue;
      const tag = prev.status === GREEN ? (lost++, "초록 감소") : RED_SET.has(item.status) ? (newRed++, "새 빨강") : item.status === GREEN ? (newGreen++, "새 초록") : "변경";
      console.log(`[${tag}] ${now.source} ${item.quote} "…${item.near}…" ${prev.status} → ${item.status} ${item.cell}`);
    }
  }
  console.log(`GREEN_LOST=${lost} NEW_RED=${newRed} NEW_GREEN=${newGreen} NEW_LAVENDER=${lavender} LAVENDER_REMOVED=${unLavender}`);
}
