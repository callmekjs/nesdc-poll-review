// 격차(%p) 마지막 확인(2026-12-17 회색 4단계). 저장 검토의 회색 %p 257개 중 211개가 "격차·증감폭(%p)으로 보이나 어떤 두 수치의 차이인지
// 확정하지 못했습니다"였다. 규칙 단계에서는 두 숫자가 아직 결과표 칸과 이어지지 않아(AI·이름 칸 확인 전) 짝을 못 찾은 경우가 많다.
// 모든 확인이 끝난 뒤, 다음을 모두 만족하면 초록(빨강은 만들지 않음):
//   ① 문장에 격차 낱말(격차·차이·앞서·뒤져·벌어·웃돌)이 있고, 증감 낱말(상승·하락·올라·떨어져·대비·직전·지난…)은 없다
//   ② 같은 문장의 앞쪽(없으면 바로 앞 문장)에 초록으로 확인된 % 숫자들이 있고, 그중 같은 표의 두 숫자 차이가 기사 %p와 정확히 같다
//   ③ 그 자리의 초록 숫자가 딱 두 개다 — 셋 이상이면 차이가 우연히 맞는 다른 짝을 고를 수 있다(2026-12-17 갤럽 17392
//      "오세훈은 각각 8%, 13%, 16% … 한동훈의 … 차이는 3%포인트": 16−13=3이지만 실제는 한동훈 13−10)
// 예: "더불어민주당 35%, 국민의힘 26%로 두 당의 격차는 9%p였다", "긍정 평가가 25%, 부정 평가가 55%로 격차가 30%p에 달했습니다".
import { segments } from "./numbers.mjs";

const GAP_QUOTE = /^(\d+(?:\.\d+)?)\s*%\s*(?:p|P|포인트)(?:\s*\(p\))?$/;
const GAP_WORD = /격차|차이|앞서|앞섰|앞선|뒤졌|뒤진|뒤져|벌어|웃돌|밑돌/;
const CHANGE_WORD = /상승|하락|올랐|오른|올라|떨어|내린|내려|줄어|줄었|늘어|늘었|높아졌|낮아졌|좁혀|좁아|커졌|대비|직전|지난|전주|전월|전달|보다\s*\d/;
const AFTER_SKIP = /^\s*(?:\(p\))?\s*(?:에서|넘게|이상|이내|안팎|가량|정도|남짓|내외|미만|초과|밖|안)/;
const PERCENT_QUOTE = /^(\d+(?:\.\d+)?)%$/;

