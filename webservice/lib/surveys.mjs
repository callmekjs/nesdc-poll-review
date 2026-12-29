// 한 기사가 조사를 여러 개 다룰 때, 기사 글을 조사별 구간으로 나눈다(2026-11-23).
//
// 실제 사례: 같은 기관(여론조사꽃)의 전화면접 1005명(17372)과 ARS 1007명(17373)을 한 기사가 함께 보도했다.
// 기관 이름으로는 구분되지 않아, 전화면접 문장을 ARS 등록자료와 비교한 거짓 빨강이 나왔다.
//
// 규칙:
// - 조사방법·표본 수·(조사마다 다른) 기관 이름을 '표지'로 삼는다. 표지부터 다음 표지 전까지가 그 조사의 구간이다.
// - 첫 표지는 같은 절의 시작까지 적용한다("1005명을 대상으로 한 전화면접 조사").
// - 표지가 없는 문장은 앞 구간을 이어받는다. 어느 조사인지 모르면 unclear다.
// - 한 조사가 두 방법을 쓴 혼합 조사는 방법으로 나누지 않는다.
// - 조사를 1개만 넣어도, 기사가 다른 방법의 조사를 함께 소개하면 그 구간을 other로 본다.
//   기사에 방법이 하나뿐이고 등록과 다르면 진짜 오류일 수 있으므로 나누지 않는다.
import { parseRegistration, registrationText } from "./fields.mjs";
import { registrationValue, segments } from "./numbers.mjs";
import { ownPollNames } from "./pollscope.mjs";

const MODE_WORDS = {
  ARS: /ARS|자동\s*응답/gi,
  전화면접: /전화\s*면접|CATI|면접원/gi,
  인터넷: /(?:인터넷|온라인|모바일|웹)\s*(?:조사|패널|설문)/g,
  대면면접: /대면\s*면접|가구\s*방문|방문\s*면접|면대면/g,
};
// "전화면접(CATI) 조사", "ARS에서"처럼 조사를 소개하는 표현
const INTRO_AFTER = /^\)?\s*(?:\([^)]{1,12}\)\s*)?(?:방식\s*)?(?:조사|에서|으?로\s*실시|방식)/;
// "지난 20일부터"는 이번 조사의 날짜일 수 있어 지난 조사로 보지 않는다.
const PRIOR_CUE = /(?:지난|직전|이전|앞선)\s*(?:\d+\s*차|조사|주|달|번|해|대선|총선|선거)|당시|대비/;
const TOGETHER_CUE = /같은\s*기간|동시에|각각/;
const SHARED_WORDS = /(?:두|양|각)\s*조사|두\s*방식/g;
const SHARED_AFTER = /^(?:의|는|에서(?:는)?|에\s*대해)?\s*(?:모두|공통)/;
const CLAUSE_END = /,(?!\d{3}(?:\D|$))\s*|[，;]\s*|(?:였|이)고\s+|(?:였으|이)며\s+/g;
const RESULT_NUMBER = /\d\s*(?:%|퍼센트)/;
const FINISHED_CLAUSE = /(?:[였았었했났됐왔졌섰겼갔랐렸]고|이고|[였았었했났됐왔졌섰겼갔랐렸]으며|이며)[,，]?\s*$/;

