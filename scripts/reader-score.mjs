// 결과통계표(_3) 읽기 성적표(2026-12-04): feedback-inbox 의 서로 다른 statistics.pdf 를 지금 리더로 읽어
// 쪽마다 "글자 속 소수 숫자 중 표 칸(%)으로 정리된 비율"을 낸다.
//   node scripts/reader-score.mjs [--fresh] [--save F] [--against F]
// --fresh: tmp/reextract 캐시를 무시하고 다시 읽기. --against: 쪽별 칸 수가 줄어든 쪽을 [감소]로 출력하고 종료코드 1.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const fresh = args.includes("--fresh"), root = "feedback-inbox", cacheDir = join("tmp", "reextract");
mkdirSync(cacheDir, { recursive: true });

const pdfs = new Map();
for (const b of readdirSync(root)) {
  const d = join(root, b); if (!statSync(d).isDirectory()) continue;
  for (const n of readdirSync(d).filter(x => x.startsWith("사례_"))) {
    const f = join(d, n, "statistics.pdf"); if (!existsSync(f)) continue;
    const h = createHash("md5").update(readFileSync(f)).digest("hex").slice(0, 10);
    if (!pdfs.has(h)) pdfs.set(h, { file: f, reg: n.split("_")[1] });
  }
}
const NUM = /(?<![\d.])\d{1,3}\.\d(?!\d)/g;
const rows = [];
for (const [h, { file, reg }] of [...pdfs].sort((a, b) => a[1].reg.localeCompare(b[1].reg))) {
  const cache = join(cacheDir, `${h}.json`);
  if (fresh || !existsSync(cache)) {
    const out = spawnSync(process.env.PYTHON || "python", [join("webservice", "extract_pdf.py")], {
      input: JSON.stringify({ base64: readFileSync(file).toString("base64") }), encoding: "utf8", maxBuffer: 400 * 1024 * 1024 });
    if (out.status) { console.error(`${reg} ${h} 읽기 실패: ${out.stderr.slice(-300)}`); process.exit(2); }
    writeFileSync(cache, out.stdout);
  }
  const st = JSON.parse(readFileSync(cache, "utf8"));
  for (const p of st.pages) {
    if (p.method !== "text") continue;
    const nums = String(p.text || "").match(NUM) || [];
    const own = st.table_values.filter(v => v.page === p.number && v.source !== "ai_page");
    const raws = new Set(own.filter(v => v.unit === "%").map(v => String(v.raw).replace(/%$/, "").replace(/^\./, "0.")));
    const got = nums.filter(x => raws.has(x)).length;
    rows.push({ hash: h, reg, page: p.number, numbers: nums.length, cells: own.length, got, score: nums.length ? Math.round(100 * got / nums.length) : null,
      head: String(p.text || "").replace(/\s+/g, " ").trim().slice(0, 50) });
  }
}
const scored = rows.filter(r => r.numbers >= 10);
const tot = scored.reduce((a, r) => a + r.numbers, 0), got = scored.reduce((a, r) => a + r.got, 0);
console.log(`결과표 ${pdfs.size}개 · 쪽 ${scored.length}개 · 숫자 ${tot}개 중 칸으로 정리 ${(100 * got / tot).toFixed(1)}%`);
console.log("점수 낮은 쪽(등록번호 | 쪽 | 숫자 | 정리 | 점수 | 첫 글자):");
for (const r of [...scored].sort((a, b) => a.score - b.score).slice(0, 20)) console.log(`  ${r.reg} | ${r.page} | ${r.numbers} | ${r.got} | ${r.score} | ${r.head}`);
if (opt("--save")) writeFileSync(opt("--save"), JSON.stringify(rows));
if (opt("--against")) {
  const base = new Map(JSON.parse(readFileSync(opt("--against"), "utf8")).map(r => [`${r.hash}:${r.page}`, r]));
  let lost = 0;
  for (const r of rows) {
    const b = base.get(`${r.hash}:${r.page}`); if (!b) continue;
    if (r.cells < b.cells || r.got < b.got) { lost++; console.log(`[감소] ${r.reg} ${r.page}쪽 칸 ${b.cells}→${r.cells} 정리 ${b.got}→${r.got}`); }
    else if (r.got > b.got) console.log(`[증가] ${r.reg} ${r.page}쪽 정리 ${b.got}→${r.got} (점수 ${b.score}→${r.score})`);
  }
  console.log(`감소 쪽 ${lost}개`);
  if (lost) process.exitCode = 1;
}
