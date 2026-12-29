// 구글 시트 '공표' 탭 기록 창구(대기 목록·작성·지우기·한 건 미리보기). 쓰기·지우기는 담당자 단추와 확인 창 뒤에만.
// server.mjs에서 그대로 옮겨 왔다(2026-12-28 구조 나누기, 동작 변화 없음). 서버가 함께 쓰는 것(db·기록장 등)은 ctx로 받는다.
import { sheetIndex, lookup as lookupSheet, forgetSheetIndex } from "../lib/sheetindex.mjs";
import { sheetRow, checkSheetRow, sheetCounts, sheetUrlKey } from "../lib/sheetrow.mjs";

export function registerSheetRoutes(app, ctx) {
  const { db, store, activity, failRequest, logError } = ctx;
// 구글 시트 '공표' 탭 기록(2026-12-22). 동료와 함께 쓰는 실무 시트라 담당자가 내용을 보고 단추를 눌렀을 때만 쓴다.
// - 자동·반자동 모드에서 검토가 끝난 기사는 '시트 기록 대기 목록'에 쌓이고, 담당자가 고른 것을 [선택한 N건 시트에 기록] 한 번으로 쓴다.
// - 시트 쪽 Apps Script(docs/sheet-apps-script.gs): 같은 URL 찾기, 동료가 쓰는 줄 아래 빈 줄에 추가(골든룰),
//   A열에 '먼저 검토한 사람 이름'이 뜬 '이 서버가 쓴 줄'만 담당자 단추로 지우기.
db.exec(`CREATE TABLE IF NOT EXISTS sheet_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, url_key TEXT NOT NULL, review_id TEXT, status TEXT NOT NULL,
    sheet_row INTEGER, row_json TEXT, already TEXT
  ); CREATE INDEX IF NOT EXISTS sheet_log_key ON sheet_log(url_key);`);
const SHEET_PENDING_DAYS = 3;
// 시트 연결(12-23) 전에 한 검토는 대기 목록에 안 보인다(2026-12-23 담당자: "이전에 했던 건 나오지 않게, 헷갈려") — 이 시각 뒤 검토만
const SHEET_QUEUE_FROM = process.env.NESDC_SHEET_QUEUE_FROM || "2026-12-23T07:10:00.000Z";
const sheetReady = () => Boolean(process.env.NESDC_SHEET_URL && process.env.NESDC_SHEET_KEY);
async function callSheet(body) {
  const response = await fetch(process.env.NESDC_SHEET_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ ...body, key: process.env.NESDC_SHEET_KEY }), redirect: "follow", signal: AbortSignal.timeout(60000) });
  const text = await response.text();
  try { return JSON.parse(text); } catch { throw new Error(`시트 응답을 읽지 못했습니다(${response.status}).`); }
}
function sheetResults(id) {
  const row = db.prepare("SELECT result_json FROM reviews WHERE id=?").get(id);
  if (!row) return null;
  const result = store.readResult(row.result_json, { withPdfs: false });
  const others = (result.group?.members || []).filter(m => m.id !== id)
    .map(m => db.prepare("SELECT result_json FROM reviews WHERE id=?").get(m.id)).filter(Boolean)
    .map(r => store.readResult(r.result_json, { withPdfs: false }));
  return [result, ...others];
}
const sheetLogged = key => db.prepare("SELECT status, sheet_row, already, review_id FROM sheet_log WHERE url_key=? ORDER BY id DESC LIMIT 1").get(key);
function sheetLog(entry) {
  db.prepare("INSERT INTO sheet_log (at, url_key, review_id, status, sheet_row, row_json, already) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(new Date().toISOString(), entry.key, entry.review_id || null, entry.status, entry.sheet_row ?? null, entry.row ? JSON.stringify(entry.row) : null, entry.already || null);
}
// 한 줄 쓰기(담당자 승인 뒤에만 불림). 결과: { ok, sheetRow, already } 또는 { ok:false, error, duplicate }
async function writeSheetRow(reviewId, input) {
  if (!sheetResults(reviewId)) return { ok: false, error: "검토 이력이 없습니다." };
  const { row, error } = checkSheetRow(input);
  if (error) return { ok: false, error };
  const answer = await callSheet({ action: "append", row });
  const key = sheetUrlKey(row.url);
  if (!answer.ok) {
    if (answer.duplicate) sheetLog({ key, review_id: reviewId, status: "duplicate", sheet_row: answer.duplicate.row });
    return { ok: false, error: answer.error || "시트에 쓰지 못했습니다.", duplicate: answer.duplicate || null };
  }
  sheetLog({ key, review_id: reviewId, status: "written", sheet_row: answer.row, row, already: answer.already || null });
  forgetSheetIndex();
  activity.add("server", [{ type: "sheet_row", review_id: reviewId, detail: { row: answer.row, codes: row.codes, already: answer.already || null } }]);
  // 시트에 붙은 Apps Script가 옛 코드면 H열(등록번호)을 쓰지 않는다 — 알려서 직접 적게 한다.
  const registrationMissed = Boolean(row.registration) && answer.registration !== true;
  return { ok: true, sheetRow: answer.row, already: answer.already || null, registrationMissed };
}
// 시트에 쓰는 것은 담당자가 [작성] 단추를 누르고 확인 창까지 눌렀을 때뿐이다(2026-12-22 담당자: "작성 버튼을 눌러야 적어야 해, 나한테 허락을 받아야").
// 검토가 끝났다고 저절로 쓰지 않는다. 검토가 끝난 기사는 '시트 기록 대기 목록'에 쌓인다.
const humanOnly = (req, res) => {
  if (req.feedbackAgent) { res.sendStatus(403); return false; } // 자동 도구(의견 열쇠)는 쓰지도 지우지도 못함
  if (!sheetReady()) { res.status(400).json({ error: "시트 기록이 아직 설정되지 않았습니다." }); return false; }
  if (req.body?.confirmed !== true) { res.status(400).json({ error: "담당자 확인 없이 시트를 바꾸지 않습니다." }); return false; }
  return true;
};
app.get("/api/sheet/available", (_req, res) => res.json({ on: sheetReady() }));
// 자동 모드가 찾은 기사 중 이미 시트에 적힌 기사 찾기(2026-12-23 담당자): 시트를 링크 공개 CSV로 한 번 읽어(읽기만) 주소·제목으로 맞춘다.
app.post("/api/sheet/lookup", async (req, res) => {
  const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 2000).map(i => ({ url: String(i?.url || ""), title: String(i?.title || "") }));
  try {
    const index = await sheetIndex({ fresh: req.body?.fresh === true });
    // 구글의 CSV 내보내기는 방금 쓴 줄이 몇 분 늦게 보일 수 있다(2026-12-29): 이 서버가 쓴 기록(sheet_log)도 함께 본다.
    const found = lookupSheet(index, items).map((f, k) => {
      if (f) return f;
      const log = sheetLogged(sheetUrlKey(items[k].url));
      if (log?.status !== "written") return null;
      const mine = db.prepare("SELECT row_json FROM sheet_log WHERE url_key=? AND status='written' ORDER BY id DESC LIMIT 1").get(sheetUrlKey(items[k].url));
      const row = JSON.parse(mine?.row_json || "{}");
      return { how: "written", row: log.sheet_row, title: row.title || "", checker: row.checker || "", outlet: row.outlet || "", published: row.published || "", registration: "" };
    });
    res.json({ rows: index.rows, found });
  }
  catch (error) { failRequest(req, res, error, 502); }
});
// 시트 기록 대기 목록: 최근 3일 검토 중 URL이 있고 아직 기록·'기록 안 함'·중복 처리하지 않은 기사(여러 조사 기사는 한 줄)
app.get("/api/sheet/pending", async (_req, res) => {
  const recent = new Date(Date.now() - SHEET_PENDING_DAYS * 86400e3).toISOString();
  const since = recent > SHEET_QUEUE_FROM ? recent : SHEET_QUEUE_FROM;
  const rows = db.prepare("SELECT id, created_at, article_url FROM reviews WHERE created_at >= ? AND article_url IS NOT NULL AND article_url <> '' ORDER BY created_at DESC LIMIT 400").all(since);
  const seen = new Set(), items = [];
  for (const r of rows) {
    const key = sheetUrlKey(r.article_url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (sheetLogged(key)) continue; // 기록함·기록 안 함·이미 시트에 있음·중복이라 지움 → 다시 안 보임
    try {
      const results = sheetResults(r.id);
      if (!results?.[0]?.findings) continue; // 정리된(7일 지난) 검토
      items.push({ review_id: r.id, created_at: r.created_at, key, row: sheetRow(results), counts: sheetCounts(results), registration: results.map(x => x.registration_number).filter(Boolean) });
    } catch (error) { logError("sheet-pending", error); }
    if (items.length >= 100) break;
  }
  let checkError = null;
  if (sheetReady() && items.length) {
    try {
      const answer = await callSheet({ action: "checkMany", urls: items.map(i => i.row.url) });
      if (!answer.ok) checkError = answer.error;
      else items.forEach((item, k) => { item.found = answer.found?.[k] || null; if (answer.outlets?.[k]) item.row.outlet = answer.outlets[k]; });
    } catch (error) { checkError = error.message; }
  }
  // A열에 '먼저 검토한 사람 이름'이 뜬 채로 남아 있는 줄(이 서버가 쓴 줄, 아직 안 지움)
  const alerts = db.prepare(`SELECT l.review_id, l.sheet_row, l.already, l.row_json, l.at FROM sheet_log l WHERE l.status='written' AND l.already IS NOT NULL AND l.at >= ?
    AND NOT EXISTS (SELECT 1 FROM sheet_log r WHERE r.url_key=l.url_key AND r.id > l.id) ORDER BY l.id DESC LIMIT 50`).all(recent)
    .map(a => ({ review_id: a.review_id, row: a.sheet_row, already: a.already, at: a.at, title: JSON.parse(a.row_json || "{}").title || "" }));
  const writtenToday = db.prepare("SELECT COUNT(*) AS n FROM sheet_log WHERE status='written' AND at >= ?").get(new Date(Date.now() - 86400e3).toISOString()).n;
  res.json({ on: sheetReady(), days: SHEET_PENDING_DAYS, items, alerts, writtenToday, checkError });
});
// 담당자가 고른 여러 건을 한 번에 기록(차례대로 하나씩, 골든룰은 Apps Script가 매번 확인)
app.post("/api/sheet/write", async (req, res) => {
  if (!humanOnly(req, res)) return;
  const list = Array.isArray(req.body.items) ? req.body.items.slice(0, 100) : [];
  if (!list.length) return res.status(400).json({ error: "기록할 기사를 고르지 않았습니다." });
  const results = [];
  for (const item of list) {
    try { results.push({ review_id: item.review_id, ...(await writeSheetRow(String(item.review_id || ""), item.row)) }); }
    catch (error) { results.push({ review_id: item.review_id, ok: false, error: `시트에 쓰지 못했습니다: ${error.message}` }); break; }
  }
  res.json({ results });
});
// '기록 안 함': 대기 목록에서 뺀다(시트는 건드리지 않음)
app.post("/api/sheet/skip", (req, res) => {
  if (req.feedbackAgent) return res.sendStatus(403);
  const key = sheetUrlKey(req.body?.url);
  if (!key) return res.status(400).json({ error: "기사 URL이 없습니다." });
  sheetLog({ key, review_id: req.body?.review_id || null, status: "skipped" });
  res.json({ ok: true });
});
// A열에 이름이 뜬 줄(이미 다른 사람이 검토한 공표) 지우기: 담당자 단추 + 확인 창 뒤에만, 이 서버가 쓴 그 줄만.
app.post("/api/sheet/remove", async (req, res) => {
  if (!humanOnly(req, res)) return;
  const mine = db.prepare("SELECT * FROM sheet_log WHERE review_id=? AND status='written' ORDER BY id DESC LIMIT 1").get(String(req.body.review_id || ""));
  if (!mine || Number(req.body.row) !== mine.sheet_row || !mine.already) return res.status(400).json({ error: "이 프로그램이 쓴 줄 중 A열에 이름이 뜬 줄만 지울 수 있습니다. 시트에서 직접 확인해 주세요." });
  const row = JSON.parse(mine.row_json || "{}");
  try {
    const answer = await callSheet({ action: "remove", row: mine.sheet_row, url: row.url, checker: row.checker, title: row.title });
    if (!answer.ok) return res.status(409).json({ error: answer.error || "지우지 못했습니다." });
    sheetLog({ key: mine.url_key, review_id: mine.review_id, status: "removed_duplicate", sheet_row: mine.sheet_row, already: answer.already || mine.already });
    activity.add("server", [{ type: "sheet_row_removed", review_id: mine.review_id, detail: { row: mine.sheet_row, already: answer.already || null } }]);
    res.json({ ok: true, removed: answer.removed, already: answer.already || mine.already });
  } catch (err) { res.status(502).json({ error: `시트에서 지우지 못했습니다: ${err.message}` }); }
});
// 검토 화면 한 건 미리보기·기록(같은 안전장치)
app.get("/api/reviews/:id/sheet-row", async (req, res) => {
  const results = sheetResults(req.params.id);
  if (!results) return res.status(404).json({ error: "검토 이력이 없습니다." });
  const row = sheetRow(results);
  let found = null, checkError = null;
  if (sheetReady() && row.url) {
    try {
      const answer = await callSheet({ action: "check", url: row.url });
      if (answer.ok) { found = answer.found || null; if (answer.outlet) row.outlet = answer.outlet; } // 시트에서 동료들이 쓰는 언론사 이름
      else checkError = answer.error;
    } catch (error) { checkError = error.message; }
  }
  res.json({ on: sheetReady(), row, found, checkError, logged: row.url ? sheetLogged(sheetUrlKey(row.url)) || null : null });
});
app.post("/api/reviews/:id/sheet-row", async (req, res) => {
  if (!humanOnly(req, res)) return;
  try {
    const out = await writeSheetRow(req.params.id, req.body.row);
    res.status(out.ok ? 200 : 409).json(out);
  } catch (err) { res.status(502).json({ error: `시트에 쓰지 못했습니다: ${err.message}` }); }
});
  return {  };
}