// 여러 조사를 함께 설명하는 개요 문장(2026-12-21 담당자 의견: 아시아경제 "두 조사는 무선전화 ARS 방식으로 진행됐으며 …",
// 미디어워치 "두 여론조사에 대한 자세한 내용은 …", 전북중앙 "(기사에 인용된 여론조사들의 상세한 내용은 …)", 한국경제 "기사에서 인용한
// 여론조사는 … 표본오차는 모두 …"). 이런 문장은 기사 속 조사 모두(두 조사면 그 둘)의 설명이다. 결과 숫자(%)가 끼면 어느 조사 값인지
// 갈라야 하므로 쓰지 않는다: 문장 속 %는 모두 신뢰수준·표본오차·응답률 숫자여야 하고, 사람 수(○명)가 있으면 안 된다.
const COMMON_POLLS = /(?:두|세|네|양|모든|각)\s*(?:여론\s*)?조사(?!\s*(?:기관|업체|회사))|(?:여론\s*)?조사들|(?:인용|소개|언급|보도)(?:한|된|하는)\s*(?:각\s*)?(?:여론\s*)?조사(?!\s*(?:기관|업체|회사))/;
const PAIR_POLLS = /(?:두|양)\s*(?:여론\s*)?조사/;
const OVERVIEW_CUE = /신뢰\s*수준|표본\s*오차|응답률|±|플러스\s*마이너스/;
export function sharedOverview(body) {
  if (!COMMON_POLLS.test(body) || /\d\s*(?:여\s*)?명/.test(body)) return null;
  for (const m of body.matchAll(/\d+(?:\.\d+)?\s*(?:%|퍼센트)/g)) {
    const before = body.slice(Math.max(0, m.index - 20), m.index), after = body.slice(m.index + m[0].length, m.index + m[0].length + 8);
    if (!OVERVIEW_CUE.test(before) && !/^\s*(?:의\s*)?신뢰\s*수준/.test(after)) return null;
  }
  return PAIR_POLLS.test(body) ? "pair" : "all";
}

const looseName = name => [...name].map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*");

/** 등록현황에서 이 조사를 구분할 특징을 읽는다. */
export function surveyProfile(pdfs) {
  const text = registrationText(pdfs);
  // 조사방법이 둘인 등록현황(2026-12-22 한길리서치 유선 전화면접 2.2%)도 조사 구분에는 첫 칸(주 방법)만 쓴다.
  const method = parseRegistration(pdfs)?.method;
  const modes = [...(method?.primaryModes || method?.modes || [])];
  return {
    number: text.match(/등록\s*(?:글)?번호\s*[:：]?\s*(\d{4,6})/)?.[1] || null,
    modes, sample: registrationValue(text, "sample")?.value ?? null, names: ownPollNames(pdfs),
    agency: displayName(text, "조사기관명", "공동조사기관명"), requester: displayName(text, "조사의뢰자", "조사기관명", true),
    // 결과표(_3)의 % 값 목록(2026-12-22 담당자 결정 '나'). 여러 조사 기사에서 어느 조사 문장인지 못 정한 숫자를, 함께 검토한
    // 다른 조사 PDF에 그 값이 있는지로 가른다. 결과표가 없으면 null(모름).
    percents: pdfs?.statistics ? [...new Set((pdfs.statistics.table_values || []).filter(v => v.unit === "%" && v.source !== "ai_page" && Number.isFinite(v.value)).map(v => Number(v.value)))] : null,
  };
}

// 조사별 탭에 보일 기관 이름(2026-12-06 담당자 의견: 리얼미터·코리아정보리서치 두 조사가 다 ARS·1천 명대라 번호만으로는 구분이 안 됨).
// 화면 표시용이라 "(주)" 같은 법인 표기만 떼고, 못 읽으면 null로 두어 탭은 예전처럼 번호로 보인다.
function displayName(text, label, next, requester = false) {
  const flat = String(text || "").replace(/\s+/g, " ");
  const at = flat.indexOf(label);
  if (at < 0) return null;
  const end = flat.indexOf(next, at + label.length);
  let raw = flat.slice(at + label.length, end > at ? Math.min(end, at + label.length + 60) : at + label.length + 40);
  if (requester && raw.includes(":")) raw = raw.slice(raw.lastIndexOf(":") + 1);
  const name = raw.replace(/\(\s*[주사재유]\s*\)|[㈜㈔㈕]|주식회사|사단법인|재단법인|유한회사/g, " ").replace(/^[\s:：]+/, "").replace(/\s+/g, " ").trim();
  return name.length >= 2 && name.length <= 40 ? name : null;
}

