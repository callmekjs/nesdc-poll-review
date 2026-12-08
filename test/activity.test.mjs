// 담당자 행동 기록(2026-12-08): 화면 행동을 서버에 남기고, 의견 전용 열쇠로 Claude가 기록과 최근 검토를 가져간다.
// 설계 docs/superpowers/specs/2026-12-08-activity-watch-design.md
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { createActivityStore, describeEvent } from "../webservice/lib/activity.mjs";
import { feedbackAgent } from "../webservice/lib/feedbacktoken.mjs";

// 1) 저장소
{
  let clock = Date.parse("2026-12-08T12:00:00.000Z");
  const db = new DatabaseSync(":memory:");
  const store = createActivityStore(db, { now: () => clock });
  assert.equal(store.add("s1", [{ type: "page_open", detail: { revision: "abc" } }, { detail: {} }, { type: "select", review_id: "r1", detail: { big: "가".repeat(5000) } }]), 2, "type 없는 항목은 버린다");
  const first = store.after(0);
  assert.equal(first.items.length, 2);
  assert.equal(first.items[0].type, "page_open");
  assert.equal(first.items[0].detail.revision, "abc");
  assert.equal(first.items[1].review_id, "r1");
  assert.ok(JSON.stringify(first.items[1].detail).length <= 2100, "detail은 2KB 안으로 자른다");
  assert.equal(store.after(first.last).items.length, 0, "이어 읽기");
  assert.equal(store.add("s1", Array.from({ length: 150 }, () => ({ type: "pdf_view" }))), 100, "한 번에 100건까지");
  assert.equal(store.add("s1", "배열 아님"), 0);
  assert.equal(store.after(0, 500).items.length, 102);
  clock += 8 * 86400_000;
  store.add("s1", [{ type: "page_open" }]);
  assert.equal(store.prune(7), 102, "8일 지난 기록만 지운다");
  assert.equal(store.after(0).items.length, 1);
}
// 2) 한 줄 설명
{
  const line = describeEvent({ id: 5, at: "2026-12-08T12:03:12.000Z", type: "review_done", review_id: "r1",
    detail: { numbers: ["17394", "17395"], url: "https://www.dt.co.kr/article/1", seconds: 34, counts: { green: 54, red: 0, gray: 12, purple: 3 }, image: { green: 7, purple: 7, gray: 0 } } });
  for (const part of ["검토 끝", "17394·17395", "34초", "초록 54", "빨강 0", "회색 12", "그림"]) assert.ok(line.includes(part), `${part} 없음: ${line}`);
  assert.ok(describeEvent({ id: 1, at: "2026-12-08T12:00:00.000Z", type: "알수없음" }).length > 0);
}
// 3) 열쇠 통로 허용 목록
{
  const token = randomBytes(32).toString("base64url");
  const hashes = [createHash("sha256").update(token).digest("hex")];
  const req = (method, path) => ({ method, path, headers: { authorization: `Bearer ${token}` } });
  assert.equal(feedbackAgent(req("GET", "/api/activity"), hashes), true);
  assert.equal(feedbackAgent(req("POST", "/api/review-bundle"), hashes), true);
  assert.equal(feedbackAgent(req("POST", "/api/activity"), hashes), false, "기록 쓰기는 화면(로그인)만");
}
// 4) 서버
{
  const token = randomBytes(32).toString("base64url");
  const sha = createHash("sha256").update(token).digest("hex");
  const dataDir = await mkdtemp(join(tmpdir(), "nesdc-activity-"));
  const A = "55555555-5555-4555-8555-555555555555", B = "66666666-6666-4666-8666-666666666666";
  {
    const db = new DatabaseSync(join(dataDir, "history.sqlite"));
    db.exec(`CREATE TABLE reviews (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, registration_number TEXT, article_url TEXT, article_sha256 TEXT, kind TEXT NOT NULL, model TEXT, rule_version TEXT NOT NULL, result_json TEXT NOT NULL, user_id TEXT DEFAULT 'local')`);
    const group = { id: "g1", members: [{ id: A, registration_number: "17001" }, { id: B, registration_number: "17002" }] };
    for (const [id, number] of [[A, "17001"], [B, "17002"]]) {
      const result = { id, article: { text: "기사 본문 41.5%", url: "https://news.example/a" }, pdfs: { registration: { pages: [{}] } }, findings: [], ai: { suggestions: [] }, group };
      db.prepare("INSERT INTO reviews (id, created_at, registration_number, article_url, kind, model, rule_version, result_json) VALUES (?, ?, ?, ?, 'initial', 'gpt-5', 'review-1', ?)")
        .run(id, "2026-12-08T00:00:00.000Z", number, "https://news.example/a", JSON.stringify(result));
    }
    db.close();
    await mkdir(join(dataDir, A)); await writeFile(join(dataDir, A, "registration"), Buffer.from("%PDF-1.4 test"));
  }
  const port = 5300 + Math.floor(Math.random() * 300);
  const server = spawn(process.execPath, [join(import.meta.dirname, "..", "webservice", "server.mjs")], {
    env: { ...process.env, NESDC_DATA_DIR: dataDir, PORT: String(port), HOST: "127.0.0.1", APP_USER: "nesdc", APP_PASSWORD: "test-password-1234",
      FEEDBACK_TOKEN_SHA256: sha, NODE_ENV: "test", OPENAI_API_KEY: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", d => { log += d; }); server.stderr.on("data", d => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const admin = { authorization: "Basic " + Buffer.from("nesdc:test-password-1234").toString("base64") };
  const bearer = { authorization: `Bearer ${token}` };
  const call = (path, { method = "GET", headers = {}, body } = {}) =>
    fetch(base + path, { method, redirect: "manual", headers: { "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) });
  try {
    for (let k = 0; k < 100 && !log.includes("검토 웹서비스"); k++) await new Promise(r => setTimeout(r, 100));
    assert.equal((await call("/api/activity", { method: "POST", body: { session: "s", events: [{ type: "page_open" }] } })).status, 401, "로그인 없이 쓰기 금지");
    assert.equal((await call("/api/activity")).status, 401, "열쇠·로그인 없이 읽기 금지");
    const saved = await (await call("/api/activity", { method: "POST", headers: admin, body: { session: "s", events: [{ type: "page_open", detail: { revision: "x" } }, { type: "review_done", review_id: A, detail: { numbers: ["17001"] } }] } })).json();
    assert.equal(saved.saved, 2);
    const read = await (await call("/api/activity?after=0", { headers: bearer })).json();
    assert.deepEqual(read.items.map(i => i.type), ["page_open", "review_done"]);
    assert.equal((await (await call(`/api/activity?after=${read.last}`, { headers: bearer })).json()).items.length, 0);
    const bundle = await call("/api/review-bundle", { method: "POST", headers: bearer, body: { ids: [A] } });
    assert.equal(bundle.status, 200, await bundle.clone().text());
    assert.equal(bundle.headers.get("content-type"), "application/zip");
    const zip = Buffer.from(await bundle.arrayBuffer()).toString("latin1");
    assert.ok(zip.includes(A.slice(0, 8)) && zip.includes(B.slice(0, 8)), "묶음의 다른 조사도 함께");
    assert.equal((await call("/api/review-bundle", { method: "POST", headers: bearer, body: { ids: [] } })).status, 400);
    assert.equal((await call("/api/review-bundle", { method: "POST", headers: bearer, body: { ids: Array(11).fill(A) } })).status, 400, "한 번에 10건까지");
    // 지켜보기: 처음엔 지난 기록을 건너뛰고, 새 기록을 한 줄씩 내고, 검토 끝이면 꾸러미를 풀고, 쉬면 스스로 끝난다.
    const inbox = await mkdtemp(join(tmpdir(), "nesdc-watch-"));
    const watchEnv = { ...process.env, FEEDBACK_URL: base, FEEDBACK_INBOX: inbox, FEEDBACK_TOKEN: token, WATCH_INTERVAL_MS: "300", WATCH_IDLE_MS: "3000" };
    const run = () => new Promise(resolve => {
      const child = spawn(process.execPath, [join(import.meta.dirname, "..", "scripts", "watch-activity.mjs")], { env: watchEnv });
      let out = ""; child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { out += d; });
      child.on("close", code => resolve({ code, out }));
      return child;
    });
    const watching = run();
    await new Promise(r => setTimeout(r, 1200));
    await call("/api/activity", { method: "POST", headers: admin, body: { session: "s2", events: [
      { type: "select", review_id: A, detail: { item: "기사 수치", status: "충족·일치", quote: "41.5%" } },
      { type: "review_done", review_id: A, detail: { number: "17001", numbers: ["17001", "17002"], seconds: 12, counts: { green: 1, red: 0, gray: 0, purple: 0 }, ids: [A, B] } }] } });
    const first = await watching;
    assert.equal(first.code, 0, first.out);
    assert.ok(!first.out.includes("화면 열림"), "지난 기록은 건너뛴다: " + first.out);
    assert.ok(first.out.includes("항목 누름: 기사 수치") && first.out.includes("검토 끝 17001·17002"), first.out);
    assert.match(first.out, /꾸러미: .*live-/);
    assert.match(first.out, /새 활동이 없어 지켜보기를 마칩니다/);
    const { readdir } = await import("node:fs/promises");
    const live = (await readdir(inbox)).find(n => n.startsWith("live-") && !n.endsWith(".zip"));
    assert.ok((await readdir(join(inbox, live))).some(n => n.includes(A.slice(0, 8))));
    // 다시 켜면 이어 읽기: 같은 기록을 두 번 내지 않는다.
    const second = await run();
    assert.ok(!second.out.includes("항목 누름"), second.out);
  } finally { server.kill(); }
}
console.log("activity ok");
