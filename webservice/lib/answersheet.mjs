// 정답지(2026-11-26 담당자 요청): 결과통계표(_3)를 받지 못한 조사는 결과 수치가 모두 회색이라 검토에 시간이 많이 든다.
// 담당자가 이미 확인한 같은 조사의 기사(주소) 또는 화면 사진을 '정답지'로 저장해 두고, 다음 기사의 회색 % 수치를
// 정답지와 대조한다. AI는 기사 숫자가 정답지의 어느 숫자와 '같은 항목'인지 고르기만 하고, 값 비교는 프로그램이 한다.
//
// 판정 원칙(거짓 빨강 0):
// - 값이 같으면(반올림 표기 차이만 허용) 초록.
// - 값이 다르면 빨강. 단, 정답지 값이 AI가 사진에서 읽은 값이거나, 기사 값과 같은 값이 정답지 다른 곳에 있거나,
//   정답지가 기사보다 덜 자세하면(18% ↔ 18.2%) 단정하지 않고 회색으로 두고 정답지 값을 알려 준다.
// - 가까운 두 숫자가 정답지의 같은 숫자를 가리키면 둘 다 단정하지 않는다.
import { matchesDisplayedValue } from "../../engine/rules.mjs";

export const ANSWER_LIMITS = { sheets: 3, images: 8, imageBytes: 10 * 1024 * 1024, chars: 24000, targets: 80, extraTargets: 80, urlChars: 2000 };
const NEARBY = 300;
const TARGET = /^(\d+(?:\.\d+)?)\s*(%p|%)$/;
// 정답지 글 속 비율 숫자. "%포인트"·"퍼센트포인트"는 %p, "퍼센트"는 %로 본다.
const NUMBER = /(?<![\d.,])(\d{1,3}(?:\.\d+)?)\s*(%\s*p|%\s*포인트|퍼센트\s*포인트|%|퍼센트)/g;

const decimalsOf = raw => (String(raw).split(".")[1] || "").length;
const unitOf = text => /p|포인트/.test(text) ? "%p" : "%";
const oneLine = value => String(value ?? "").replace(/\s+/g, " ").trim();

// 빨강 전 이름 확인(2026-11-26 실측): 국제신문 본문 아래 다른 뉴스 제목("관광소비 11% 늘었다")의 숫자를 AI가
// 정답지의 "의견 유보 10%"와 짝지어 거짓 빨강이 났다. 숫자마다 바로 붙은 이름(앞 숫자·문장부호 뒤부터 숫자까지,
// 숫자 뒤 쉼표 전까지)의 낱말(앞 두 글자)을 비교해, 기사와 정답지에 같은 낱말이 없으면 빨강으로 단정하지 않는다.
// "조국혁신당은 3%, 개혁신당은 2%"에서 2%의 이름은 '개혁신당'뿐이라, 뒤바뀐 숫자도 가려낼 수 있다.
const COMMON = new Set(["응답", "조사", "결과", "이번", "지난", "전주", "대비", "포인", "나타", "기록", "각각", "가장", "보였", "지지", "평가",
  "이어", "다음", "반면", "또한", "이상", "높았", "낮았", "였다", "였으", "했다", "했으", "이다", "으로", "에서", "있다", "없는", "있는", "퍼센", "순으"]);
function labelStems(text, start, end) {
  const before = text.slice(Math.max(0, start - 25), start);
  const cut = Math.max(0, ...[...before.matchAll(/\d\s*(?:%\s*p|%|명|포인트)|[.!?\n■▲△▶•]/g)].map(m => m.index + m[0].length));
  const after = text.slice(end, end + 10).split(/[,.·\n■▲\d]/)[0];
  const label = `${before.slice(cut)} ${after}`;
  return { text: label.replace(/[^가-힣A-Za-z]/g, ""),
    stems: new Set((label.match(/[가-힣A-Za-z]{2,}/g) || []).map(word => word.slice(0, 2)).filter(stem => !COMMON.has(stem))) };
}
const refStems = (sheets, n) => labelStems(String(sheets[n.sheet]?.parts?.[n.part]?.text || ""), n.start, n.end);
// 줄임말도 같은 이름으로 본다("민주당" ↔ "더불어민주당"): 한쪽 낱말의 앞 두 글자가 다른 쪽 이름 안에 있으면 겹친다.
const shares = (a, b) => [...a.stems].some(stem => b.text.includes(stem)) || [...b.stems].some(stem => a.text.includes(stem));

