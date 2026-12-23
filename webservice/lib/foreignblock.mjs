// 다른 조사 설명 괄호(2026-12-23 전반 QA, 담당자 "같은 문제가 계속"). 기사가 지난 회차·함께 발표된 다른 조사를 괄호로 설명하면
// ("한길리서치의 직전 조사(쿠키뉴스 의뢰, 12~14일 조사, …, 표본오차는 95% 신뢰수준에서 ±3.1%p)와 비교하면",
//  "직전 11월 4주차 조사(11월 28~30일·2001명)대비", "12월 1주차 국정수행 평가 주간집계 결과(…·전국 성인남녀 2510명·표본오차 95% 신뢰수준 …)")
// 괄호 속 숫자는 이번 조사의 값이 아니다. 우연히 이번 등록값(신뢰수준 95%)이나 결과표 칸(사례수 2001)과 같아 초록이 됐다(5건 시범 틀린 초록 4개).
// 검토가 모두 끝난 뒤(AI 포함) 이런 괄호 속 숫자는 초록·빨강으로 두지 않고 'PDF에 없는 다른 조사 정보'(연보라)로 표시한다.
// 다른 조사 괄호로 보는 경우:
//   ① 괄호 바로 앞이 지난 회차 말: '직전(·이전·앞선·지난번) … 조사(', '지난주·지난달 조사('
//   ② 괄호 안에 조사 설명 말(표본오차·응답률·신뢰수준·ARS·무선…)과 함께 이번 등록 표본 수와 다른 표본 수(100명 이상)가 있음
//   ③ 괄호 안에 조사 설명 말과 조사 날짜가 있는데, 이번 등록 조사일과 하루도 겹치지 않음
//      ('N월 N주 조사('만으로는 보지 않는다 — 갤럽 "‘12월 1주’ 조사(무선전화면접·표본오차 …)"는 이번 조사. '사례수'(집단 인원)도 아님)
// 지난 회차 괄호라도 결과표의 지난 시점 줄(리서치뷰 추이표 '2026년 11월(11/7~8)')과 맞은 초록은 이번 PDF에 있는 정보라 그대로 둔다.
// 괄호 안에 이번 등록 표본 수가 있고 ①이 아니면 이번 조사 설명이라 건드리지 않는다.
import { registrationText } from "./fields.mjs";
import { registrationValue } from "./numbers.mjs";

const PRIOR_LEAD = /(?:직전|이전|앞선|지난번|지난\s*(?:주|달|번|회차?))\s*(?:[^\s()]{1,14}\s+){0,3}?(?:[^\s()]{0,14})?(?:조사|집계|결과)\s*$/;
const METHOD_WORD = /표본\s*오차|응답률|신뢰\s*수준|ARS|전화\s*면접|자동\s*응답|무선|유선|성인\s*남녀|유권자/;
const PERIOD_ROW = /\d{4}\s*년|\d{1,2}\s*월|\d{1,2}\/\d{1,2}|\d+\s*차/;
const SAMPLE_IN = /(\d{1,2}\s*천\s*\d{0,3}|\d{1,3}(?:,\d{3})+|\d{3,6})\s*명/g;
const toSample = raw => { const k = raw.match(/(\d+)\s*천\s*(\d*)/); return k ? Number(k[1]) * 1000 + Number(k[2] || 0) : Number(raw.replace(/,/g, "")); };

// 괄호 속 조사 날짜('11월 22~23일', '12~14일', '11월 28~30일')가 이번 등록 조사일과 하루도 겹치지 않으면 다른 회차다.
function innerDays(inner) {
  const out = [];
  for (const m of inner.matchAll(/(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*(?:일)?\s*[~∼\-]\s*(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일/g)) {
    const from = Number(m[2]), to = Number(m[4]);
    if (from > 31 || to > 31) continue;
    out.push({ month: m[1] ? Number(m[1]) : null, day: from }, { month: m[3] ? Number(m[3]) : m[1] ? Number(m[1]) : null, day: to });
  }
  return out;
}
export function ownDays(registration) {
  return [...String(registration || "").matchAll(/20\d{2}-(\d{2})-(\d{2})/g)].map(m => ({ month: Number(m[1]), day: Number(m[2]) }));
}
export function foreignBlocks(articleText, ownSample, own = []) {
  const out = [];
  for (const m of articleText.matchAll(/\(((?:[^()\n]|\([^()\n]{0,10}\)){6,240})\)/g)) {
    const inner = m[1], start = m.index, end = m.index + m[0].length;
    const lead = articleText.slice(Math.max(0, start - 60), start).split(/[.!?\n]\s/).at(-1);
    const samples = [...inner.matchAll(SAMPLE_IN)].map(s => toSample(s[1])).filter(n => n >= 100);
    const hasOwn = ownSample && samples.includes(ownSample);
    let kind = null;
    if (PRIOR_LEAD.test(lead)) kind = "other_period";
    else if (ownSample && !hasOwn && samples.length && METHOD_WORD.test(inner) && !/사례\s*수/.test(inner)) kind = "other_survey";
    else if (own.length && !hasOwn && METHOD_WORD.test(inner)) {
      const days = innerDays(inner);
      if (days.length && !days.some(d => own.some(o => o.day === d.day && (d.month == null || d.month === o.month)))) kind = "other_period";
    }
    if (kind) out.push({ start, end, kind });
  }
  return out;
}

export function guardForeignBlocks(findings, articleText, pdfs) {
  const stats = { blocks: 0, changed: 0 };
  if (!articleText || !findings?.length) return stats;
  const reg = registrationText(pdfs || {});
  const ownSample = Number(registrationValue(reg, "sample")?.value) || 0;
  const blocks = foreignBlocks(articleText, ownSample, ownDays(reg));
  stats.blocks = blocks.length;
  if (!blocks.length) return stats;
  for (const f of findings) {
    // 'PDF에 없음' 표시가 붙은 채 AI가 초록으로 바꾼 숫자(17409 "직전 11월 4주차 조사(…·2001명)")도 거둔다. 회색 연보라는 그대로.
    if (!f.id?.startsWith("number-") || !f.article || (f.outsidePdf && f.status === "추가 확인 필요")) continue;
    const block = blocks.find(b => f.article.start > b.start && f.article.end <= b.end);
    if (!block || !["충족·일치", "수치 불일치", "추가 확인 필요"].includes(f.status)) continue;
    if (f.status === "충족·일치" && f.pdf?.role === "statistics" && PERIOD_ROW.test(String(f.pdf.row || ""))) continue;
    const was = f.status;
    Object.assign(f, {
      status: "추가 확인 필요", comparisonReason: block.kind, outsidePdf: true, foreignBlock: true, pdf: null,
      ...(block.kind === "other_period" ? { changeKind: "prior" } : {}),
      ...(was !== "추가 확인 필요" ? { ruleDetail: f.detail } : {}),
      detail: block.kind === "other_period"
        ? "지난 회차 조사를 설명하는 괄호 속 숫자입니다. 이번 조사 값이 아니라 이번 PDF와 대조하지 않았습니다."
        : "이번 조사와 표본 수가 다른 조사를 설명하는 괄호 속 숫자입니다. 이번 PDF에는 원래 없는 값이라 대조하지 않았습니다.",
    });
    stats.changed++;
  }
  return stats;
}
