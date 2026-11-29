// 저장 공간 아끼기(2026-11-29): 같은 PDF·추출 결과는 한 부만 저장하고, 읽을 때는 예전과 똑같은 내용을 돌려준다.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, utimesSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createStore } from "../webservice/lib/storage.mjs";

const dataDir = mkdtempSync(join(tmpdir(), "nesdc-storage-"));
try {
  const db = new DatabaseSync(join(dataDir, "history.sqlite"));
  db.exec("CREATE TABLE reviews (id TEXT PRIMARY KEY, created_at TEXT, result_json TEXT NOT NULL)");
  const pdfs = { registration: { pages: [{ number: 1, text: "조사기관 한국갤럽" }] }, statistics: { table_values: [{ page: 10, value: 41, rect: [1, 2, 3, 4] }] } };
  const result = id => ({ id, article: { text: "기사 41%" }, findings: [{ id: "number-0", status: "충족·일치" }], pdfs, ai: { model: "gpt-5-mini" } });
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
  const pdf = Buffer.from("%PDF-1.4 같은 등록현황");
  const insert = db.prepare("INSERT INTO reviews (id, created_at, result_json) VALUES (?, ?, ?)");

  // 1) 예전 방식으로 쌓인 기록 3건: 같은 PDF 사본 3개, 결과마다 pdfs 통째로.
  const old = new Date(Date.now() - 3600_000);
  for (const [k, id] of ids.entries()) {
    insert.run(id, `2026-11-2${k}`, JSON.stringify(result(id)));
    mkdirSync(join(dataDir, id));
    writeFileSync(join(dataDir, id, "registration"), pdf);
    writeFileSync(join(dataDir, id, "image-0"), Buffer.from(`그림 ${k}`));
    utimesSync(join(dataDir, id), old, old);
  }
  const store = createStore({ db, dataDir });
  const before = ids.map(id => JSON.parse(db.prepare("SELECT result_json FROM reviews WHERE id=?").get(id).result_json));
  const logs = [];
  const stats = await store.compact({ log: message => logs.push(message) });
  assert.equal(stats.linked, 2, "같은 PDF 사본 2개를 보관본 연결로 바꿈");
  assert.equal(stats.freedBytes, pdf.length * 2);
  assert.equal(stats.movedRows, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pdf_extracts").get().n, 1, "같은 추출 결과는 한 부");
  for (const [k, id] of ids.entries()) {
    const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(id).result_json;
    assert.ok(!row.includes("조사기관 한국갤럽"), "기록에는 추출 결과가 들어 있지 않다");
    assert.deepEqual(store.readResult(row), before[k], "읽으면 예전과 같은 내용");
    assert.equal(store.readResult(row, { withPdfs: false }).pdfs, undefined);
    assert.deepEqual(readFileSync(join(dataDir, id, "registration")), pdf, "PDF 내용은 그대로");
    assert.equal(readFileSync(join(dataDir, id, "image-0")).toString(), `그림 ${k}`, "서로 다른 그림은 각자 그대로");
    assert.equal(statSync(join(dataDir, id, "registration")).ino, statSync(join(dataDir, "blobs", readdirSync(join(dataDir, "blobs")).find(n => readFileSync(join(dataDir, "blobs", n)).equals(pdf)))).ino);
  }
  // 두 번 돌려도 바뀌는 것이 없다.
  const again = await store.compact();
  assert.equal(again.linked + again.movedRows, 0);

  // 2) 새 검토 저장: 같은 PDF는 공간을 더 쓰지 않고, 기록은 지문만 담는다.
  const fresh = "44444444-4444-4444-8444-444444444444";
  mkdirSync(join(dataDir, fresh));
  await store.saveFile(join(dataDir, fresh, "registration"), pdf);
  assert.ok(statSync(join(dataDir, fresh, "registration")).nlink >= 4, "보관본 + 기존 3건 + 새 1건이 같은 파일");
  const packed = store.packResult(result(fresh));
  assert.ok(packed.includes("pdfsRef") && !packed.includes("조사기관 한국갤럽"));
  assert.deepEqual(store.readResult(packed), result(fresh));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pdf_extracts").get().n, 1);
  // pdfs가 없는 결과와 예전 형식 글은 그대로 읽는다.
  assert.deepEqual(store.readResult(JSON.stringify({ id: "x" })), { id: "x" });
  assert.deepEqual(store.readResult(store.packResult({ id: "y", findings: [] })), { id: "y", findings: [] });
  // 방금 만든 폴더(1분 이내)는 정리하지 않는다(저장 중일 수 있음).
  writeFileSync(join(dataDir, fresh, "questionnaire"), pdf);
  assert.equal((await store.compact()).linked, 0);
  db.close();
  console.log("storage tests passed");
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
