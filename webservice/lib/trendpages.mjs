// 지난 시점 값과 결과표 추이 그림(2026-12-04 담당자 의견 "보라색들도 pdf 20쪽에 있어 못 읽은 거야", 이데일리 갤럽 17392):
// "올해 3월 대비 … 부동산으로 51%에서 24%로"의 51%는 이번 조사 칸에는 없지만, 갤럽 결과표 20쪽 '분야별 정책 평가 2025-2026'
// 추이 그림에 숫자로 실려 있다. 이런 숫자에 'PDF에 없음'(연보라)을 붙이면 틀린 안내다.
// 그림의 어느 점인지(시점·분야)는 글자 위치만으로 확정할 수 없고 21쪽 이전 정부 그림에도 같은 숫자가 흔하므로 초록으로 하지 않는다.
// 추이 쪽(제목에 'YYYY-YYYY' 또는 '이후')에 그 숫자와 문장 속 주제어가 함께 있으면 회색(직접 확인)으로 바꾸고 그 쪽·위치를 알려 준다.
import { squeeze } from "./numbers.mjs";

const PERCENT = /^(\d+(?:\.\d+)?)%$/;
const TREND_HEAD = /20\d{2}\s*[-~–]\s*20\d{2}|\d{4}년\s*\d{1,2}월\s*이후/;
// 주제어로 쓰지 않는 흔한 말(어느 추이 쪽에나 있는 말). "'잘못하고 있다'는 부정 평가는 직전 조사와 같은 50%"가 '부정'으로 걸리지 않게.
const STOP = new Set(["지난", "올해", "지난해", "대비", "정책", "평가", "조사", "결과", "기준", "이번", "당시", "이후", "이전", "가장", "분야", "긍정률", "부정률", "지지율",
  "긍정", "부정", "잘하고", "잘못하고", "있다", "있다는", "같은", "동일한", "직전", "응답", "응답은", "의견", "전주", "지난주", "대통령", "국정", "직무", "수행", "여론조사", "한국갤럽"]);

function trendPages(statistics) {
  return (statistics?.pages || []).filter(p => p.method === "text" && TREND_HEAD.test(String(p.text || "").replace(/\s+/g, " ").slice(0, 160)));
}

export function checkTrendFigures(findings, text, statistics, sentences) {
  const pages = trendPages(statistics);
  if (!pages.length) return 0;
  let changed = 0;
  for (const f of findings) {
    if (!f.outsidePdf || f.changeKind !== "prior" || !f.article) continue;
    const m = PERCENT.exec(f.article.quote);
    if (!m) continue;
    const at = sentences.findIndex(s => f.article.start >= s.start && f.article.start < s.end);
    if (at < 0) continue;
    const before = text.slice(sentences[Math.max(0, at - 1)].start, f.article.start);
    const topics = [...before.matchAll(/[가-힣]{2,}/g)].map(x => x[0].replace(/(?:으로|에서|에는|은|는|이|가|을|를|의|도|로)$/, ""))
      .filter(w => w.length >= 2 && !STOP.has(w));
    const page = pages.find(p => (p.words || []).some(w => w.text === m[1]) && topics.some(t => squeeze(p.text).includes(t)));
    if (!page) continue;
    const word = page.words.find(w => w.text === m[1]);
    const topic = topics.findLast(t => squeeze(page.text).includes(t));
    Object.assign(f, {
      outsidePdf: false, status: "추가 확인 필요", comparisonReason: "trend_figure", ruleDetail: f.detail,
      pdf: { role: "statistics", page: page.number, rect: word.rect, quote: word.text, method: "text" },
      detail: `지난 시점의 값입니다. 이번 조사 칸에는 없지만 결과통계표 ${page.number}쪽 추이 그림('${topic}' 포함)에 같은 숫자 ${word.text}가 있습니다. 그림에서 그 시점·항목의 점인지 직접 확인하세요.`,
    });
    changed++;
  }
  return changed;
}
