// 최초 공표 기사와 숫자 비교(2026-12-16 담당자 요청, docs/superpowers/specs/2026-12-16-initial-article-compare-design.md):
// 결과통계표(_3)가 없으면 기사 결과 숫자는 회색이다. 인용 기사는 최초 공표 기사를 옮겨 쓴 것이므로, 회색 숫자마다
// 최초 공표 기사와 같음 / 다름(최초 값) / 최초 공표에 없음을 '표시'만 한다. 판정(초록·빨강·회색)과 개수는 바꾸지 않는다.
//  1단계(무료): 최초 공표 기사에 값이 정확히 같고 숫자 앞 이름(집단·응답·정당)이 하나 이상 겹치는 숫자가 있으면 같음.
//  2단계(AI, 남은 숫자만): 최초 기사 숫자 후보를 값을 가린 채 보여 주고 같은 사실의 후보를 고르게 한 뒤, 값 비교는 프로그램이 한다.

const NUMBER = /(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(%|％|퍼센트|명)(?!\s*(?:p\b|P\b|포인트|p\s|P\s))/g;
const PERCENT_QUOTE = /^\d+(?:\.\d+)?%$/;
const COUNT_QUOTE = /^(?:\d{1,3}(?:,\d{3})+|\d+)명$/;
const JOSA = /(?:에서는|에서도|에서|으로는|으로|에게|에는|에도|이라는|라는|이며|이고|였다|이다|은|는|이|가|을|를|의|에|도|로|와|과|만|들)$/;
// 어느 기사에나 나오는 말은 짝의 근거가 못 된다.
const GENERIC = new Set(["지지율", "지지도", "응답", "응답자", "조사", "결과", "여론조사", "나타났다", "기록", "기록했다", "집계", "집계됐다", "전체",
  "대비", "각각", "이번", "지난", "최근", "가장", "다음", "이어", "뒤를", "순이었다", "순으로", "차지", "차지했다", "올랐다", "내렸다", "하락", "상승",
  "포인트", "비율", "수준", "이상", "이하", "가운데", "중에서", "반면", "특히", "또한", "한편", "그쳤다", "달했다", "보다", "에서", "있다", "했다", "밝혔다"]);
// 정당·인물 줄임말을 같은 말로(국힘 = 국민의힘).
const ALIASES = [[/^국힘$/, "국민의힘"], [/^(?:민주|민주당|더민주)$/, "더불어민주당"], [/^(?:혁신당|조국당|혁신)$/, "조국혁신당"], [/^개혁$/, "개혁신당"],
  [/^(?:李|이대통령|이재명대통령)$/, "이재명"], [/^(?:무당|무당층)$/, "무당층"], [/^(?:긍정|긍정적)$/, "긍정평가"], [/^(?:부정|부정적)$/, "부정평가"]];

export const parseValue = raw => parseFloat(String(raw).replace(/,/g, ""));
const unitOf = u => (u === "명" ? "명" : "%");

/** 최초 공표 기사 글의 % ·○명 숫자. 증감(%p·포인트)은 뺀다. */
export function initialNumbers(text) {
  const out = [];
  for (const m of String(text || "").matchAll(NUMBER)) {
    const index = m.index, end = index + m[0].length;
    out.push({ index, end, raw: m[0], value: parseValue(m[1]), unit: unitOf(m[2]) });
  }
  return out;
}

function sentenceStart(text, index) {
  const cut = Math.max(text.lastIndexOf(".", index - 1), text.lastIndexOf("\n", index - 1), text.lastIndexOf("?", index - 1), text.lastIndexOf("!", index - 1));
  // 소수점(31.5)은 문장 끝이 아니다.
  if (cut > 0 && /\d/.test(text[cut - 1]) && /\d/.test(text[cut + 1] || "")) return sentenceStart(text, cut);
  return cut + 1;
}

/** 숫자 바로 앞(같은 문장, 약 25글자)의 이름 낱말. 조사·흔한 말을 떼고 줄임말을 맞춘다. */
export function labelsBefore(text, index, width = 25) {
  const from = Math.max(sentenceStart(text, index), index - width);
  const words = new Set();
  for (let w of String(text).slice(from, index).replace(/\d+(?:\.\d+)?\s*(?:%|％|퍼센트|명|%p|포인트)/g, " ").split(/[^가-힣A-Za-z0-9李]+/)) {
    // 조사는 두 번까지 떼되, '평가·지지·국가'처럼 '가·이'로 끝나는 낱말 자체는 자르지 않는다(2026-12-16 17410: "부정평가는"→"부정평" 실수).
    for (let k = 0; k < 2 && JOSA.test(w) && w.length > 2 && !(k > 0 && /(?:평가|지지|국가|정치|대가|증가)$/.test(w)); k++) w = w.replace(JOSA, "");
    if (!w || GENERIC.has(w)) continue;
    if (!/^\d{2}대$/.test(w) && (w.length < 2 || /^\d+$/.test(w))) continue;
    for (const [re, to] of ALIASES) if (re.test(w)) { w = to; break; }
    words.add(w);
  }
  return words;
}

// '다름' 확인용 집단·응답 낱말(2026-12-16): 짝이 맞으려면 집단(나이·지역·지지층·성별·성향)이 같고 응답이 겹쳐야 한다.
const GROUPS = [
  [/18\s*~\s*29\s*세|20\s*대\s*이하|만\s*18\s*세\s*~\s*만?\s*20\s*대|(?<!\d)20\s*대/, "20대"], [/(?<!\d)30\s*대/, "30대"], [/(?<!\d)40\s*대/, "40대"], [/(?<!\d)50\s*대/, "50대"],
  [/(?<!\d)60\s*대/, "60대"], [/70\s*세\s*이상|70\s*대/, "70대"], [/2030/, "2030"],
  [/서울/, "서울"], [/경기|인천/, "경기인천"], [/대전|세종|충청|충남|충북/, "충청"], [/광주|전남|전북|호남/, "호남"], [/대구|경북|TK/, "대구경북"],
  [/부산|울산|경남|PK/, "부울경"], [/강원|제주/, "강원제주"], [/남성|남자/, "남성"], [/여성|여자/, "여성"], [/보수/, "보수"], [/진보/, "진보"], [/중도/, "중도"],
  [/무당층|지지\s*정당이?\s*없/, "무당층"], [/국민의힘|국힘/, "국민의힘"], [/더불어민주당|민주당(?!\s*지지율)|민주\s*지지층/, "민주당"], [/조국혁신당|혁신당/, "조국혁신당"], [/개혁신당/, "개혁신당"],
];
const RESPONSES = [[/매우\s*잘\s*못|강한\s*부정|매우\s*부정/, "매우부정"], [/매우\s*잘\s*하|강한\s*긍정|매우\s*긍정/, "매우긍정"], [/부정|잘\s*못/, "부정"], [/긍정|잘\s*하/, "긍정"],
  [/찬성/, "찬성"], [/반대/, "반대"], [/부적합|부적절/, "부적합"], [/(?<!부)적합|(?<!부)적절/, "적합"], [/침해/, "침해"], [/지지율|지지도/, "지지"], [/모르|유보|무응답/, "유보"]];
const keysIn = (segment, list) => new Set(list.filter(([re]) => re.test(segment)).map(([, k]) => k));
// 응답은 숫자에 가장 가까운(마지막에 나온) 하나만 본다: "긍정평가는 21.2%에 그친 반면 부정평가는 71.1%"의 71.1은 부정.
function lastKey(segment, list) {
  let best = null;
  for (const [re, key] of list) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    for (const m of segment.matchAll(g)) { const end = m.index + m[0].length; if (!best || end > best.end) best = { key, end }; }
  }
  return new Set(best ? [best.key] : []);
}
// 목록 모양 "지역별 긍정·부정평가는 ▲서울(29.3%, 67.7%) ▲경기·인천(…)"(2026-12-16 펜앤마이크): 집단은 마지막 ▲ 뒤 이름,
// 응답은 머리말 "긍정·부정"의 순서(괄호 안 첫 숫자 = 긍정, 둘째 = 부정).
const PAIR_HEAD = /(긍정|부정|찬성|반대|부적합|적합|부적절|적절)\s*[·ㆍ/]\s*(긍정|부정|찬성|반대|부적합|적합|부적절|적절)/g;
const HEAD_KEY = { 긍정: "긍정", 부정: "부정", 찬성: "찬성", 반대: "반대", 적합: "적합", 부적합: "부적합", 적절: "적합", 부적절: "부적합" };
function factKeys(text, index) {
  const sentence = String(text).slice(sentenceStart(text, index), index);
  let segment = String(text).slice(Math.max(sentenceStart(text, index), index - 45), index);
  const bullet = segment.lastIndexOf("▲");
  if (bullet >= 0) segment = segment.slice(bullet);
  const paren = segment.lastIndexOf("(");
  const heads = [...sentence.matchAll(PAIR_HEAD)].at(-1);
  if (bullet >= 0 && paren >= 0 && heads && !/\)/.test(segment.slice(paren))) {
    const pos = (segment.slice(paren).match(/\d(?:\.\d+)?\s*%/g) || []).length;
    if (pos <= 1) return { groups: keysIn(segment.slice(0, paren), GROUPS), responses: new Set([HEAD_KEY[heads[pos + 1]]]) };
  }
  return { groups: keysIn(segment, GROUPS), responses: lastKey(segment, RESPONSES) };
}
const sameSet = (a, b) => a.size === b.size && [...a].every(x => b.has(x));
// 두 숫자가 같은 사실(같은 집단·겹치는 응답)을 말하는 것으로 볼 수 있는지.
export function sameFact(articleText, articleIndex, initialText, initialIndex) {
  const a = factKeys(articleText, articleIndex), b = factKeys(initialText, initialIndex);
  if (!sameSet(a.groups, b.groups)) return false;
  if (!a.responses.size && !b.responses.size) return true;
  return [...a.responses].some(x => b.responses.has(x));
}

