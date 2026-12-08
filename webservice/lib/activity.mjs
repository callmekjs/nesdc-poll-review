// 담당자 행동 기록(2026-12-08): 화면이 보낸 사건을 서버 장부(SQLite)에 7일 동안 둔다.
// 화면에는 보이지 않고, Claude가 의견 전용 열쇠로 읽는다(scripts/watch-activity.mjs).
// 설계 docs/superpowers/specs/2026-12-08-activity-watch-design.md
export const ACTIVITY_LIMITS = { perPost: 100, detailBytes: 2048, readMax: 500, keepDays: 7 };

const TYPE = /^[a-z_]{2,32}$/;
const clip = (value, max) => String(value ?? "").slice(0, max);

function detailJson(detail) {
  if (!detail || typeof detail !== "object") return "{}";
  let text = JSON.stringify(detail);
  if (Buffer.byteLength(text) <= ACTIVITY_LIMITS.detailBytes) return text;
  // 너무 크면 글자 값을 줄여 2KB 안에 맞춘다(형식은 JSON 그대로).
  const short = Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 200) : v]));
  text = JSON.stringify(short);
  return Buffer.byteLength(text) <= ACTIVITY_LIMITS.detailBytes ? text : JSON.stringify({ truncated: text.slice(0, 1800) });
}

export function createActivityStore(db, { now = () => Date.now() } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, session TEXT, type TEXT NOT NULL, review_id TEXT, detail TEXT NOT NULL DEFAULT '{}'
  ); CREATE INDEX IF NOT EXISTS activity_at ON activity(at);`);
  const insert = db.prepare("INSERT INTO activity (at, session, type, review_id, detail) VALUES (?, ?, ?, ?, ?)");
  const select = db.prepare("SELECT id, at, session, type, review_id, detail FROM activity WHERE id > ? ORDER BY id LIMIT ?");
  const remove = db.prepare("DELETE FROM activity WHERE at < ?");
  return {
    /** 사건 목록을 저장하고 저장한 개수를 돌려준다. 형식이 틀린 항목은 버린다. */
    add(session, events) {
      if (!Array.isArray(events)) return 0;
      const at = new Date(now()).toISOString();
      let saved = 0;
      for (const event of events.slice(0, ACTIVITY_LIMITS.perPost)) {
        if (!event || !TYPE.test(String(event.type || ""))) continue;
        insert.run(at, clip(session, 64) || null, event.type, event.review_id ? clip(event.review_id, 64) : null, detailJson(event.detail));
        saved++;
      }
      return saved;
    },
    /** id 다음 기록(최대 limit건)과 마지막 id */
    after(id = 0, limit = ACTIVITY_LIMITS.readMax) {
      const rows = select.all(Math.max(0, Number(id) || 0), Math.min(ACTIVITY_LIMITS.readMax, Math.max(1, Number(limit) || 1)));
      const items = rows.map(row => ({ ...row, detail: JSON.parse(row.detail || "{}") }));
      return { items, last: items.length ? items.at(-1).id : Math.max(0, Number(id) || 0) };
    },
    /** days일보다 오래된 기록을 지우고 지운 개수를 돌려준다. */
    prune(days = ACTIVITY_LIMITS.keepDays) {
      return Number(remove.run(new Date(now() - days * 86400_000).toISOString()).changes);
    },
  };
}

const KST = at => new Date(new Date(at).getTime() + 9 * 3600_000).toISOString().slice(11, 19);
const counts = c => c ? `초록 ${c.green ?? 0} 빨강 ${c.red ?? 0} 회색 ${c.gray ?? 0} 연보라 ${c.purple ?? 0}` : "";
const host = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

/** 기록 한 건을 사람이 읽는 한국어 한 줄로(한국 시각). */
export function describeEvent(item) {
  const d = item.detail || {};
  const id = item.review_id ? ` [${String(item.review_id).slice(0, 8)}]` : "";
  const body = {
    page_open: () => `화면 열림 (버전 ${String(d.revision || "").slice(0, 7)})`,
    review_start: () => `검토 시작 ${host(d.url) || "(주소 없음)"} · 조사 ${d.surveys ?? "?"}개${d.paste ? " · 본문 붙여넣기" : ""}${d.model ? ` · ${d.model}` : ""}${d.files ? ` · ${[].concat(d.files).join(", ")}` : ""}`,
    review_done: () => `검토 끝 ${[].concat(d.numbers || []).join("·")} ${host(d.url)} ${d.seconds ?? "?"}초 · ${counts(d.counts)}${d.image ? ` · 그림 ${counts(d.image)}` : ""}${d.preview ? " (먼저 보여 주기)" : ""}`,
    review_error: () => `검토 실패: ${d.message || ""}`,
    review_open: () => `지난 검토 열기 ${d.number || ""}`,
    tab: () => `조사 탭 이동 → ${d.number || ""}`,
    select: () => `항목 누름: ${d.item || ""} · ${d.status || ""}${d.quote ? ` · "${d.quote}"` : ""}`,
    pdf_view: () => `PDF 보기 ${d.role || ""} ${d.page ?? ""}쪽`,
    correction: () => `담당자 수정: ${d.finding || ""} → ${d.status || ""}`,
    note: () => `의견 ${d.ok ? "저장" : "저장 실패"}${d.text ? `: ${d.text}` : ""}${d.error ? ` (${d.error})` : ""}`,
    ui_error: () => `화면 오류: ${d.message || ""}`,
    reload_prompt: () => `새 버전 안내 ${d.clicked ? "→ 새로고침 누름" : "뜸"}`,
  }[item.type];
  return `${KST(item.at)} ${body ? body() : `${item.type} ${JSON.stringify(d).slice(0, 120)}`}${id}`;
}