export function greenGaps(findings, articleText) {
  const stats = { checked: 0, green: 0 };
  if (!articleText) return stats;
  const sentences = segments(articleText);
  const sentenceOf = start => sentences.findIndex(s => start >= s.start && start < s.end);
  const greens = findings.filter(f => f.status === "충족·일치" && f.article && PERCENT_QUOTE.test(f.article.quote || "")
    && f.pdf?.role === "statistics" && (f.pdf.tableId || f.pdf.table) && (!f.scope || f.scope === "own"));
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || f.outsidePdf) continue;
    if ((f.scope && f.scope !== "own") || f.comparisonReason !== "unresolved_cell") continue;
    const m = String(f.article.quote || "").match(GAP_QUOTE);
    if (!m) continue;
    const at = sentenceOf(f.article.start);
    if (at < 0) continue;
    const sentence = articleText.slice(sentences[at].start, sentences[at].end);
    if (!GAP_WORD.test(sentence) || CHANGE_WORD.test(sentence) || AFTER_SKIP.test(articleText.slice(f.article.end, f.article.end + 6))) continue;
    stats.checked++;
    const gap = Number(m[1]), decimals = (m[1].split(".")[1] || "").length;
    let near = greens.filter(g => sentenceOf(g.article.start) === at && g.article.start < f.article.start);
    if (near.length < 2) near = [...greens.filter(g => sentenceOf(g.article.start) === at - 1), ...near];
    if (near.length !== 2) continue;
    const pairs = [];
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
      const [a, b] = [near[i], near[j]];
      if ((a.pdf.tableId || a.pdf.table) !== (b.pdf.tableId || b.pdf.table) || a.pdf.page !== b.pdf.page) continue;
      const [x, y] = [parseFloat(a.article.quote), parseFloat(b.article.quote)];
      const [dx, dy] = [(String(x).split(".")[1] || "").length, (String(y).split(".")[1] || "").length];
      if (Math.max(dx, dy) !== decimals && !(decimals === 0 && dx === 0 && dy === 0)) continue; // 소수 자리가 맞는 두 값만
      if (Math.abs(Math.round(Math.abs(x - y) * 10) / 10 - gap) > 1e-9) continue;
      pairs.push([a, b]);
    }
    const distinct = new Set(pairs.map(([a, b]) => [parseFloat(a.article.quote), parseFloat(b.article.quote)].sort((p, q) => p - q).join("|")));
    if (distinct.size !== 1) continue;
    const [a, b] = pairs[0];
    Object.assign(f, {
      status: "충족·일치", gapCheck: true, expected: `${gap}%p`, difference: 0, comparisonReason: undefined, ruleDetail: f.detail,
      pdf: { ...a.pdf, quote: `${a.pdf.quote} · ${b.pdf.quote}`, extraRects: b.pdf.rect ? [b.pdf.rect] : [] },
      detail: `기사 ${f.article.quote} — 결과표에서 확인한 두 수치 ${a.article.quote}(${a.pdf.row} / ${a.pdf.column})·${b.article.quote}(${b.pdf.row} / ${b.pdf.column})의 차이와 정확히 같습니다(${a.pdf.page}쪽 같은 표).`,
    });
    stats.green++;
  }
  // 다른 조사 두 수치의 격차(2026-12-23 QA, 17393 "부정평가는 61.5%로 긍정평가보다 26.2%포인트 높았다" — 함께 발표된 국정평가 조사):
  // 바로 앞의 두 숫자가 모두 '다른 조사 값'(연보라)이고 그 차이가 기사 %p와 정확히 같으면, 이 %p도 이번 PDF에 없는 다른 조사 값이다.
  // 색은 회색 그대로 두고 연보라 표시만 붙인다(초록·빨강 아님). 숫자가 셋 이상이거나 차이가 안 맞으면 그대로 둔다.
  const others = findings.filter(f => f.outsidePdf && f.comparisonReason === "other_survey" && f.article && PERCENT_QUOTE.test(f.article.quote || ""));
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || f.outsidePdf || f.comparisonReason !== "unresolved_cell") continue;
    const m = String(f.article.quote || "").match(GAP_QUOTE);
    const at = m ? sentenceOf(f.article.start) : -1;
    if (at < 0 || AFTER_SKIP.test(articleText.slice(f.article.end, f.article.end + 6))) continue;
    let near = others.filter(g => sentenceOf(g.article.start) === at && g.article.start < f.article.start);
    if (near.length < 2) near = [...others.filter(g => sentenceOf(g.article.start) === at - 1), ...near];
    // 같은 문장·앞 문장에 이번 조사로 확인한 숫자가 끼어 있으면 어느 짝인지 모른다
    if (near.length !== 2 || greens.some(g => [at, at - 1].includes(sentenceOf(g.article.start)) && g.article.start < f.article.start && g.article.start > near[0].article.start)) continue;
    const [x, y] = near.map(g => parseFloat(g.article.quote));
    if (Math.abs(Math.round(Math.abs(x - y) * 10) / 10 - Number(m[1])) > 1e-9) continue;
    Object.assign(f, { outsidePdf: true, comparisonReason: "other_survey", scope: near[0].scope || f.scope, pdf: null,
      detail: `앞의 두 수치 ${near[0].article.quote}·${near[1].article.quote}의 차이입니다. 두 수치가 이번 조사 PDF에 없는 다른 조사 값이라 이 격차도 대조하지 않았습니다.` });
    stats.outside = (stats.outside || 0) + 1;
  }
  return stats;
}
