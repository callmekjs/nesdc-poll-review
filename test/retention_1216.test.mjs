// 7일 지난 검토 자료 자동 정리(2026-12-16 담당자 결정: Railway 저장 공간 가득 참).
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, writeFile, utimes } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createStore } from "../webservice/lib/storage.mjs";
import { pruneOldReviews } from "../webservice/lib/retention.mjs";

const dataDir = await mkdtemp(join(tmpdir(), "retention-"));
const db = new DatabaseSync(join(dataDir, "history.sqlite"));
db.exec(`CREATE TABLE reviews (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, registration_number TEXT, article_url TEXT, article_sha256 TEXT,
  kind TEXT NOT NULL, model TEXT, rule_version TEXT NOT NULL, result_json TEXT NOT NULL, completed_at TEXT);
  CREATE TABLE feedback (id TEXT PRIMARY KEY, review_id TEXT NOT NULL, finding_id TEXT, created_at TEXT, corrected_status TEXT);
  CREATE TABLE notes (id TEXT PRIMARY KEY, review_id TEXT NOT NULL, created_at TEXT, text TEXT);`);
const store = createStore({ db, dataDir });
const now = Date.now(), day = 86400_000;
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const findings = [{ article: true, status: "충족·일치" }, { article: true, status: "수치 불일치" }, { article: true, status: "추가 확인 필요" }, { article: false, status: "충족·일치" }];
async function add(n, ageDays, extra = {}) {
  const id = uuid(n), created = new Date(now - ageDays * day).toISOString();
  const result = { id, kind: "citation", created_at: created, registration_number: "17405", article: { url: `https://news.example.com/${n}`, title: `기사${n}`, text: "본문".repeat(500), source: "url-copy" },
    pdfs: { registration: { pages: [{ text: `PDF ${n}` }] } }, findings, ai: { state: "used", model: "m" }, ...extra.result };
  db.prepare("INSERT INTO reviews (id, created_at, registration_number, article_url, kind, rule_version, result_json, completed_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(id, created, "17405", result.article.url, "citation", "r", store.packResult(result), extra.completed || null);
  await mkdir(join(dataDir, id));
  await store.saveFile(join(dataDir, id, "registration"), Buffer.from(`pdf-${n}`));
  await store.saveFile(join(dataDir, id, "image-0"), Buffer.from(`img-${n}`));
  return id;
}
const old = await add(1, 10);
const noted = await add(2, 10); db.prepare("INSERT INTO notes VALUES ('n', ?, '', '의견')").run(noted);
const done = await add(3, 10, { completed: new Date().toISOString() });
const g1 = uuid(4), g2 = uuid(5), group = { id: "g", members: [{ id: g1 }, { id: g2 }] };
await add(4, 10, { result: { group } }); await add(5, 10, { result: { group } });
db.prepare("INSERT INTO feedback VALUES ('f', ?, 'x', '', '충족·일치')").run(g2);
const fresh = await add(6, 2);
const og1 = uuid(7), og2 = uuid(8), ogroup = { id: "h", members: [{ id: og1 }, { id: og2 }] };
await add(7, 10, { result: { group: ogroup } }); await add(8, 10, { result: { group: ogroup } });
// 보관 파일은 한 시간 지난 것만 지우므로 시각을 뒤로 돌린다.
for (const name of await readdir(join(dataDir, "blobs"))) await utimes(join(dataDir, "blobs", name), new Date(now - 2 * 3600_000), new Date(now - 2 * 3600_000));
await mkdir(join(dataDir, "extract-cache"));
await writeFile(join(dataDir, "extract-cache", "old.json"), "x"); await utimes(join(dataDir, "extract-cache", "old.json"), new Date(now - 9 * day), new Date(now - 9 * day));
await writeFile(join(dataDir, "extract-cache", "new.json"), "x");

const stats = await pruneOldReviews({ db, dataDir, days: 7, now });
const read = id => JSON.parse(db.prepare("SELECT result_json FROM reviews WHERE id=?").get(id).result_json);
assert.equal(stats.reviews, 3, "오래된 검토 1건 + 오래된 묶음 2탭");
assert.deepEqual(read(old).pruned.counts, { red: 1, gray: 1, green: 1, purple: 0 });
assert.equal(read(old).article.url, "https://news.example.com/1");
assert.equal(read(old).article.text, undefined);
assert.equal(read(old).pdfsRef, undefined);
assert.equal(existsSync(join(dataDir, old)), false);
assert.ok(read(og1).pruned && read(og2).pruned && read(og1).group.members.length === 2);
for (const id of [noted, done, g1, g2, fresh]) { assert.equal(read(id).pruned, undefined, id); assert.ok(existsSync(join(dataDir, id, "registration")), id); assert.ok(store.readResult(db.prepare("SELECT result_json FROM reviews WHERE id=?").get(id).result_json).pdfs, id); }
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reviews").get().n, 8, "기록 줄은 지우지 않음(이미 검토한 기사 건너뛰기용)");
assert.equal(stats.blobs, 6, "정리한 3건의 PDF·그림 보관 파일");
assert.equal(stats.extracts, 3);
assert.deepEqual((await readdir(join(dataDir, "extract-cache"))).sort(), ["new.json"]);
// 두 번 돌려도 같은 결과(이미 정리한 것은 다시 안 건드림)
assert.equal((await pruneOldReviews({ db, dataDir, days: 7, now })).reviews, 0);
// 끄기
assert.equal((await pruneOldReviews({ db, dataDir, days: 0, now: now + 30 * day })).reviews, 0);
console.log("retention_1216 ok");
// 새 기록 파일(의견 표가 아직 없음)에서도 멈추지 않는다(서버가 켜질 때 가장 먼저 돌기 때문).
{
  const dir2 = await mkdtemp(join(tmpdir(), "retention-new-"));
  const db2 = new DatabaseSync(join(dir2, "history.sqlite"));
  db2.exec("CREATE TABLE reviews (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, registration_number TEXT, article_url TEXT, article_sha256 TEXT, kind TEXT NOT NULL, model TEXT, rule_version TEXT NOT NULL, result_json TEXT NOT NULL)");
  createStore({ db: db2, dataDir: dir2 });
  assert.equal((await pruneOldReviews({ db: db2, dataDir: dir2, days: 7 })).reviews, 0);
  console.log("retention fresh db ok");
}

// 기사 그림만 3일 뒤 지우기(2026-12-18 담당자 결정). 판정 기록·PDF는 7일까지 남긴다. 의견 달린 검토의 그림은 남긴다.
{
  const mid = await add(20, 4), midNoted = await add(21, 4), young = await add(22, 1);
  db.prepare("INSERT INTO notes VALUES ('n2', ?, '', '의견')").run(midNoted);
  const s2 = await pruneOldReviews({ db, dataDir, days: 7, imageDays: 3, now });
  assert.equal(s2.images, 1);
  assert.equal(existsSync(join(dataDir, mid, "image-0")), false);
  assert.ok(existsSync(join(dataDir, mid, "registration")), "PDF는 남김");
  assert.equal(read(mid).pruned, undefined, "판정 기록은 남김");
  assert.ok(existsSync(join(dataDir, midNoted, "image-0")), "의견 달린 검토 그림은 남김");
  assert.ok(existsSync(join(dataDir, young, "image-0")), "3일 안 된 그림은 남김");
  assert.ok(existsSync(join(dataDir, fresh, "image-0")));
}
