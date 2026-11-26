// 담당자 의견 → Claude가 읽고 프로그램을 고치기 위한 꾸러미(2026-11-25).
// 의견 글만으로는 어떤 기사의 어떤 숫자였는지 재현할 수 없으므로, 그 사례의 기사·PDF·판정을 함께 묶는다.

export const NOTE_LIMIT = 2000;
const VIEW_ROLES = ["registration", "questionnaire", "statistics"];
const ROLE_NAMES = { registration: "등록현황(_1)", questionnaire: "질문지(_2)", statistics: "결과통계표(_3)", articlePdf: "기사 PDF", articleHtml: "기사 HTML" };

// 의견을 쓸 때 화면에서 보던 것(고른 항목, 보던 PDF 쪽)을 서버가 원본 판정에서 다시 꺼내 저장한다.
// 화면이 보낸 글을 그대로 믿지 않고, 판정 내용은 저장된 검토 결과에서만 가져온다.
export function noteContext(result, findingId, view) {
  const context = {};
  const finding = findingId ? result.findings?.find(f => f.id === findingId) : null;
  if (finding) context.finding = { id: finding.id, item: finding.item, status: finding.status, detail: finding.detail || "",
    article_quote: finding.article?.quote || null, pdf: finding.pdf ? { role: finding.pdf.role, page: finding.pdf.page, quote: finding.pdf.quote || null } : null,
    ai_confirmed: Boolean(finding.aiConfirmed),
    ...(finding.answer ? { answer: { quote: finding.answer.quote, snippet: finding.answer.snippet, title: finding.answer.title || "" } } : {}) };
  const page = Number(view?.page);
  if (VIEW_ROLES.includes(view?.role) && result.pdfs?.[view.role] && Number.isInteger(page) && page >= 1 && page <= (result.pdfs[view.role].pages?.length || 0))
    context.view = { role: view.role, page };
  return context;
}

export function cleanNoteText(text) {
  const value = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!value) throw new Error("의견 내용을 적어 주세요.");
  if (value.length > NOTE_LIMIT) throw new Error(`의견은 ${NOTE_LIMIT}자까지 적을 수 있습니다.`);
  return value;
}

const safeName = s => String(s || "").replace(/[^\w가-힣.-]+/g, "_").slice(0, 40) || "번호없음";
export const caseFolder = review => `사례_${safeName(review.registration_number)}_${review.id.slice(0, 8)}`;

function where(context) {
  const parts = [];
  const f = context.finding;
  if (f) {
    parts.push(`항목 "${f.item}" · 판정 ${f.status}${f.ai_confirmed ? "(AI 확인)" : ""} · id ${f.id}`);
    if (f.article_quote) parts.push(`기사 근거: "${f.article_quote}"`);
    if (f.pdf) parts.push(`PDF 근거: ${ROLE_NAMES[f.pdf.role] || f.pdf.role} ${f.pdf.page}쪽${f.pdf.quote ? ` "${f.pdf.quote}"` : ""}`);
    if (f.answer) parts.push(`정답지 근거: 「${f.answer.title}」 ${f.answer.quote} ("${f.answer.snippet}")`);
  }
  if (context.view) parts.push(`보던 자료: ${ROLE_NAMES[context.view.role]} ${context.view.page}쪽`);
  return parts;
}

// Claude가 가장 먼저 읽는 요약 문서. 사례별로 의견과 담당자 수정, 들어 있는 파일을 적는다.
export function notesMarkdown({ exportedAt, scope, cases }) {
  const lines = [`# 담당자 의견 꾸러미`, ``, `- 내려받은 시각: ${exportedAt}`, `- 범위: ${scope === "new" ? "지난번 내려받은 뒤 새로 쓴 의견" : "의견·수정이 있는 모든 사례"}`,
    `- 사례 ${cases.length}개 · 의견 ${cases.reduce((n, c) => n + c.notes.length, 0)}건 · 담당자 수정 ${cases.reduce((n, c) => n + c.corrections.length, 0)}건`, ``,
    `각 사례 폴더: review.json(그때의 기사 본문·PDF 추출·판정 전체), notes.json(의견), corrections.json(담당자 수정), 원본 PDF·기사 그림.`, ``];
  for (const c of cases) {
    const r = c.review;
    lines.push(`## ${caseFolder(r)}`, ``, `- 등록번호: ${r.registration_number || "미확인"}`, `- 기사: ${r.article_url || "(파일로 올린 기사)"}`,
      `- 검토한 때: ${r.created_at} · AI 모델 ${r.model || "없음"}${r.completed_at ? ` · 검토 완료 ${r.completed_at}` : ""}`);
    if (c.siblings.length) lines.push(`- 같은 기사의 다른 조사: ${c.siblings.map(s => caseFolder(s)).join(", ")}`);
    lines.push(`- 파일: ${c.files.join(", ") || "없음"}`, ``);
    if (c.notes.length) {
      lines.push(`### 의견`, ``);
      for (const note of c.notes) {
        lines.push(`- **${note.created_at}**${note.exported_at && scope === "all" ? " (이전에 내려받음)" : ""}`);
        for (const part of where(note.context)) lines.push(`  - ${part}`);
        lines.push(...note.text.split("\n").map(line => `  > ${line}`), ``);
      }
    }
    if (c.corrections.length) {
      lines.push(`### 담당자 수정(관리자 보기)`, ``);
      for (const fix of c.corrections) lines.push(`- ${fix.created_at} · ${fix.finding_id} → ${fix.corrected_status}${fix.error_type ? ` · 유형 ${fix.error_type}` : ""}${fix.verified ? " · 근거 확인" : ""}${fix.corrected_quote ? ` · 구절 "${fix.corrected_quote}"` : ""}${fix.note ? ` · ${fix.note}` : ""}`);
      lines.push(``);
    }
  }
  return lines.join("\n");
}

// cases: [{ review(행), result, notes, corrections, siblings, files: [{ name, data }] }]
export function bundleEntries({ exportedAt, scope, cases }) {
  const entries = [];
  const summary = cases.map(c => ({ ...c, files: c.files.map(f => f.name) }));
  entries.push({ name: "의견목록.md", data: notesMarkdown({ exportedAt, scope, cases: summary }) });
  for (const c of cases) {
    const folder = caseFolder(c.review);
    entries.push({ name: `${folder}/review.json`, data: JSON.stringify({ ...c.result, completed_at: c.review.completed_at || null, missed_count: c.review.missed_count || 0 }, null, 1) });
    entries.push({ name: `${folder}/notes.json`, data: JSON.stringify(c.notes, null, 1) });
    entries.push({ name: `${folder}/corrections.json`, data: JSON.stringify(c.corrections, null, 1) });
    for (const file of c.files) entries.push({ name: `${folder}/${file.name}`, data: file.data });
  }
  entries.push({ name: "bundle.json", data: JSON.stringify({ exported_at: exportedAt, scope, cases: cases.map(c => c.review.id), notes: cases.flatMap(c => c.notes.map(n => n.id)) }, null, 1) });
  return entries;
}