function sampleWords(sample) {
  const thousands = Math.floor(sample / 1000), rest = sample % 1000;
  const comma = thousands ? `${thousands},?${String(rest).padStart(3, "0")}` : String(sample);
  const korean = thousands ? `|${thousands}천${rest || ""}` : "";
  return new RegExp(`(?<![\\d,])(?:${comma}${korean})\\s*명`, "g");
}

// 표지 하나가 여러 조사에 해당할 수도 있다(2026-12-03 굿모닝충청: 리얼미터 ARS·여론조사꽃 ARS·여론조사꽃 전화면접).
// 그런 표지는 버리지 않고 '후보 조사 묶음'(owners)으로 남겨, 앞뒤 표지와 겹치는 조사로 좁힌다
// ('여론조사꽃'{17384·17385} + 'ARS'{17383·17385} → 17385). 끝까지 하나로 좁혀지지 않으면 어느 조사인지 모름이다.
// 모든 조사에 해당하는 표지는 구분에 쓸모가 없어 넣지 않는다.
function findMarkers(text, surveys) {
  const markers = [];
  const add = (regex, owners) => {
    if (!owners.length || owners.length === surveys.length) return;
    for (const m of text.matchAll(regex)) markers.push({ at: m.index, end: m.index + m[0].length, owners: new Set(owners) });
  };
  const indexes = surveys.map((_, k) => k);
  const useNames = surveys.filter(survey => survey.names).length > 1;
  for (const mode of Object.keys(MODE_WORDS)) add(MODE_WORDS[mode], indexes.filter(k => surveys[k].modes.length === 1 && surveys[k].modes[0] === mode));
  for (const sample of new Set(surveys.map(survey => survey.sample).filter(Boolean))) add(sampleWords(sample), indexes.filter(k => surveys[k].sample === sample));
  if (useNames) {
    const names = new Set(surveys.flatMap(survey => (survey.names || []).filter(name => name.length >= 2)));
    for (const name of names) {
      add(new RegExp(looseName(name), "g"), indexes.filter(k => surveys[k].names?.some(o => o.includes(name) || name.includes(o))));
    }
  }
  return markers.sort((a, b) => a.at - b.at);
}
const shared = set => { const s = new Set(set); s.shared = true; return s; };
// 여러 조사 묶음은 '모두·공통'처럼 함께 말한 경우(shared)에만 그 조사들 모두의 것이다. 아니면 아직 어느 조사인지 모른다.
const ownerOf = owners => !owners || (owners.size > 1 && !owners.shared) ? "unclear" : owners.has(0) ? "own" : "other";
// 새 표지가 지금까지의 조사 묶음과 겹치면 겹치는 조사로 좁히고, 겹치지 않으면 새 표지로 바꾼다.
const narrow = (current, next) => {
  if (!current || next.shared) return next;
  const both = [...next].filter(k => current.has(k));
  if (!both.length) return next;
  return both.length === current.size ? current : new Set(both);
};

// 기사에 소개되었지만 PDF가 없는 조사도 구분한다.
function impliedOthers(text, surveys, sentences) {
  const modes = new Set(surveys.flatMap(survey => survey.modes));
  const samples = new Set(surveys.map(survey => survey.sample));
  const sentenceAt = index => sentences.find(s => index >= s.start && index < s.end);
  const introduced = mode => [...text.matchAll(MODE_WORDS[mode])].filter(m => INTRO_AFTER.test(text.slice(m.index + m[0].length, m.index + m[0].length + 24)));
  if (![...modes].some(mode => introduced(mode).length)) return [];
  const others = [];
  for (const mode of Object.keys(MODE_WORDS)) {
    if (modes.has(mode)) continue;
    const found = introduced(mode).some(m => {
      const s = sentenceAt(m.index);
      if (!s) return false;
      const sentence = text.slice(s.start, s.end);
      if (PRIOR_CUE.test(sentence)) return false;
      const counts = [...sentence.matchAll(/(?<![\d,])(\d{1,3}(?:,\d{3})+|\d{3,6})\s*명/g)].map(c => Number(c[1].replace(/,/g, "")));
      return counts.some(count => count >= 100 && !samples.has(count)) || TOGETHER_CUE.test(sentence);
    });
    if (found) others.push({ number: null, modes: [mode], sample: null, names: null });
  }
  return others;
}

