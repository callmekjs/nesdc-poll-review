// 담당자 의견 남기기·꾸러미 내려받기·풀기 회귀 테스트(2026-11-25).
// 실제 server.mjs를 임시 데이터 폴더로 띄워, 저장 → 내려받기 → 표시(내려받음) → 로컬에서 풀기까지 확인한다.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { makeZip, readZip } from "../webservice/lib/zip.mjs";
import { noteContext, cleanNoteText, caseFolder } from "../webservice/lib/feedbackbundle.mjs";

// 1) zip: 한글 이름·이진 파일·빈 파일이 그대로 돌아온다
const binary = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 255, 1, 2, 3]);
const back = readZip(makeZip([{ name: "의견목록.md", data: "가나다\n".repeat(200) }, { name: "사례_1/a.pdf", data: binary }, { name: "빈.txt", data: "" }]));
assert.deepEqual(back.map(e => e.name), ["의견목록.md", "사례_1/a.pdf", "빈.txt"]);
assert.equal(back[0].data.toString("utf8"), "가나다\n".repeat(200));
assert.deepEqual(back[1].data, binary);
assert.equal(back[2].data.length, 0);
const broken = makeZip([{ name: "x.txt", data: "hello world hello world" }]);
broken[40] ^= 0xff; // 내용 바꿔치기
assert.throws(() => readZip(broken), /손상|압축|invalid/i);

// 2) 의견 맥락: 판정 내용은 저장된 결과에서만, 보던 쪽은 실제 있는 쪽만
const result = { findings: [{ id: "number-1", item: "정당 지지도", status: "충족·일치", detail: "같음", article: { quote: "41.5%" }, pdf: { role: "statistics", page: 2, quote: "41.5" }, aiConfirmed: true }],
  pdfs: { registration: { pages: [{}] }, statistics: { pages: [{}, {}, {}] } } };
assert.deepEqual(noteContext(result, "number-1", { role: "statistics", page: 3 }), {
  finding: { id: "number-1", item: "정당 지지도", status: "충족·일치", detail: "같음", article_quote: "41.5%", pdf: { role: "statistics", page: 2, quote: "41.5" }, ai_confirmed: true },
  view: { role: "statistics", page: 3 } });
assert.deepEqual(noteContext(result, "없는-id", { role: "statistics", page: 9 }), {});
assert.deepEqual(noteContext(result, null, { role: "questionnaire", page: 1 }), {}, "없는 자료 종류는 저장하지 않음");
assert.deepEqual(noteContext(result, null, { role: "../x", page: "1" }), {});
assert.throws(() => cleanNoteText("   "), /의견 내용/);
assert.throws(() => cleanNoteText("가".repeat(2001)), /2000자/);
assert.equal(cleanNoteText("  줄1\r\n줄2 "), "줄1\n줄2");
assert.equal(caseFolder({ id: "abcdef12-0000", registration_number: "제1234/호" }), "사례_제1234_호_abcdef12");

