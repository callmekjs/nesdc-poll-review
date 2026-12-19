// 시범 점검(2026-12-19): 저장된 기사·PDF·그림을 임시 자료 폴더에 넣고 실제 서버(server.mjs)의 /api/reviews/:id/ai로 검토한 뒤
// 더 좋은 AI(gpt-5.5)가 채점한다. 검토 순서가 배포 판과 완전히 같고, 언론사에 다시 접속하지 않는다.
//   node scripts/qa-server.mjs --code C:/NESDC_auto/round-20261218 --cases cases.json --out tmp/qa.json [--no-grade] [--repeat 이름]
// cases.json: [{ "name": "A", "dirs": ["꾸러미/사례_..."] }] (dirs가 둘 이상이면 함께 검토)
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d = null) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const code = resolve(arg("--code", root)), out = resolve(arg("--out", join(root, "tmp/qa-server.json")));
const CASES = JSON.parse(readFileSync(arg("--cases"), "utf8"));
for (const line of readFileSync(join(root, "webservice/.env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const { createStore } = await import(pathToFileURL(join(code, "webservice/lib/storage.mjs")));
const { surveyProfile } = await import(pathToFileURL(join(code, "webservice/lib/surveys.mjs")));
const sha = b => createHash("sha256").update(b).digest("hex");
const extract = raw => new Promise((ok, no) => {
  const c = spawn("python", [join(code, "webservice/extract_pdf.py")], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  let s = "", e = ""; c.stdout.setEncoding("utf8"); c.stdout.on("data", d => s += d); c.stderr.on("data", d => e += d);
  c.on("close", () => { try { const p = JSON.parse(s); p.error ? no(new Error(p.error)) : ok(p); } catch { no(new Error(e || "추출 실패")); } });
  c.stdin.end(JSON.stringify({ base64: raw.toString("base64") }));
});
const dataDir = out.replace(/\.json$/, "-data");
rmSync(dataDir, { recursive: true, force: true }); mkdirSync(dataDir, { recursive: true });
const port = 4700 + Math.floor(Math.random() * 200), base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["server.mjs"], { cwd: join(code, "webservice"), windowsHide: true, stdio: ["ignore", "inherit", "inherit"],
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", NESDC_DATA_DIR: dataDir, NESDC_RETAIN_DAYS: "0", NESDC_COMPACT: "0", APP_PASSWORD: "", NODE_ENV: "test" } });
process.on("exit", () => server.kill());
for (let i = 0; ; i++) { try { if ((await fetch(base + "/healthz")).ok) break; } catch { /* 켜지는 중 */ } if (i > 60) throw new Error("서버가 켜지지 않음"); await new Promise(r => setTimeout(r, 1000)); }
const db = new DatabaseSync(join(dataDir, "history.sqlite")); db.exec("PRAGMA busy_timeout=10000");
const store = createStore({ db, dataDir });
const results = [];
async function seed(c) {
  const members = [];
  for (const d of c.dirs) {
    const dir = join(root, "feedback-inbox", d), saved = JSON.parse(readFileSync(join(dir, "review.json"), "utf8")), id = randomUUID(), pdfs = {};
    mkdirSync(join(dataDir, id));
    for (const role of ["registration", "questionnaire", "statistics"]) {
      if (!existsSync(join(dir, role + ".pdf"))) continue;
      const raw = readFileSync(join(dir, role + ".pdf"));
      pdfs[role] = { ...(await extract(raw)), name: role + ".pdf", sha256: sha(raw) };
      writeFileSync(join(dataDir, id, role), raw);
    }
    const names = readdirSync(dir), images = [];
    for (const { note, pollScope, ...im } of saved.article.images || []) {
      const f = names.find(n => n.startsWith(`image-${im.index}.`)); if (!f) continue;
      writeFileSync(join(dataDir, id, `image-${im.index}`), readFileSync(join(dir, f))); images.push({ ...im, file: join(dir, f) });
    }
    members.push({ id, saved, pdfs, images });
  }
  const first = members[0].saved.article, profiles = members.map(m => surveyProfile(m.pdfs));
  const group = members.length > 1 ? { id: randomUUID(), members: members.map((m, k) => ({ id: m.id, registration_number: profiles[k].number })) } : null;
  members.forEach((m, k) => {
    const article = { text: first.text, title: first.title, url: first.url, source: first.source, images: members[0].images.map(({ file, ...x }) => x) };
    if (k) for (const im of members[0].images) writeFileSync(join(dataDir, m.id, `image-${im.index}`), readFileSync(im.file));
    const result = { id: m.id, kind: m.saved.kind || "citation", article, pdfs: m.pdfs, findings: [], ai: { state: "skipped", reason: "rules_only", suggestions: [] },
      created_at: new Date().toISOString(), registration_number: profiles[k].number, timings: {}, ...(group ? { group } : {}) };
    db.prepare("INSERT INTO reviews (id, created_at, registration_number, article_url, article_sha256, kind, model, rule_version, result_json) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(m.id, result.created_at, result.registration_number, first.url || null, sha(first.text), result.kind, null, "review-2", store.packResult(result));
  });
  return members;
}
async function review(c) {
  const members = await seed(c), t = performance.now(), tabs = [];
  for (const m of members) {
    const r = await fetch(`${base}/api/reviews/${m.id}/ai`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(600000) });
    const j = await r.json(); if (!r.ok) throw new Error(`${c.name}: ${j.error}`);
    tabs.push(j);
  }
  return { name: c.name, seconds: (performance.now() - t) / 1000, images: members[0].images, tabs };
}
const n = (fs, f) => fs.filter(f).length;
const show = r => { for (const t of r.tabs) { const f = t.findings;
  console.log(`${r.name} [${t.registration_number}] ${r.seconds.toFixed(1)}초 초록 ${n(f, x => x.status === "충족·일치")} 빨강 ${n(f, x => /불일치|누락 의심/.test(x.status))} 회색 ${n(f, x => x.status === "추가 확인 필요")} 연보라 ${n(f, x => x.outsidePdf && !/충족·일치|불일치/.test(x.status))} | AI ${t.ai?.model} 물음 ${t.ai?.numberCheck?.asked} 저장답 ${t.ai?.numberCheck?.cached}`); } };
for (const c of CASES) { const r = await review(c); show(r); results.push(r); }
const repeat = arg("--repeat");
if (repeat) {
  const c = CASES.find(x => x.name.startsWith(repeat)), r = await review(c); show(r);
  const key = r => JSON.stringify(r.tabs.map(t => t.findings.filter(f => !f.image).map(f => [f.item, f.article?.start, f.article?.quote, f.status, f.pdf?.page, f.pdf?.row, f.pdf?.column])));
  console.log("다시 검토 본문 판정 같음:", key(r) === key(results.find(x => x.name === c.name)));
}
server.kill();
writeFileSync(out, JSON.stringify(results));
if (process.argv.includes("--no-grade")) process.exit(0);
// 채점: scripts/qa-five.mjs와 같은 기준
const five = readFileSync(join(root, "scripts/qa-five.mjs"), "utf8");
const pick = (a, b) => five.slice(five.indexOf(a), five.indexOf(b));
const judge = arg("--judge", "gpt-5.5");
const helpers = new Function("judge", "process", "console", pick("function tablesText", "const graded = []") + "; return { tablesText, pagesText, COLOR, ask, usage };")(judge, process, console);
const { tablesText, pagesText, COLOR, ask, usage } = helpers;
const graded = [];
await Promise.all(results.flatMap(r => r.tabs.map(async t => {
  const text = t.article.text, items = t.findings.filter(f => f.status !== "비해당" && f.status !== "추출 실패" || f.outsidePdf).map((f, k) => ({ n: k + 1, f }));
  const material = `기사 제목: ${t.article.title || ""}\n기사 본문:\n${text}\n\n등록현황(_1):\n${pagesText(t.pdfs.registration, 7000)}\n\n질문지(_2) 앞부분:\n${pagesText(t.pdfs.questionnaire, 5000)}\n\n결과통계표(_3):\n${tablesText(t.pdfs.statistics)}`;
  const pics = r.images.filter(im => t.findings.some(f => f.image?.index === im.index)).flatMap(im => [{ type: "text", text: `기사 그림 ${im.index + 1}:` },
    { type: "image_url", image_url: { url: `data:${im.type || "image/jpeg"};base64,${readFileSync(im.file).toString("base64")}`, detail: "high" } }]);
  for (let i = 0; i < items.length; i += 60) {
    const part = items.slice(i, i + 60);
    const list = part.map(({ n, f }) => JSON.stringify({ n, 항목: f.item, 판정: COLOR(f), 기사숫자: f.article?.quote || (f.image ? `그림 ${f.image.index + 1}: ${f.image.label} ${f.image.raw}` : ""),
      기사문맥: f.article ? text.slice(Math.max(0, f.article.start - 90), f.article.end + 60).replace(/\s+/g, " ") : "",
      PDF근거: f.pdf ? `${f.pdf.role} ${f.pdf.page}쪽 ${f.pdf.table || ""} ${f.pdf.row ? f.pdf.row + "/" + f.pdf.column : ""} ${String(f.pdf.quote ?? "").replace(/\s+/g, " ").slice(0, 80)}` : "",
      설명: String(f.detail || "").replace(/\s+/g, " ").slice(0, 160) })).join("\n");
    const gs = await ask([{ role: "user", content: [{ type: "text", text: material }, ...pics] }, { role: "user", content: `채점할 판정 목록(조사 ${t.registration_number}):\n${list}` }]);
    for (const g of gs) { const it = part.find(p => p.n === g.n); if (it) graded.push({ case: r.name, reg: t.registration_number, color: COLOR(it.f), item: it.f.item, image: !!it.f.image,
      quote: it.f.article?.quote || (it.f.image ? `그림${it.f.image.index + 1} ${it.f.image.label} ${it.f.image.raw}` : ""), context: it.f.article ? text.slice(Math.max(0, it.f.article.start - 60), it.f.article.end + 40).replace(/\s+/g, " ") : "",
      evidence: it.f.pdf ? `${it.f.pdf.page}쪽 ${it.f.pdf.table || ""} ${it.f.pdf.row ?? ""}/${it.f.pdf.column ?? ""} ${String(it.f.pdf.quote ?? "").slice(0, 60)}` : "", detail: String(it.f.detail || "").slice(0, 200), gray: it.f.grayCause, ...g }); }
    if (gs.length !== part.length) console.log(`채점 빠짐: ${r.name} ${t.registration_number} ${part.length - gs.length}개`);
  }
})));
writeFileSync(out.replace(/\.json$/, "-grades.json"), JSON.stringify({ judge, usage, graded }, null, 1));
const v = (g, x) => g.filter(y => y.verdict === x).length;
console.log(`\n채점 ${graded.length}개 사용량 ${JSON.stringify(usage)} · 맞음 ${v(graded, "correct")} (${(100 * v(graded, "correct") / graded.length).toFixed(1)}%)`);
for (const k of ["초록", "빨강", "회색", "연보라"]) { const g = graded.filter(x => x.color.startsWith(k)); console.log(`${k} ${g.length}: 맞음 ${v(g, "correct")} 틀림 ${v(g, "wrong")} 애매 ${v(g, "unsure")}`); }
for (const c of CASES) { const g = graded.filter(x => x.case === c.name); console.log(`${c.name}: ${v(g, "correct")}/${g.length}`); }
process.exit(0);