/** 비교 대상: 이 조사의 회색 % · ○명 숫자(연보라·비해당·다른 조사 숫자 제외). */
// 어림값("30%대", "30% 붕괴")은 하나의 값과 비교하지 않는다.
const APPROX_NEAR = /^\s*(?:대|선|안팎|가량|정도|내외|이상|이하|미만|초과|붕괴|대로|대에|대를|대의|아래|밑|를\s*(?:넘|밑돌|웃돌|하회|상회)|에\s*(?:육박|근접|못\s*미))/;
export function initialTargets(findings, articleText = "") {
  return findings.filter(f => f.id.startsWith("number-") && f.status === "추가 확인 필요" && f.article && !f.outsidePdf && f.comparisonReason !== "approximate_expression"
    && !APPROX_NEAR.test(articleText.slice(f.article.end, f.article.end + 8))
    && (!f.scope || f.scope === "own") && (PERCENT_QUOTE.test(f.article.quote || "") || COUNT_QUOTE.test(f.article.quote || "")));
}

const snippetAround = (text, n) => {
  const from = sentenceStart(text, n.index);
  const nextStop = text.slice(n.end).search(/[.\n?!](?!\d)/);
  return text.slice(from, nextStop < 0 ? Math.min(text.length, n.end + 80) : n.end + nextStop + 1).trim().slice(0, 240);
};