function clauseStart(text, from, to, fallback = from) {
  const last = [...text.slice(from, to).matchAll(CLAUSE_END)].at(-1);
  return last ? from + last.index + last[0].length : fallback;
}

function sentenceMarkers(text, sentence, markers, previousOwners) {
  const inside = markers.filter(m => m.at >= sentence.start && m.at < sentence.end);
  const body = text.slice(sentence.start, sentence.end);
  // "CATI 조사와 ARS 조사 모두"는 문장에 함께 열거된 조사에만 적용한다.
  const all = body.match(/(?:모두|공통)/);
  if (all) {
    const at = sentence.start + all.index;
    const start = clauseStart(text, sentence.start, at);
    const listed = inside.filter(m => m.at >= start && m.end <= at);
    const owners = shared(listed.flatMap(m => m.owners.size === 1 ? [...m.owners] : []));
    if (owners.size > 1 && /(?:와|과|및)\s*/.test(text.slice(listed[0].end, listed.at(-1).at))) {
      return [{ at: listed[0].at, owners }, ...inside.filter(m => m.at >= at)];
    }
  }
  // "뉴스토마토·천지일보 의뢰 여론조사에서"(2026-12-21 아시아경제): 조사마다 다른 이름을 ·/와로 나란히 적고 바로 '의뢰'가 오면
  // 그 의뢰자 표기는 나열된 조사 모두의 것이다. '의뢰' 뒤부터는 예전처럼 어느 조사인지 모름이다(숫자는 '각각' 규칙이 나눈다).
  const singles = inside.filter(m => m.owners?.size === 1);
  for (let i = 0; i < singles.length - 1; i++) {
    let j = i;
    while (j + 1 < singles.length && /^\s*(?:[·ㆍ,]|와|과|및)\s*$/.test(text.slice(singles[j].end, singles[j + 1].at))) j++;
    const tail = /^\s*(?:공동\s*)?의뢰/.exec(text.slice(singles[j].end));
    const listed = singles.slice(i, j + 1);
    if (j > i && tail && new Set(listed.map(m => [...m.owners][0])).size === listed.length) {
      const owners = shared(listed.map(m => [...m.owners][0]));
      const after = singles[j].end + tail[0].length;
      return [...inside.filter(m => m.at < listed[0].at), { at: listed[0].at, owners }, { at: after, owners: null }, ...inside.filter(m => m.at >= after)].sort((a, b) => a.at - b.at);
    }
    i = j;
  }
  for (const m of body.matchAll(SHARED_WORDS)) {
    const end = m.index + m[0].length;
    const owners = previousOwners.size === 2 && SHARED_AFTER.test(body.slice(end)) ? shared(previousOwners) : null;
    inside.push({ at: sentence.start + m.index, owners });
  }
  return inside.sort((a, b) => a.at - b.at);
}