// 3) 실제 서버
const dataDir = await mkdtemp(join(tmpdir(), "nesdc-notes-"));
const inbox = await mkdtemp(join(tmpdir(), "nesdc-inbox-"));
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
const group = { id: "g", members: [{ id: A, registration_number: "17001" }, { id: B, registration_number: "17002" }] };
const reviewResult = id => ({ id, article: { text: "기사 본문 41.5%", url: "https://news.example/a" }, pdfs: result.pdfs, findings: result.findings, ai: { suggestions: [] }, ...(id === C ? {} : { group }) });
{
  const db = new DatabaseSync(join(dataDir, "history.sqlite"));
  db.exec(`CREATE TABLE reviews (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, registration_number TEXT, article_url TEXT, article_sha256 TEXT, kind TEXT NOT NULL, model TEXT, rule_version TEXT NOT NULL, result_json TEXT NOT NULL, user_id TEXT DEFAULT 'local')`);
  for (const [id, number] of [[A, "17001"], [B, "17002"], [C, "17003"]])
    db.prepare("INSERT INTO reviews (id, created_at, registration_number, article_url, kind, model, rule_version, result_json) VALUES (?, ?, ?, ?, 'initial', 'gpt-5', 'review-1', ?)")
      .run(id, "2026-11-25T00:00:00.000Z", number, "https://news.example/a", JSON.stringify(reviewResult(id)));
  db.close();
  await mkdir(join(dataDir, A)); await writeFile(join(dataDir, A, "registration"), binary); await writeFile(join(dataDir, A, "statistics"), binary);
  await mkdir(join(dataDir, B)); await writeFile(join(dataDir, B, "registration"), binary);
}
const port = 4600 + Math.floor(Math.random() * 300);
const server = spawn(process.execPath, [join(import.meta.dirname, "..", "webservice", "server.mjs")], {
  env: { ...process.env, NESDC_DATA_DIR: dataDir, PORT: String(port), HOST: "127.0.0.1", APP_PASSWORD: "", NODE_ENV: "test", OPENAI_API_KEY: "" }, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", d => { log += d; }); server.stderr.on("data", d => { log += d; });
const base = `http://127.0.0.1:${port}`;
try {
  for (let k = 0; k < 100 && !log.includes("검토 웹서비스"); k++) await new Promise(r => setTimeout(r, 100));
  assert.ok(log.includes("검토 웹서비스"), "서버가 켜지지 않음: " + log);
  const json = (path, body, method = "POST") => fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });

  assert.deepEqual(await (await fetch(base + "/api/notes/counts")).json(), { total: 0, fresh: 0 });
  assert.equal((await json("/api/feedback-bundle", { scope: "new" })).status, 404, "의견이 없으면 내려받을 것이 없음");
  assert.equal((await json(`/api/reviews/${A}/notes`, { text: "  " })).status, 400);
  assert.equal((await json(`/api/reviews/99999999-9999-4999-8999-999999999999/notes`, { text: "x" })).status, 404);

  const saved = await (await json(`/api/reviews/${A}/notes`, { text: "41.5%는 남성 응답 값인데 전체와 비교함", finding_id: "number-1", view: { role: "statistics", page: 2 } })).json();
  assert.equal(saved.note.context.finding.item, "정당 지지도");
  assert.deepEqual(saved.note.context.view, { role: "statistics", page: 2 });
  assert.deepEqual(saved.counts, { total: 1, fresh: 1 });
  const extra = await (await json(`/api/reviews/${A}/notes`, { text: "지울 의견" })).json();
  assert.deepEqual(extra.note.context, {});
  assert.equal((await json(`/api/reviews/${B}/notes/${extra.note.id}`, null, "DELETE")).status, 404, "다른 사례의 의견은 못 지움");
  assert.deepEqual((await (await json(`/api/reviews/${A}/notes/${extra.note.id}`, null, "DELETE")).json()).counts, { total: 1, fresh: 1 });
  const review = await (await fetch(`${base}/api/reviews/${A}`)).json();
  assert.equal(review.notes.length, 1);
  assert.equal(review.notes[0].exported_at, null);

  const response = await json("/api/feedback-bundle", { scope: "new" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition"), /feedback-\d{8}-\d{4}\.zip/);
  const zipName = /filename="([^"]+)"/.exec(response.headers.get("content-disposition"))[1];
  const zip = Buffer.from(await response.arrayBuffer());
  const files = Object.fromEntries(readZip(zip).map(e => [e.name, e.data]));
  const folderA = `사례_17001_${A.slice(0, 8)}`, folderB = `사례_17002_${B.slice(0, 8)}`;
  assert.ok(files[`${folderA}/review.json`] && files[`${folderB}/review.json`], "같은 기사의 다른 조사도 함께 담김");
  assert.ok(!Object.keys(files).some(n => n.includes("17003")), "의견 없는 다른 사례는 안 담김");
  assert.deepEqual(files[`${folderA}/registration.pdf`], binary);
  assert.deepEqual(files[`${folderA}/statistics.pdf`], binary);
  assert.equal(JSON.parse(files[`${folderA}/notes.json`]).length, 1);
  const summary = files["의견목록.md"].toString("utf8");
  assert.match(summary, /41\.5%는 남성 응답 값인데 전체와 비교함/);
  assert.match(summary, /항목 "정당 지지도" · 판정 충족·일치\(AI 확인\)/);
  assert.match(summary, /보던 자료: 결과통계표\(_3\) 2쪽/);
  assert.match(summary, /같은 기사의 다른 조사: 사례_17002/);

  assert.deepEqual(await (await fetch(base + "/api/notes/counts")).json(), { total: 1, fresh: 0 }, "내려받으면 새 의견 0건");
  assert.equal((await (await fetch(base + "/api/reviews/" + A)).json()).notes[0].delivered_at, null);
  assert.ok((await (await fetch(`${base}/api/reviews/${A}`)).json()).notes[0].exported_at);
  assert.equal((await json("/api/feedback-bundle", { scope: "new" })).status, 404, "같은 의견을 두 번 받지 않음");
  const all = readZip(Buffer.from(await (await json("/api/feedback-bundle", { scope: "all" })).arrayBuffer()));
  assert.match(all.find(e => e.name === "의견목록.md").data.toString("utf8"), /이전에 내려받음/);

  // 4) 로컬에서 풀기(scripts/feedback-inbox.mjs)
  await writeFile(join(inbox, zipName), zip);
  const unpacked = join(inbox, zipName.replace(/\.zip$/, ""));
  await mkdir(unpacked);
  await writeFile(join(unpacked, "의견목록.md"), summary);
  const run = () => spawnSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "feedback-inbox.mjs")], { env: { ...process.env, FEEDBACK_INBOX: inbox }, encoding: "utf8" });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /새로 풀었음/);
  assert.match(first.stdout, /남성 응답 값/);
  assert.deepEqual(await readFile(join(unpacked, folderA, "registration.pdf")), binary);
  assert.ok((await readdir(unpacked)).includes("의견목록.md"));
  assert.doesNotMatch(run().stdout, /남성 응답 값/, "두 번째 실행에서는 이미 푼 것을 다시 보여 주지 않음");
  // 폴더 밖을 가리키는 이름은 거부
  await writeFile(join(inbox, "evil.zip"), makeZip([{ name: "../밖.txt", data: "x" }]));
  const evil = run();
  assert.notEqual(evil.status, 0);
  assert.match(evil.stderr, /폴더 밖/);
} finally {
  server.kill();
  await new Promise(r => server.once("exit", r)).catch(() => {});
  await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  await rm(inbox, { recursive: true, force: true }).catch(() => {});
}
console.log("feedbacknotes tests passed");