/** 1단계: 값이 정확히 같고 이름이 겹치는 숫자 찾기. 찾은 숫자에 initialCompare를 붙이고, 못 찾은 대상을 돌려준다. */
export function matchInitialByRule(findings, articleText, initialText) {
  const nums = initialNumbers(initialText).map(n => ({ ...n, labels: labelsBefore(initialText, n.index) }));
  const left = [];
  for (const f of initialTargets(findings, articleText)) {
    const value = parseValue(f.article.quote), unit = COUNT_QUOTE.test(f.article.quote) ? "명" : "%";
    const mine = labelsBefore(articleText, f.article.start);
    // 같은 값 후보가 여럿이면 이름이 가장 많이 겹치는 자리를 보여 준다.
    const score = n => [...mine].filter(w => n.labels.has(w)).length;
    const hit = nums.filter(n => n.unit === unit && n.value === value && score(n) > 0).sort((a, b) => score(b) - score(a))[0];
    if (hit) { f.initialCompare = { state: "same", via: "rule", value: hit.raw, quote: snippetAround(initialText, hit) }; continue; }
    // 같은 집단·같은 응답의 숫자가 최초 기사에 딱 하나면 그 숫자가 짝이다(값이 다르면 '다름'). 집단 낱말이 있을 때만
    // (집단 없는 '긍정평가 30.2%'류는 문항이 여럿이라 하나로 단정하지 않는다). 2026-12-16 시험: AI가 무당층 부정평가 71.1%를 놓침.
    const a = factKeys(articleText, f.article.start);
    const fit = a.groups.size && a.responses.size ? nums.filter(n => n.unit === unit && sameFact(articleText, f.article.start, initialText, n.index)) : [];
    if (fit.length === 1) {
      f.initialCompare = { state: fit[0].value === value ? "same" : "differ", via: "rule", value: fit[0].raw, quote: snippetAround(initialText, fit[0]) }; continue;
    }
    left.push(f);
  }
  return left;
}