function namedInSentence(mine, sheets, n) {
  const text = String(sheets[n.sheet]?.parts?.[n.part]?.text || "");
  const start = Math.max(0, ...[...text.slice(0, n.start).matchAll(/다\.|\n/g)].map(m => m.index + m[0].length));
  const end = text.slice(n.end).search(/다\.|\n/);
  const sentence = text.slice(start, end < 0 ? text.length : n.end + end);
  return [...mine.stems].some(stem => sentence.includes(stem));
}

// 이름 없는 숫자 묶음(2026-12-01 TV조선 17387 거짓 빨강 3개): 정답지 "▲긍정(83.1%, 4.0%)"의 두 숫자는 앞 문단에서 정한
// 민주당·국민의힘 지지층 값인데, 바로 앞 이름(긍정)이 같다고 전체 긍정 평가 32.0%와 비교했다. 괄호 안에 이름 없이
// 숫자만 둘 이상이면 어느 집단의 값인지 그 자리에서 알 수 없으므로 빨강으로 단정하지 않는다(값이 같을 때의 초록은 그대로).
const BARE_LIST = /^\s*\d[\d.]*\s*(?:%p?|퍼센트)?(?:\s*[,，/·:]\s*\d[\d.]*\s*(?:%p?|퍼센트)?)+\s*$/;
function inBareList(text, start, end) {
  const open = text.lastIndexOf("(", start), close = text.indexOf(")", end);
  return open >= 0 && close >= 0 && close - open <= 80 && BARE_LIST.test(text.slice(open + 1, close));
}

// 저장된 정답지 여러 개를 AI에게 보낼 글 하나로 만든다. 숫자마다 [[r번호]] 표시를 앞에 붙인다.
// sheets: [{id, title, parts: [{origin: "text"|"image", label, text}]}]
export function tagAnswerSheets(sheets) {
  const numbers = [];
  let tagged = "";
  sheets.forEach((sheet, s) => {
    tagged += `${tagged ? "\n\n" : ""}=== 정답지 ${s + 1}: ${oneLine(sheet.title) || "제목 없음"} ===\n`;
    (sheet.parts || []).forEach((part, p) => {
      const text = String(part.text || "");
      tagged += `[${part.label || (part.origin === "image" ? "그림" : "기사 글")}]\n`;
      let at = 0;
      for (const match of text.matchAll(NUMBER)) {
        const rid = `r${numbers.length + 1}`;
        numbers.push({ rid, sheet: s, sheetId: sheet.id, part: p, origin: part.origin === "image" ? "image" : "text",
          start: match.index, end: match.index + match[0].length, raw: match[0].replace(/\s+/g, ""),
          value: Number(match[1]), decimals: decimalsOf(match[1]), unit: unitOf(match[2]) });
        tagged += text.slice(at, match.index) + `[[${rid}]]` + match[0];
        at = match.index + match[0].length;
      }
      tagged += text.slice(at) + "\n";
    });
  });
  return { tagged: tagged.slice(0, ANSWER_LIMITS.chars), numbers };
}

