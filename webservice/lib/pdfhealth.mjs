// 결과통계표(_3) 읽기 건강 검사(2026-12-15 담당자 결정). 프로그램이 PDF 표를 읽은 직후 "제대로 읽었나"를 스스로 잰다.
// 처음 보는 기관 양식이면 표 제목을 못 읽거나(리서치웰 【표3-1】, 리서치뷰 칸 속 제목, KSOI 이어진 표) 칸을 거의 못 읽어(여론조사꽃 깨진 글꼴,
// 코리아리서치) 회색이 쏟아졌고, 담당자가 의견을 남겨야 고쳐졌다. 이상하면 화면에 알리고 의견 꾸러미에 자동 의견을 넣어 다음 날 자동 작업이 고친다.
// AI는 쓰지 않는다. 기준(2026-12-15 측정): 지금 버전으로 읽은 정상 PDF 22개는 제목 없는 칸 최대 19%·쪽당 칸 최소 15개,
// 과거 문제 PDF 5개(17379·17385·17388·17397·17401)는 제목 없는 칸 44~100% 또는 쪽당 칸 0~5개.
export const TITLELESS_LIMIT = 0.3;
export const CELLS_PER_PAGE_MIN = 10;

export function pdfHealth(statistics) {
  if (!statistics?.pages?.length) return null;
  const cells = (statistics.table_values || []).filter(v => v.unit === "%");
  const textPages = statistics.pages.filter(p => String(p.text || "").replace(/\s/g, "").length > 200);
  // 제목 없이 질문('문2) …')만 있는 표는 질문을 제목으로 쓴다(lib/numbers.mjs normalizeCell) — 못 읽은 것으로 세지 않는다(2026-12-23 한길리서치 17420).
  const titleless = cells.filter(v => !v.table_title && !v.table_question);
  const titlelessRatio = cells.length ? titleless.length / cells.length : 0;
  const perPage = textPages.length ? cells.length / textPages.length : null;
  const problems = [];
  if (textPages.length >= 5 && perPage < CELLS_PER_PAGE_MIN) {
    problems.push({ kind: "few_cells", page: textPages[0].number ?? 1,
      text: `표 칸을 거의 읽지 못했습니다(글자가 있는 ${textPages.length}쪽에서 % 칸 ${cells.length}개, 쪽당 ${Math.round(perPage)}개).` });
  }
  if (cells.length >= 100 && titlelessRatio >= TITLELESS_LIMIT) {
    const pages = [...new Set(titleless.map(v => v.page))].sort((a, b) => a - b);
    problems.push({ kind: "titleless", page: pages[0],
      text: `표 제목을 읽지 못한 칸이 ${Math.round(titlelessRatio * 100)}%입니다(${pages.length}쪽: ${pages.slice(0, 8).join("·")}${pages.length > 8 ? " …" : ""}쪽). 같은 이름 칸이 여러 표에 겹쳐 회색이 많을 수 있습니다.` });
  }
  return { ok: !problems.length, problems, cells: cells.length, textPages: textPages.length, titlelessPercent: Math.round(titlelessRatio * 100) };
}

// 이상한 PDF는 의견 꾸러미에 자동 의견 하나를 넣는다. 같은 PDF(sha256)에는 한 번만(자동 모드가 같은 조사 기사를 여러 건 검토해도).
export function recordHealthNote(db, result, { now = new Date().toISOString(), id }) {
  const health = result.pdfHealth, sha = result.pdfs?.statistics?.sha256;
  if (!health || health.ok || !sha) return null;
  const marker = `"pdf_health_sha256":"${sha}"`;
  if (db.prepare("SELECT 1 FROM notes WHERE instr(context_json, ?) > 0").get(marker)) return null;
  const agency = result.agency ? ` (${result.agency})` : "";
  const text = `[자동 건강 검사] 등록번호 ${result.registration_number || "미확인"}${agency} 결과통계표를 제대로 읽지 못한 것 같습니다.\n`
    + health.problems.map(p => `- ${p.text}`).join("\n")
    + `\n담당자 의견이 아니라 프로그램이 스스로 남긴 의견입니다. 이 기관 양식을 읽도록 고쳐 주세요.`;
  const page = health.problems[0]?.page;
  const context = { pdf_health_sha256: sha, pdf_health: health, ...(Number.isInteger(page) ? { view: { role: "statistics", page } } : {}) };
  db.prepare("INSERT INTO notes (id, review_id, created_at, text, context_json) VALUES (?, ?, ?, ?, ?)").run(id, result.id, now, text, JSON.stringify(context));
  return { id, text };
}