function buildRanges(text, sentences, markers, appearing = new Set(), everyone = appearing) {
  const ranges = [];
  const push = (start, end, owners) => { if (end > start) ranges.push({ start, end, owners }); };
  let owners = null, cursor = 0, paragraph = null;
  let paragraphOwners = new Set(), previousParagraphOwners = new Set();
  for (const sentence of sentences) {
    // 두 조사를 번갈아 말한 문단 다음의 표지 없는 문단은 어느 조사인지 이어받지 않는다.
    if (sentence.paragraph !== paragraph) {
      if (paragraphOwners.size > 1) owners = null;
      paragraph = sentence.paragraph;
      previousParagraphOwners = paragraphOwners;
      paragraphOwners = new Set();
    }
    push(cursor, sentence.start, owners);
    const overview = sharedOverview(text.slice(sentence.start, sentence.end));
    const pool = overview === "pair" ? [appearing, paragraphOwners, previousParagraphOwners].find(set => set.size === 2)
      : overview === "all" && everyone.size >= 2 ? everyone : null;
    if (pool) {
      // 개요 문장은 그 조사들 모두의 것이다. 다음 문장은 예전처럼 어느 조사인지 모름에서 시작한다.
      ranges.push({ start: sentence.start, end: sentence.end, owners: shared(pool), overview: true });
      owners = null;
      cursor = sentence.end;
      continue;
    }
    const previousOwners = owners?.size > 1 && owners.shared ? owners : paragraphOwners.size >= 2 ? paragraphOwners : previousParagraphOwners;
    const inside = sentenceMarkers(text, sentence, markers, previousOwners);
    let from = sentence.start;
    const mentioned = new Set();
    for (const [index, marker] of inside.entries()) {
      const next = marker.owners ? narrow(owners, marker.owners) : null;
      if (next?.size === 1 || next?.shared) for (const value of next) mentioned.add(value);
      if (next === owners || (next && owners && next.size === owners.size && [...next].every(value => owners.has(value)))) continue;
      const first = index === 0;
      const boundary = clauseStart(text, from, marker.at, first ? from : marker.at);
      if (first) {
        // 결과 숫자가 없는 앞 절("지난 20~21일,")은 이 표지의 조사 설명이다.
        const lead = text.slice(from, boundary);
        if (RESULT_NUMBER.test(lead)) {
          // "40%였고, ARS 조사에서는"만 앞 조사로 잇고, "45%, 55%로 ARS 조사에서"는 단정하지 않는다.
          const finished = FINISHED_CLAUSE.test(lead) && !RESULT_NUMBER.test(text.slice(boundary, marker.at));
          push(from, boundary, finished ? owners : null);
          from = boundary;
        }
      } else if (owners?.size > 1 && !owners.shared && [...next || []].every(k => owners.has(k)) && !RESULT_NUMBER.test(text.slice(from, marker.at))) {
        // "여론조사 꽃 ARS 자동응답조사의 경우"처럼 후보 묶음 표지 바로 뒤(수치 없이)에서 좁혀지면 앞 표지부터 그 조사다.
      } else {
        push(from, boundary, owners);
        // 다음 표지 앞의 같은 절에 수치가 있으면 어느 조사인지 단정하지 않는다.
        push(boundary, marker.at, null);
        from = marker.at;
      }
      owners = next;
    }
    push(from, sentence.end, owners);
    mentioned.forEach(value => paragraphOwners.add(value));
    cursor = sentence.end;
  }
  push(cursor, text.length, owners);
  return ranges;
}

// "무선 전화면접 조사는 1005명, 무선 ARS 조사는 1003명을 대상으로 진행됐으며 응답률은 각각 9.7%, 2.3%다"(2026-12-09 TV조선
// 여론조사꽃 17394·17395): '각각' 앞에 한 조사씩 가리키는 표지가 차례로 나오고, '각각' 뒤 숫자 수가 그 조사 수와 같으면
// 숫자를 차례대로 그 조사에 준다. 반환: Map(숫자 시작 위치 → 조사 번호). 조건이 안 맞으면 아무것도 정하지 않는다.
function respectiveOwners(text, sentences, markers) {
  const out = new Map();
  for (const s of sentences) {
    const body = text.slice(s.start, s.end);
    const each = body.indexOf("각각");
    if (each < 0) continue;
    const order = [];
    for (const m of markers) {
      if (m.at < s.start || m.at >= s.start + each || m.owners.size !== 1) continue;
      const k = [...m.owners][0];
      if (order.at(-1) !== k) order.push(k);
    }
    if (order.length < 2 || new Set(order).size !== order.length) continue;
    const list = /^각각\s*((?:\d+(?:\.\d+)?\s*(?:%|퍼센트)\s*(?:와|과|및|,|·|ㆍ)?\s*)+)/.exec(body.slice(each));
    if (!list) continue;
    const values = [...list[1].matchAll(/\d+(?:\.\d+)?/g)];
    if (values.length !== order.length) continue;
    const first = s.start + each + list[0].indexOf(list[1]);
    values.forEach((v, k) => out.set(first + v.index, order[k]));
  }
  return out;
}

