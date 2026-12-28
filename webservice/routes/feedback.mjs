// 담당자 수정·완료 표시·의견(노트)·의견 꾸러미 창구. 의견 꾸러미는 의견 전용 열쇠로 Claude가 가져간다.
// server.mjs에서 그대로 옮겨 왔다(2026-12-28 구조 나누기, 동작 변화 없음). 서버가 함께 쓰는 것(db·기록장 등)은 ctx로 받는다.
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { imageType } from "../lib/articleimages.mjs";
import { verifiedNumericLocation } from "../lib/numeric_examples.mjs";
import { noteContext, cleanNoteText, bundleEntries } from "../lib/feedbackbundle.mjs";
import { makeZip } from "../lib/zip.mjs";

export function registerFeedbackRoutes(app, ctx) {
  const { db, store, failRequest, dataDir, logError } = ctx;
app.post("/api/reviews/:id/feedback", (req, res) => {
  const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(req.params.id);
  if (!row) return res.sendStatus(404);
  const result = store.readResult(row.result_json);
  const { finding_id, corrected_status, error_type, corrected_quote, note, verified, corrected_cell } = req.body || {};
  const original = result.findings.find(f => f.id === finding_id);
  if (!original || !["충족·일치", "누락 의심", "수치 불일치", "내용 불일치", "추가 확인 필요", "비해당", "추출 실패"].includes(corrected_status)) return res.status(400).json({ error: "수정 항목과 판정을 확인하세요." });
  const quote = String(corrected_quote || "").slice(0, 500);
  if (verified && (!quote || ![result.article.text, ...Object.values(result.pdfs).flatMap(pdf => pdf.pages.map(p => p.text))].some(text => text.includes(quote)))) return res.status(400).json({ error: "검증된 사례에는 원문에 실제로 있는 근거 구절이 필요합니다." });
  const wrongLocation = JSON.stringify({ article: original.article, pdf: original.pdf });
  let correctedLocation = null;
  if (corrected_cell) {
    const location = verified === true && verifiedNumericLocation(result, original, corrected_cell, corrected_status);
    if (!location) return res.status(400).json({ error: "근거 확인을 체크하고, 판정과 맞는 문항의 비율 셀을 선택하세요." });
    correctedLocation = JSON.stringify(location);
  } else if (quote) {
    const articleIndex = result.article.text.indexOf(quote);
    if (articleIndex >= 0) correctedLocation = JSON.stringify({ source: "article", start: articleIndex, end: articleIndex + quote.length });
    else for (const [role, pdf] of Object.entries(result.pdfs)) {
      const page = pdf.pages.find(p => p.text.includes(quote));
      if (page) { correctedLocation = JSON.stringify({ source: role, page: page.number }); break; }
    }
  }
  const item = { id: randomUUID(), review_id: req.params.id, finding_id, created_at: new Date().toISOString(), corrected_status,
    error_type: String(error_type || "").slice(0, 100), corrected_quote: quote, note: String(note || "").slice(0, 1000),
    verified: verified ? 1 : 0, wrong_location: wrongLocation, corrected_location: correctedLocation };
  db.prepare("INSERT INTO feedback (id, review_id, finding_id, created_at, corrected_status, error_type, corrected_quote, note, verified, wrong_location, corrected_location) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(...Object.values(item));
  res.json(item);
});

app.post("/api/reviews/:id/complete", (req, res) => {
  if (!db.prepare("SELECT 1 FROM reviews WHERE id=?").get(req.params.id)) return res.sendStatus(404);
  const completedAt = req.body?.completed === false ? null : new Date().toISOString();
  const missed = Number(req.body?.missed_count ?? 0);
  if (!Number.isInteger(missed) || missed < 0 || missed > 1000) return res.status(400).json({ error: "표시 못한 개수는 0 이상의 정수로 적어 주세요." });
  db.prepare("UPDATE reviews SET completed_at=?, missed_count=? WHERE id=?").run(completedAt, completedAt ? missed : 0, req.params.id);
  res.json({ id: req.params.id, completed_at: completedAt, missed_count: completedAt ? missed : 0 });
});
const noteRow = row => ({ id: row.id, review_id: row.review_id, created_at: row.created_at, text: row.text, context: JSON.parse(row.context_json || "{}"),
  exported_at: row.exported_at || null, delivered_at: row.delivered_at || null });
function reviewNotes(id) { return db.prepare("SELECT * FROM notes WHERE review_id=? ORDER BY created_at DESC").all(id).map(noteRow); }
function noteCounts(agent = false) {
  const pending = agent ? "delivered_at IS NULL" : "exported_at IS NULL AND delivered_at IS NULL";
  return db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(" + pending + "), 0) AS fresh FROM notes").get();
}
app.post("/api/reviews/:id/notes", (req, res) => {
  const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "검토 이력이 없습니다." });
  try {
    const text = cleanNoteText(req.body?.text);
    const findingId = typeof req.body?.finding_id === "string" ? req.body.finding_id : null;
    const note = { id: randomUUID(), review_id: req.params.id, created_at: new Date().toISOString(), text,
      context: noteContext(store.readResult(row.result_json), findingId, req.body?.view), exported_at: null, delivered_at: null };
    db.prepare("INSERT INTO notes (id, review_id, created_at, text, context_json) VALUES (?, ?, ?, ?, ?)").run(note.id, note.review_id, note.created_at, note.text, JSON.stringify(note.context));
    res.json({ note, counts: noteCounts() });
  } catch (error) { failRequest(req, res, error); }
});
app.delete("/api/reviews/:id/notes/:noteId", (req, res) => {
  const done = db.prepare("DELETE FROM notes WHERE id=? AND review_id=?").run(req.params.noteId, req.params.id);
  if (!done.changes) return res.status(404).json({ error: "의견을 찾지 못했습니다." });
  res.json({ counts: noteCounts() });
});
app.get("/api/notes/counts", (req, res) => res.json(noteCounts(req.feedbackAgent)));
app.post("/api/feedback-bundle/received", (req, res) => {
  if (!req.feedbackAgent) return res.sendStatus(403);
  const ids = req.body?.note_ids;
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
    return res.status(400).json({ error: "의견 번호를 확인하세요." });
  }
  const mark = db.prepare("UPDATE notes SET delivered_at=? WHERE id=? AND delivered_at IS NULL");
  const receivedAt = new Date().toISOString();
  db.exec("BEGIN");
  try {
    for (const id of new Set(ids)) mark.run(receivedAt, id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.json({ ok: true });
});
// 의견 꾸러미 내려받기: scope "new"는 아직 안 내려받은 의견이 있는 사례만, "all"은 의견·담당자 수정이 있는 모든 사례.
// 같은 기사의 다른 조사(묶음)도 함께 넣어 기사 전체를 재현할 수 있게 한다.
const BUNDLE_FILE = { registration: "registration.pdf", questionnaire: "questionnaire.pdf", statistics: "statistics.pdf", articlePdf: "article.pdf", articleHtml: "article.html" };
async function reviewFiles(id) {
  const names = await readdir(join(dataDir, id)).catch(() => []);
  const files = [];
  for (const name of names.sort()) {
    const raw = await readFile(join(dataDir, id, name)).catch(() => null);
    if (!raw) continue;
    if (BUNDLE_FILE[name]) files.push({ name: BUNDLE_FILE[name], data: raw });
    else if (/^image-\d$/.test(name)) { const type = imageType(raw); if (type) files.push({ name: `${name}.${type.split("/")[1].replace("jpeg", "jpg")}`, data: raw }); }
  }
  return files;
}
// 검토 꾸러미 zip(review.json·PDF·그림). 묶음 검토면 같은 묶음의 다른 조사도 함께 넣는다.
async function reviewBundleZip({ ids, notes = [], corrections = [], scope, exportedAt }) {
  const getReview = db.prepare("SELECT id, created_at, registration_number, article_url, model, completed_at, missed_count, result_json FROM reviews WHERE id=?");
  const rows = new Map();
  for (const id of ids) {
    const row = getReview.get(id);
    if (!row) continue;
    rows.set(id, row);
    for (const member of store.readResult(row.result_json, { withPdfs: false }).group?.members || []) if (!rows.has(member.id)) { const sib = getReview.get(member.id); if (sib) rows.set(member.id, sib); }
  }
  const cases = [];
  for (const row of rows.values()) {
    const { result_json, ...review } = row;
    const result = store.readResult(result_json);
    const siblings = (result.group?.members || []).filter(m => m.id !== review.id).map(m => rows.get(m.id)).filter(Boolean);
    cases.push({ review, result, siblings, notes: notes.filter(n => n.review_id === review.id),
      corrections: corrections.filter(c => c.review_id === review.id), files: await reviewFiles(review.id) });
  }
  return { zip: makeZip(bundleEntries({ exportedAt, scope, cases })), count: cases.length };
}
app.post("/api/feedback-bundle", async (req, res) => {
  const scope = req.body?.scope === "all" && !req.feedbackAgent ? "all" : "new";
  const where = scope === "all" ? "" : req.feedbackAgent ? "WHERE delivered_at IS NULL"
    : "WHERE exported_at IS NULL AND delivered_at IS NULL";
  const notes = db.prepare("SELECT * FROM notes " + where + " ORDER BY created_at").all().map(noteRow);
  const corrections = db.prepare("SELECT * FROM feedback ORDER BY created_at").all();
  const ids = new Set(notes.map(n => n.review_id));
  if (scope === "all") for (const fix of corrections) ids.add(fix.review_id);
  if (!ids.size) return res.status(404).json({ error: scope === "new" ? "새로 쓴 의견이 없습니다." : "내려받을 의견이 없습니다." });
  try {
    const exportedAt = new Date().toISOString();
    const { zip } = await reviewBundleZip({ ids, notes, corrections, scope, exportedAt });
    if (!req.feedbackAgent) {
      const mark = db.prepare("UPDATE notes SET exported_at=COALESCE(exported_at, ?) WHERE id=?");
      // 수동 내려받기 상태는 자동 수집 여부와 별도로 기록한다.
      res.once("finish", () => { for (const note of notes) mark.run(exportedAt, note.id); });
    }
    const stamp = exportedAt.slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
    res.set("Content-Disposition", `attachment; filename="feedback-${stamp}.zip"`).type("application/zip").send(zip);
  } catch (error) { logError("feedback-bundle", error); res.status(500).json({ error: "꾸러미를 만들지 못했습니다." }); }
});
  return { reviewNotes, reviewBundleZip };
}
