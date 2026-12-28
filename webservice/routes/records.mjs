// 운영 기록 창구: 담당자 행동 기록·검토 꾸러미·서버 오류 기록장·AI 비용 장부·정확도. 읽기는 대부분 의견 전용 열쇠(Claude 점검 도구)가 쓴다.
// server.mjs에서 그대로 옮겨 왔다(2026-12-28 구조 나누기, 동작 변화 없음). 서버가 함께 쓰는 것(db·기록장 등)은 ctx로 받는다.
import { computeAccuracy } from "../lib/accuracy.mjs";

export function registerRecordRoutes(app, ctx) {
  const { activity, reviewBundleZip, logError, errorLog, aiLedger, db, store } = ctx;
app.post("/api/activity", (req, res) => {
  if (req.feedbackAgent) return res.sendStatus(403);
  res.json({ saved: activity.add(req.body?.session, req.body?.events) });
});
app.get("/api/activity", (req, res) => res.set("Cache-Control", "no-store").json(activity.after(req.query.after)));
app.post("/api/review-bundle", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
  if (!ids.length || ids.length > 10 || req.body.ids.length > 10) return res.status(400).json({ error: "검토 id를 1~10개 보내 주세요." });
  try {
    const exportedAt = new Date().toISOString();
    const { zip, count } = await reviewBundleZip({ ids, scope: "live", exportedAt });
    if (!count) return res.status(404).json({ error: "그 검토가 없습니다." });
    res.type("application/zip").send(zip);
  } catch (error) { logError("review-bundle", error); res.status(500).json({ error: "꾸러미를 만들지 못했습니다." }); }
});
// AI 비용 장부(2026-12-28): 최근 날짜별·기능별 추정 금액. scripts/ai-cost.mjs가 의견 열쇠로 읽는다.
// 서버 오류 기록장(2026-12-28, lib/errorlog.mjs): 최근 hours시간(기본 24, 최대 168). scripts/health-check.mjs가 의견 열쇠로 읽는다.
app.get("/api/errors", (req, res) => res.set("Cache-Control", "no-store").json({ errors: errorLog.recent(Math.min(168, Math.max(1, Number(req.query.hours) || 24))) }));
app.get("/api/ai-cost", (req, res) => res.set("Cache-Control", "no-store").json(aiLedger.report(Math.min(60, Math.max(1, Number(req.query.days) || 14)))));
app.get("/api/accuracy", (_req, res) => {
  const reviews = db.prepare("SELECT id, created_at, registration_number, article_url, completed_at, missed_count, result_json FROM reviews ORDER BY created_at DESC").all()
    .map(({ result_json, ...row }) => ({ ...row, result: store.readResult(result_json, { withPdfs: false }) }));
  res.json(computeAccuracy(reviews, db.prepare("SELECT review_id, finding_id, created_at, corrected_status, error_type, note FROM feedback").all()));
});
  return {  };
}
