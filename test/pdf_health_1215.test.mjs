// 결과통계표 읽기 건강 검사(2026-12-15): 정상 PDF는 통과, 표 제목을 못 읽었거나 칸을 거의 못 읽은 PDF는 이상으로 보고,
// 이상한 PDF는 의견 꾸러미에 자동 의견을 한 번만 남긴다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { pdfHealth, recordHealthNote } from "../webservice/lib/pdfhealth.mjs";

const { pdfs } = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/fb-1215/case-17401.json.gz", import.meta.url))).toString());
const good = pdfs.statistics;

// 오늘 고친 리서치웰 PDF(【표3-1】 제목 읽음)는 정상
const healthy = pdfHealth(good);
assert.equal(healthy.ok, true, JSON.stringify(healthy.problems));
assert.equal(pdfHealth(null), null, "결과통계표 없으면 검사 안 함");

// 고치기 전처럼 표 제목을 못 읽으면 이상(제목 없는 칸 비율)
const titleless = pdfHealth({ ...good, table_values: good.table_values.map(v => ({ ...v, table_title: "" })) });
assert.equal(titleless.ok, false);
assert.equal(titleless.problems[0].kind, "titleless");
assert.equal(titleless.titlelessPercent, 100);

// 칸을 거의 못 읽으면 이상(쪽당 칸 수)
const few = pdfHealth({ ...good, table_values: good.table_values.filter(v => v.unit === "%").slice(0, 20) });
assert.ok(few.problems.some(p => p.kind === "few_cells"));

// 자동 의견: 이상한 PDF만, 같은 PDF는 한 번만
const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE notes (id TEXT PRIMARY KEY, review_id TEXT NOT NULL, created_at TEXT NOT NULL, text TEXT NOT NULL, context_json TEXT NOT NULL DEFAULT '{}', exported_at TEXT, delivered_at TEXT)");
const result = { id: "r1", registration_number: "17401", agency: "리서치웰", pdfs: { statistics: { sha256: "abc123" } }, pdfHealth: titleless };
const note = recordHealthNote(db, result, { id: "n1" });
assert.ok(note && /자동 건강 검사/.test(note.text) && /17401/.test(note.text) && /리서치웰/.test(note.text));
assert.equal(recordHealthNote(db, { ...result, id: "r2" }, { id: "n2" }), null, "같은 PDF 두 번째 검토는 의견 안 남김");
assert.ok(recordHealthNote(db, { ...result, id: "r3", pdfs: { statistics: { sha256: "other" } } }, { id: "n3" }), "다른 PDF는 남김");
assert.equal(recordHealthNote(db, { ...result, id: "r4", pdfs: { statistics: { sha256: "ok" } }, pdfHealth: healthy }, { id: "n4" }), null, "정상 PDF는 의견 없음");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notes").get().n, 2);
const saved = JSON.parse(db.prepare("SELECT context_json FROM notes WHERE id='n1'").get().context_json);
assert.equal(saved.view.role, "statistics");
console.log("pdf_health_1215 ok");