// 정답지와 대조할 숫자: 결과통계표가 없어 회색이 된 이번 조사의 % 수치(결과통계표가 있으면 아래 D3).
// 숫자가 아주 많은 기사(2026-12-01 디지털타임스 17386, 190개)는 앞 80개만 묻고 나머지는 묻지도 않았다.
// 정답지 숫자(numbers)를 주면 80개 뒤에서도 정답지에 같은 값이 있는 숫자는 더 묻는다. 이 숫자들은 초록만 될 수 있다.
// D3(2026-12-03 담당자 결정): 결과통계표가 있으면(withStatistics) _3으로 맞추지 못한 회색·연보라(PDF에 없음) % 수치가 대상이다.
// 어림값("약 40%")·등록현황 값은 빼고, 다른 조사 탭의 숫자(scope other)도 뺀다.
const SKIP_WITH_STATISTICS = new Set(["approximate_expression", "registration_value_unavailable", "poll_scope_uncertain"]);
// "_3에 없는 숫자"만: 연보라(지난 시점·다른 조사 값)이거나, 같은 값이 결과통계표 % 칸 어디에도 없는 % 숫자.
// 2026-12-03 실측(시민일보 17388): 제목 "지원론 16.5%"(전체는 32.5, 16.5는 무당층 줄)를 AI가 정답지의 "무당층에서도 지원론
// 16.5%"와 짝지어 거짓 초록이 됐다. _3에 같은 값이 있는 숫자는 _3의 판단(회색)을 정답지가 덮지 않는다. %p는 연보라만.
function targetWithStatistics(f, cells) {
  if (f.status !== "추가 확인 필요" || f.registrationField || SKIP_WITH_STATISTICS.has(f.comparisonReason)) return false;
  if (f.outsidePdf) return true;
  const [, raw, unit] = TARGET.exec(f.article.quote) || [];
  return unit === "%" && !cells.some(c => c.unit === "%" && matchesDisplayedValue(c.value, Number(raw), decimalsOf(raw)));
}
// statisticsCells: 결과통계표의 칸 값(table_values). withStatistics일 때 필요하다.
export function answerTargets(findings, numbers = [], { withStatistics = false, statisticsCells = [] } = {}) {
  const all = findings.filter(f => f.id.startsWith("number-") && f.article && TARGET.test(f.article.quote || "")
    && (withStatistics ? targetWithStatistics(f, statisticsCells) : f.comparisonReason === "statistics_unavailable")
    && TARGET.test(f.article.quote || "") && (!f.scope || f.scope === "own"));
  const extra = all.slice(ANSWER_LIMITS.targets).filter(f => {
    const [, raw, unit] = TARGET.exec(f.article.quote);
    return numbers.some(n => n.unit === unit && matchesDisplayedValue(n.value, Number(raw), decimalsOf(raw)));
  });
  return [...all.slice(0, ANSWER_LIMITS.targets), ...extra.slice(0, ANSWER_LIMITS.extraTargets)];
}

// 화면에 보여 줄 정답지 문맥(숫자 앞뒤 몇 글자).
export function answerSnippet(sheets, ref, before = 40, after = 15) {
  const text = String(sheets[ref.sheet]?.parts?.[ref.part]?.text || "");
  return oneLine(text.slice(Math.max(0, ref.start - before), ref.end + after));
}

// 같은 사실을 두 번 적은 경우(2026-12-03 담당자 결정, 뉴스토마토 "국민의힘 38.5%" … "국민의힘 지지율은 39.4%에서 38.5%로"):
// 두 숫자가 서로 다른 문장에 있고, 각자 문장 안 숫자 앞에 정답지 숫자의 이름(낱말)이 있으면 같은 항목을 두 번 쓴 것이다.
// "장동혁 7.5% 조국 7.5%"처럼 한 문장에 나란히 있으면 계속 겹침으로 본다.
const sentenceStart = (text, at) => Math.max(0, ...[...text.slice(0, at).matchAll(/[.!?](?=\s)|\n/g)].map(m => m.index + 1));
function namedTwice(text, a, b, refLabel) {
  if (!text || !refLabel.stems.size) return false;
  const [sa, sb] = [sentenceStart(text, a.article.start), sentenceStart(text, b.article.start)];
  if (sa === sb) return false;
  // 정당 줄임말("국힘"·"민주")은 원래 이름으로 바꿔 비교한다.
  const full = value => value.replace(/국힘/g, "국민의힘").replace(/민주(?!당|주의)/g, "더불어민주당").replace(/혁신당/g, "조국혁신당");
  const stems = [...refLabel.stems].flatMap(stem => [stem, full(stem).slice(0, 2)]);
  const has = (start, at) => { const prefix = full(text.slice(start, at).replace(/[^가-힣A-Za-z]/g, "")); return stems.some(stem => prefix.includes(stem)); };
  return has(sa, a.article.start) && has(sb, b.article.start);
}