/** AI에게 보낼 최초 기사 숫자 후보(값은 □로 가림). */
export function maskedCandidates(initialText, limit = 150) {
  const nums = initialNumbers(initialText).slice(0, limit);
  const mask = s => s.replace(/\d+(?:[.,]\d+)*\s*(?:%|％|퍼센트|명|%p|포인트)?/g, m => /[%％퍼명포]/.test(m) ? "□" + m.replace(/^[\d.,\s]+/, "") : m);
  return nums.map((n, index) => ({ index, unit: n.unit, before: mask(initialText.slice(Math.max(0, n.index - 70), n.index)), target: "□" + (n.unit === "명" ? "명" : "%"),
    after: mask(initialText.slice(n.end, n.end + 30)) }));
}

/** 2단계 결과 적용: picks [{id, index}] — index는 maskedCandidates 번호, -1은 없음. */
// AI 답만 믿지 않는다(2026-12-16 시험: 펜앤마이크에 없는 '매우 잘못하고 있다' 58.1%를 대구·경북 77.4%와 짝지음):
// '다름'은 두 숫자의 집단이 같고 응답이 겹칠 때만(sameFact) 인정하고, 아니면 '없음'으로 둔다.
export function applyInitialPicks(findings, picks, initialText, asked, articleText = "") {
  const nums = initialNumbers(initialText);
  const stats = { same: 0, differ: 0, absent: 0 };
  for (const f of asked) {
    if (f.initialCompare) continue;
    const pick = (picks || []).find(p => p.id === f.id);
    let n = pick && Number.isInteger(pick.index) && pick.index >= 0 ? nums[pick.index] : null;
    const unit = COUNT_QUOTE.test(f.article.quote) ? "명" : "%";
    if (!n || n.unit !== unit) { f.initialCompare = { state: "absent", via: "ai" }; stats.absent++; continue; }
    const same = n.value === parseValue(f.article.quote);
    if (!same && !sameFact(articleText, f.article.start, initialText, n.index)) { f.initialCompare = { state: "absent", via: "ai" }; stats.absent++; continue; }
    // "▲서울(29.3%, 67.7%)"처럼 한 자리에 숫자가 나란히 있으면 AI가 옆 숫자를 고르기 쉽다. 같은 문장에서 같은 사실로 볼 수 있는
    // 숫자 중 기사 값과 가장 가까운 것을 짝으로 본다(같으면 '같음').
    if (!same) {
      const from = sentenceStart(initialText, n.index), value = parseValue(f.article.quote);
      const near = nums.filter(m => m.unit === unit && sentenceStart(initialText, m.index) === from && Math.abs(m.index - n.index) <= 30
        && sameFact(articleText, f.article.start, initialText, m.index)).sort((x, y) => Math.abs(x.value - value) - Math.abs(y.value - value))[0];
      if (near && near !== n) n = near;
    }
    const same2 = n.value === parseValue(f.article.quote);
    // 정수로 줄여 쓴 값(기사 30% ↔ 최초 30.2%)은 반올림일 수 있어 '다름'으로 하지 않는다.
    if (!same2 && Number.isInteger(parseValue(f.article.quote)) && !/\.\d/.test(f.article.quote) && Math.round(n.value) === parseValue(f.article.quote)) { f.initialCompare = { state: "absent", via: "ai" }; stats.absent++; continue; }
    f.initialCompare = { state: same2 ? "same" : "differ", via: "ai", value: n.raw, quote: snippetAround(initialText, n) };
    stats[same2 ? "same" : "differ"]++;
  }
  return stats;
}

/** AI를 쓰지 않을 때 남은 숫자는 '못 찾음'으로 둔다(AI 확인을 누르면 다시 본다). */
export function markUnmatched(findings, left) {
  for (const f of left) if (!f.initialCompare) f.initialCompare = { state: "absent", via: "rule" };
}

export function initialSummary(findings) {
  const c = { same: 0, differ: 0, absent: 0 };
  for (const f of findings) if (f.initialCompare) c[f.initialCompare.state]++;
  return c;
}