// "연령별로는 18~29세(전화면접 35.5%, ARS 54.5%), 30대(52.9%, 51.0%), 70세이상(48.5%, 52.4%)에서 두 조사 모두"(2026-12-29 담당자 의견
// 17426·17427 충청일보): 한 괄호 안에서 숫자마다 조사 표지(전화면접·ARS)를 붙여 순서를 밝히면, 같은 문장의 뒤 괄호(표지 없이 숫자만,
// 숫자 수가 같음)도 같은 순서로 그 조사들의 숫자다. 반환: Map(숫자 시작 위치 → 조사 번호). 조건이 안 맞으면 정하지 않는다.
function pairedParenOwners(text, sentences, markers) {
  const out = new Map();
  for (const s of sentences) {
    const body = text.slice(s.start, s.end);
    let order = null;
    for (const p of body.matchAll(/\(([^()]{3,80})\)/g)) {
      const inner = p[1], base = s.start + p.index + 1;
      const nums = [...inner.matchAll(/\d+(?:\.\d+)?\s*%/g)];
      if (nums.length < 2) { order = null; continue; }
      const inside = markers.filter(m => m.at >= base && m.end <= base + inner.length);
      if (inside.length) {
        const owners = nums.map((n, i) => {
          const from = i ? base + nums[i - 1].index + nums[i - 1][0].length : base, to = base + n.index;
          const near = inside.filter(m => m.at >= from && m.end <= to);
          return near.length === 1 && near[0].owners.size === 1 ? [...near[0].owners][0] : null;
        });
        order = owners.every(k => k !== null) && new Set(owners).size === owners.length ? owners : null;
        if (order) nums.forEach((n, i) => out.set(base + n.index, order[i]));
        continue;
      }
      // 표지 없는 괄호: 숫자·쉼표·가운뎃점만 있고 숫자 수가 앞 괄호와 같을 때만
      if (order && nums.length === order.length && /^[\s\d.%,·ㆍ/]+$/.test(inner)) nums.forEach((n, i) => out.set(base + n.index, order[i]));
      else order = null;
    }
  }
  return out;
}

const blank = value => value.replace(/[^\n]/g, " ");
const INACTIVE = text => ({ active: false, single: null, at: () => "own", ownText: text, identify: () => null });

/**
 * @returns {{active:boolean, single:"own"|"other"|null, at:(index:number)=>"own"|"other"|"unclear",
 *   ownText:string, identify:(label:string)=>"own"|"other"|null, others?:Array}}
 * ownText는 이번 조사 구간만 남기고 나머지를 공백으로 바꾼 글이다(글자 위치는 그대로).
 */
