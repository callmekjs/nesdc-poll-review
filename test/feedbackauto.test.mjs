// 의견 자동 확인(2026-11-25): 의견 전용 열쇠와 가져오기 프로그램(scripts/fetch-feedback.mjs).
// 열쇠는 새 의견 수, 꾸러미 받기, 수신 확인에만 쓸 수 있다.
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, writeFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes, createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const token = randomBytes(32).toString("base64url");
const sha = createHash("sha256").update(token).digest("hex");
const dataDir = await mkdtemp(join(tmpdir(), "nesdc-auto-"));
const inbox = await mkdtemp(join(tmpdir(), "nesdc-auto-inbox-"));
const A = "44444444-4444-4444-8444-444444444444";
{
  const db = new DatabaseSync(join(dataDir, "history.sqlite"));
  db.exec(`CREATE TABLE reviews (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, registration_number TEXT, article_url TEXT, article_sha256 TEXT, kind TEXT NOT NULL, model TEXT, rule_version TEXT NOT NULL, result_json TEXT NOT NULL, user_id TEXT DEFAULT 'local')`);
  const result = { id: A, article: { text: "기사 본문 41.5%", url: "https://news.example/a" }, pdfs: { registration: { pages: [{}] } }, findings: [], ai: { suggestions: [] } };
  db.prepare("INSERT INTO reviews (id, created_at, registration_number, article_url, kind, model, rule_version, result_json) VALUES (?, ?, ?, ?, 'initial', 'gpt-5', 'review-1', ?)")
    .run(A, "2026-11-25T00:00:00.000Z", "17001", "https://news.example/a", JSON.stringify(result));
  db.close();
  await mkdir(join(dataDir, A)); await writeFile(join(dataDir, A, "registration"), Buffer.from("%PDF-1.4 test"));
}
const port = 4900 + Math.floor(Math.random() * 300);
const server = spawn(process.execPath, [join(import.meta.dirname, "..", "webservice", "server.mjs")], {
  env: { ...process.env, NESDC_DATA_DIR: dataDir, PORT: String(port), HOST: "127.0.0.1", APP_USER: "nesdc", APP_PASSWORD: "test-password-1234",
    FEEDBACK_TOKEN_SHA256: sha, NODE_ENV: "test", OPENAI_API_KEY: "" }, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", d => { log += d; }); server.stderr.on("data", d => { log += d; });
const base = `http://127.0.0.1:${port}`;
const admin = { authorization: "Basic " + Buffer.from("nesdc:test-password-1234").toString("base64") };
const bearer = value => ({ authorization: `Bearer ${value}` });
const call = (path, { method = "GET", headers = {}, body } = {}) =>
  fetch(base + path, { method, redirect: "manual", headers: { "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) });
const fetchScript = (env = {}) => spawnSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "fetch-feedback.mjs")],
  { env: { ...process.env, FEEDBACK_URL: base, FEEDBACK_INBOX: inbox, FEEDBACK_TOKEN: token, ...env }, encoding: "utf8" });

try {
  for (let k = 0; k < 100 && !log.includes("검토 웹서비스"); k++) await new Promise(r => setTimeout(r, 100));
  assert.ok(log.includes("검토 웹서비스"), "서버가 켜지지 않음: " + log);

  // 1) 의견 수집 외 접근은 차단한다.
  assert.deepEqual(await (await call("/api/notes/counts", { headers: bearer(token) })).json(), { total: 0, fresh: 0 });
  for (const [path, opts] of [["/api/reviews", {}], [`/api/reviews/${A}`, {}], [`/api/reviews/${A}/files/registration`, {}],
    [`/api/reviews/${A}/notes`, { method: "POST", body: { text: "열쇠로 쓰기" } }], ["/", {}]]) {
    const status = (await call(path, { ...opts, headers: bearer(token) })).status;
    assert.ok(status === 401 || status === 303 || status === 302, `${path}: 열쇠로 열리면 안 됨 (${status})`);
  }
  for (const wrong of ["", " ", "x".repeat(43), token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"), `${token} extra`])
    assert.notEqual((await call("/api/notes/counts", { headers: bearer(wrong) })).status, 200, `틀린 열쇠 '${wrong.slice(0, 8)}…'`);

  // 2) 담당자가 의견 2개를 남긴다(로그인)
  for (const text of ["첫 의견", "둘째 의견"]) assert.equal((await call(`/api/reviews/${A}/notes`, { method: "POST", headers: admin, body: { text } })).status, 200);
  assert.deepEqual(await (await call("/api/notes/counts", { headers: bearer(token) })).json(), { total: 2, fresh: 2 });
  for (const headers of [admin, bearer(token)]) {
    const zip = await call("/api/feedback-bundle", { method: "POST", headers, body: { scope: "new" } });
    assert.equal(zip.status, 200);
    await zip.arrayBuffer();
    assert.deepEqual(await (await call("/api/notes/counts", { headers: bearer(token) })).json(), { total: 2, fresh: 2 });
  }

  // 3) 열쇠로 꾸러미를 받으면 'all'을 달라고 해도 새 의견만 담긴다 — 가져오기 프로그램으로 확인
  const first = fetchScript();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /NEW_NOTES=2\s*$/);
  assert.match(first.stdout, /첫 의견/);
  const zips = (await readdir(inbox)).filter(n => n.endsWith(".zip"));
  assert.equal(zips.length, 1);
  assert.match(zips[0], /^auto-\d{8}-\d{6}-[0-9a-f]{8}\.zip$/);
  assert.deepEqual(await (await call("/api/notes/counts", { headers: admin })).json(), { total: 2, fresh: 0 }, "가져가면 전달됨으로 표시");
  const notes = (await (await call(`/api/reviews/${A}`, { headers: admin })).json()).notes;
  assert.ok(notes.every(n => n.delivered_at), "의견 목록에 전달 시각");
  assert.equal((await call("/api/feedback-bundle/received", { method: "POST", headers: admin, body: { note_ids: [notes[0].id] } })).status, 403);
  // 열쇠로 scope:"all"을 요청해도 이미 전달된 의견은 다시 주지 않는다.
  assert.equal((await call("/api/feedback-bundle", { method: "POST", headers: bearer(token), body: { scope: "all" } })).status, 404);

  // 4) 새 의견이 없으면 zip을 만들지 않고 정상 종료
  const again = fetchScript();
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /새 의견이 없습니다/);
  assert.match(again.stdout, /NEW_NOTES=0\s*$/);
  assert.equal((await readdir(inbox)).filter(n => n.endsWith(".zip")).length, 1);

  // ZIP 파일을 저장한 직후 종료되어도 다음 실행에서 기존 ZIP을 풀고 확인한다.
  const saved = await call("/api/reviews/" + A + "/notes", { method: "POST", headers: admin, body: { text: "저장 직후 중단된 의견" } });
  assert.equal(saved.status, 200);
  const interrupted = await call("/api/feedback-bundle", { method: "POST", headers: bearer(token), body: { scope: "new" } });
  const pendingName = "auto-20261125-204456-a1b2c3d4";
  await writeFile(join(inbox, pendingName + ".zip"), Buffer.from(await interrupted.arrayBuffer()));
  const resumed = fetchScript();
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.match(resumed.stdout, /저장 직후 중단된 의견/);
  assert.match(resumed.stdout, /NEW_NOTES=1\s*$/);
  assert.match(await readFile(join(inbox, pendingName, "의견목록.md"), "utf8"), /저장 직후 중단된 의견/);
  assert.deepEqual(await (await call("/api/notes/counts", { headers: bearer(token) })).json(), { total: 3, fresh: 0 });

  // 5) 열쇠가 없거나 틀리거나 서버가 꺼져 있으면 한국어 안내와 실패 코드
  const noKey = fetchScript({ FEEDBACK_TOKEN: "", FEEDBACK_TOKEN_FILE: join(inbox, "없는파일") });
  assert.equal(noKey.status, 1); assert.match(noKey.stderr, /열쇠/);
  const badKey = fetchScript({ FEEDBACK_TOKEN: "y".repeat(43) });
  assert.equal(badKey.status, 1); assert.match(badKey.stderr, /열쇠/);
  const offline = fetchScript({ FEEDBACK_URL: "http://127.0.0.1:9" });
  assert.equal(offline.status, 1); assert.match(offline.stderr, /연결/);
} finally {
  server.kill();
  await new Promise(r => server.once("exit", r)).catch(() => {});
  await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  await rm(inbox, { recursive: true, force: true }).catch(() => {});
}
console.log("feedback auto-check tests passed");
