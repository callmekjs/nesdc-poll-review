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

const looseName = name => [...name].map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*");

/** 등록현황에서 이 조사를 구분할 특징을 읽는다. */
export function surveyProfile(pdfs) {
  const text = registrationText(pdfs);
  const modes = [...(parseRegistration(pdfs)?.method?.modes || [])];
  return {
    number: text.match(/등록\s*(?:글)?번호\s*[:：]?\s*(\d{4,6})/)?.[1] || null,
    modes, sample: registrationValue(text, "sample")?.value ?? null, names: ownPollNames(pdfs),
  };
}

function sampleWords(sample) {
  const thousands = Math.floor(sample / 1000), rest = sample % 1000;
  const comma = thousands ? `${thousands},?${String(rest).padStart(3, "0")}` : String(sample);
  const korean = thousands ? `|${thousands}천${rest || ""}` : "";
  return new RegExp(`(?<![\\d,])(?:${comma}${korean})\\s*명`, "g");
}

function findMarkers(text, surveys) {
  const markers = [];
  const add = (regex, owner) => { for (const m of text.matchAll(regex)) markers.push({ at: m.index, end: m.index + m[0].length, owner }); };
  const useNames = surveys.filter(survey => survey.names).length > 1;
  surveys.forEach((survey, owner) => {
    const others = surveys.filter((_, k) => k !== owner);
    if (survey.modes.length === 1 && !others.some(other => other.modes.includes(survey.modes[0]))) add(MODE_WORDS[survey.modes[0]], owner);
    if (survey.sample && !others.some(other => other.sample === survey.sample)) add(sampleWords(survey.sample), owner);
    if (useNames) for (const name of survey.names || []) {
      if (name.length >= 2 && !others.some(other => other.names?.some(o => o.includes(name) || name.includes(o)))) add(new RegExp(looseName(name), "g"), owner);
    }
  });
  return markers.sort((a, b) => a.at - b.at);
}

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
    const owners = new Set(listed.map(m => m.owner));
    if (owners.size > 1 && /(?:와|과|및)\s*/.test(text.slice(listed[0].end, listed.at(-1).at))) {
      return [{ at: listed[0].at, owners }, ...inside.filter(m => m.at >= at)];
    }
  }
  for (const m of body.matchAll(SHARED_WORDS)) {
    const end = m.index + m[0].length;
    const owners = previousOwners.size === 2 && SHARED_AFTER.test(body.slice(end)) ? previousOwners : null;
    inside.push({ at: sentence.start + m.index, owners });
  }
  return inside.sort((a, b) => a.at - b.at);
}

function buildRanges(text, sentences, markers) {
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
    const previousOwners = owners?.size > 1 ? owners : paragraphOwners.size >= 2 ? paragraphOwners : previousParagraphOwners;
    const inside = sentenceMarkers(text, sentence, markers, previousOwners);
    let from = sentence.start;
    const mentioned = new Set();
    for (const [index, marker] of inside.entries()) {
      const next = Object.hasOwn(marker, "owner") ? new Set([marker.owner]) : marker.owners;
      for (const value of next || []) mentioned.add(value);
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

const blank = value => value.replace(/[^\n]/g, " ");
const INACTIVE = text => ({ active: false, single: null, at: () => "own", ownText: text, identify: () => null });

/**
 * @returns {{active:boolean, single:"own"|"other"|null, at:(index:number)=>"own"|"other"|"unclear",
 *   ownText:string, identify:(label:string)=>"own"|"other"|null, others?:Array}}
 * ownText는 이번 조사 구간만 남기고 나머지를 공백으로 바꾼 글이다(글자 위치는 그대로).
 */
export function surveySpans(text, own, siblings = []) {
  const sentences = segments(text);
  const others = [...siblings, ...impliedOthers(text, [own, ...siblings], sentences)];
  if (!others.length) return INACTIVE(text);
  const surveys = [own, ...others];
  const identify = label => {
    const owners = new Set(findMarkers(String(label || ""), surveys).map(m => m.owner));
    if (owners.size !== 1) return null;
    return owners.has(0) ? "own" : "other";
  };
  const markers = findMarkers(text, surveys);
  const appearing = new Set(markers.map(m => m.owner));
  // 넣은 조사 중 기사에 나온 것이 하나뿐이면 기사 전체가 그 조사다.
  if (appearing.size === 1) {
    const single = appearing.has(0) ? "own" : "other";
    return { active: true, single, at: () => single, ownText: single === "own" ? text : blank(text), identify, others };
  }
  if (!appearing.size) return { active: true, single: null, at: () => "unclear", ownText: blank(text), identify, others };
  const ranges = buildRanges(text, sentences, markers);
  const at = index => {
    const owners = ranges.find(range => index >= range.start && index < range.end)?.owners;
    return owners ? owners.has(0) ? "own" : "other" : "unclear";
  };
  const ownText = ranges.map(({ start, end, owners }) => owners?.has(0) ? text.slice(start, end) : blank(text.slice(start, end))).join("");
  return { active: true, single: null, at, ownText, identify, others };
}