export function surveySpans(text, own, siblings = []) {
  const spans = surveySpansCore(text, own, siblings);
  if (!spans.active || !siblings.length) return spans;
  // 함께 검토한 다른 조사가 모두 결과표를 가졌을 때만 값 목록을 쓴다(하나라도 없으면 "다른 조사에 없음"을 알 수 없다).
  if (!siblings.every(p => Array.isArray(p.percents)) || !Array.isArray(own?.percents)) return spans;
  const siblingPercents = new Map();
  for (const p of siblings) for (const v of p.percents) siblingPercents.set(v, [...(siblingPercents.get(v) || []), p.number || "?"]);
  return { ...spans, siblingPercents, ownPercents: new Set(own.percents) };
}
function surveySpansCore(text, own, siblings) {
  const sentences = segments(text);
  const others = [...siblings, ...impliedOthers(text, [own, ...siblings], sentences)];
  if (!others.length) return INACTIVE(text);
  const surveys = [own, ...others];
  const identify = label => {
    const found = findMarkers(String(label || ""), surveys);
    if (!found.length) return null;
    const owners = found.reduce((acc, m) => new Set([...acc].filter(k => m.owners.has(k))), found[0].owners);
    if (owners.size !== 1) return null;
    return owners.has(0) ? "own" : "other";
  };
  const markers = findMarkers(text, surveys);
  // 기사에 나온 조사: 하나로 정해지는 표지가 가리키는 조사들.
  const appearing = new Set(markers.filter(m => m.owners.size === 1).flatMap(m => [...m.owners]));
  if (!appearing.size && markers.length) markers.forEach(m => m.owners.forEach(k => appearing.add(k)));
  // 넣은 조사 중 기사에 나온 것이 하나뿐이면 기사 전체가 그 조사다.
  if (appearing.size === 1) {
    const single = appearing.has(0) ? "own" : "other";
    return { active: true, single, at: () => single, mayBeOwn: () => single === "own", ownText: single === "own" ? text : blank(text), identify, others };
  }
  if (!appearing.size) return { active: true, single: null, at: () => "unclear", mayBeOwn: () => true, ownText: blank(text), identify, others };
  // '인용된 여론조사들'·'각 여론조사'는 함께 넣은 조사 모두에 해당한다(기사에 이름이 그림에만 나온 조사 포함).
  const ranges = buildRanges(text, sentences, markers, appearing, new Set(surveys.map((_, k) => k)));
  const respective = new Map([...pairedParenOwners(text, sentences, markers), ...respectiveOwners(text, sentences, markers)]);
  const at = index => respective.has(index) ? (respective.get(index) === 0 ? "own" : "other")
    : ownerOf(ranges.find(range => index >= range.start && index < range.end)?.owners);
  // 아직 하나로 좁혀지지 않았지만 이번 조사가 후보에 든 곳(예: 같은 기관의 두 조사를 함께 말한 '여론조사 꽃의 … 결과').
  // 어느 조사인지 전혀 모르는 곳(owners 없음)도 이번 조사일 수 있다.
  const mayBeOwn = index => { if (respective.has(index)) return respective.get(index) === 0;
    const owners = ranges.find(range => index >= range.start && index < range.end)?.owners; return !owners || owners.has(0); };
  const ownText = ranges.map(({ start, end, owners }) => ownerOf(owners) === "own" ? text.slice(start, end) : blank(text.slice(start, end))).join("");
  // AI 숫자 칸 고르기용 글(2026-12-18 로그: 디지털타임스 17410+17409 함께 검토 때 초록 37→25). '두 조사 공히'처럼 두 조사를
  // 함께 말한 문단은 ownText에서 지워지는데, 그 문단의 이번 조사 숫자(37.2% 등)를 AI에 물으면 앞뒤 글이 빈칸이라 엉뚱한 표를 고른다.
  // 그래서 다른 조사로 정해진 구간만 지우고 섞인 구간은 남긴다. 묻는 숫자는 여전히 이번 조사 숫자뿐이고, 값은 프로그램이 이번 PDF에서 다시 확인한다.
  const askText = ranges.map(({ start, end, owners }) => ownerOf(owners) === "other" ? blank(text.slice(start, end)) : text.slice(start, end)).join("");
  // 여러 조사 공통 개요 문장 안인가(숫자 대조에서 '바로 앞 다른 조사' 판단을 건너뛰고, 값이 다르면 빨강 대신 회색).
  const sharedAt = index => Boolean(ranges.find(range => index >= range.start && index < range.end)?.overview);
  return { active: true, single: null, at, mayBeOwn, ownText, askText, identify, others, sharedAt, respectiveAt: index => respective.has(index) };
}