// AI가 고른 짝을 확인해 판정을 바꾼다. picks: [{id, ref}] (ref는 "r12" 또는 빈 문자열)
// withStatistics: 결과통계표가 있는 검토(D3). 정답지는 초록만 줄 수 있고, 값이 다르면 회색으로 두고 정답지 값을 알려 준다.
export function applyAnswerPicks(findings, picks, sheets, numbers, articleText = "", { withStatistics = false, statisticsCells = [] } = {}) {
  const stats = { confirmed: 0, mismatched: 0, held: 0, unusable: 0, duplicate: 0 };
  const eligible = new Map(answerTargets(findings, numbers, { withStatistics, statisticsCells }).map((f, k) => [f.id, { extra: k >= ANSWER_LIMITS.targets }]));
  const byRid = new Map(numbers.map(n => [n.rid, n]));
  const resolved = [];
  for (const pick of picks || []) {
    const finding = findings.find(f => f.id === pick?.id);
    if (!finding || !eligible.has(finding.id) || resolved.some(r => r.finding === finding)) continue;
    const ref = byRid.get(String(pick.ref || "").replace(/^\[\[|\]\]$/g, ""));
    if (!ref) continue;
    const [, raw, unit] = TARGET.exec(finding.article.quote);
    const value = Number(raw), decimals = decimalsOf(raw);
    if (ref.unit !== unit) { stats.unusable++; continue; }
    const same = matchesDisplayedValue(ref.value, value, decimals);
    // 정답지가 기사보다 덜 자세하면(정답지 18%, 기사 18.2%) 같은지 다른지 알 수 없다.
    const coarser = !same && ref.decimals < decimals && matchesDisplayedValue(value, ref.value, ref.decimals);
    const { extra } = eligible.get(finding.id);
    // 80개 뒤의 숫자는 값이 같고, 기사 숫자의 이름("오세훈")이 정답지 문장에도 있을 때만 쓴다(빨강 금지).
    // 같은 값이 있는 숫자만 골라 물었으므로 "장동혁 21.4%" ↔ "오세훈 60대(21.4%)" 같은 우연한 짝을 막는다.
    if (extra && (!same || !namedInSentence(labelStems(articleText, finding.article.start, finding.article.end), sheets, ref))) { stats.held++; continue; }
    resolved.push({ finding, ref, value, decimals, unit, same, coarser, extra });
  }
  const users = resolved.filter(r => r.same);
  for (const r of resolved) {
    const { finding, ref } = r;
    const sheet = sheets[ref.sheet];
    const snippet = answerSnippet(sheets, ref);
    const where = `정답지 「${oneLine(sheet?.title) || "제목 없음"}」${ref.origin === "image" ? " 그림" : ""}`;
    finding.answer = { sheetId: ref.sheetId, rid: ref.rid, part: ref.part, start: ref.start, end: ref.end,
      quote: ref.raw, snippet, origin: ref.origin, title: oneLine(sheet?.title) };
    // 더 물은 숫자(extra) 때문에 앞 80개의 기존 초록이 회색으로 바뀌지 않게, 앞 80개는 앞 80개끼리만 겹침을 본다.
    const clash = users.some(u => u !== r && (r.extra || !u.extra) && u.ref.rid === ref.rid && Math.abs(u.finding.article.start - finding.article.start) <= NEARBY
      && !namedTwice(articleText, u.finding, finding, refStems(sheets, ref)));
    if (r.same && !clash) {
      Object.assign(finding, { status: "충족·일치", answerConfirmed: true, expected: ref.raw, difference: 0,
        comparisonReason: undefined, ruleDetail: finding.detail,
        detail: `정답지 일치: 기사 ${finding.article.quote} ↔ ${where} "${snippet}"의 ${ref.raw}. AI가 같은 항목을 고르고, 프로그램이 값이 같음을 확인했습니다.` });
      stats.confirmed++;
      continue;
    }
    if (clash) {
      finding.detail += ` 정답지의 같은 숫자(${ref.raw}, "${snippet}")를 가까운 다른 숫자도 가리키고 있어 직접 확인이 필요합니다.`;
      stats.duplicate++;
      continue;
    }
    if (r.coarser) {
      finding.detail += ` ${where}에는 같은 항목이 ${ref.raw}("${snippet}")로 적혀 있어 기사(${finding.article.quote})보다 덜 자세합니다. 직접 확인하세요.`;
      stats.held++;
      continue;
    }
    // 기사 숫자의 이름이 정답지 숫자의 이름과 겹쳐야 같은 항목이라고 믿는다.
    // 기사 값과 같은 값이 정답지 다른 곳에 있고 그 이름도 기사와 겹치면 AI가 짝을 잘못 지었을 수 있다.
    if (withStatistics) {
      finding.detail += ` ${where}에는 같은 항목이 ${ref.raw}("${snippet}")로 보여 기사(${finding.article.quote})와 다릅니다. `
        + "결과통계표에 없는 숫자이고 정답지는 다른 기사라 빨강으로 단정하지 않습니다. 직접 확인하세요.";
      finding.answerDiffers = true;
      stats.held++;
      continue;
    }
    const mine = labelStems(articleText, finding.article.start, finding.article.end);
    const unlabeled = !shares(refStems(sheets, ref), mine);
    const elsewhere = numbers.some(n => n !== ref && n.unit === r.unit && matchesDisplayedValue(n.value, r.value, r.decimals) && shares(refStems(sheets, n), mine));
    const bareList = inBareList(articleText, finding.article.start, finding.article.end)
      || inBareList(String(sheet?.parts?.[ref.part]?.text || ""), ref.start, ref.end);
    if (ref.origin === "image" || elsewhere || unlabeled || bareList) {
      finding.detail += ` ${where}에는 같은 항목이 ${ref.raw}("${snippet}")로 보여 기사(${finding.article.quote})와 다릅니다. `
        + (bareList ? "괄호 안에 이름 없이 숫자만 나열되어 있어 어느 집단의 값인지 알 수 없으므로" : ref.origin === "image" ?"정답지 값을 AI가 사진에서 읽었으므로" : unlabeled ? "기사 문장과 정답지 문장에 같은 항목 이름이 보이지 않아"
          : "기사 값과 같은 숫자가 정답지의 비슷한 항목에도 있어") + " 빨강으로 단정하지 않습니다. 직접 확인하세요.";
      finding.answerDiffers = true;
      stats.held++;
      continue;
    }
    Object.assign(finding, { status: "수치 불일치", answerConfirmed: true, expected: ref.raw,
      difference: Math.round((r.value - ref.value) * 100) / 100, comparisonReason: undefined, ruleDetail: finding.detail,
      detail: `정답지와 다름: 기사 ${finding.article.quote} ↔ ${where} "${snippet}"의 ${ref.raw}. AI가 같은 항목을 고르고, 프로그램이 값이 다름을 확인했습니다.` });
    stats.mismatched++;
  }
  return stats;
}
