// 한 기사가 조사를 여러 개 다룰 때, 기사 글을 조사별 구간으로 나눈다(2026-11-23).
//
// 실제 사례: 같은 기관(여론조사꽃)의 전화면접 1005명(17372)과 ARS 1007명(17373)을 한 기사가 함께 보도했다.
// 기관 이름으로는 구분되지 않아, 전화면접 문장을 ARS 등록자료와 비교한 거짓 빨강이 나왔다.
//
// 규칙:
// - 조사방법·표본 수·(조사마다 다른) 기관 이름을 '표지'로 삼는다. 표지부터 다음 표지 전까지가 그 조사의 구간이다.
// - 문장의 첫 표지는 문장 처음까지 거슬러 적용한다("1005명을 대상으로 한 전화면접 조사").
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
const SHARED_WORDS = /두\s*조사|양\s*조사|각\s*조사|두\s*방식/g;
const CLAUSE_END = /[,，;]\s*|(?:였|이)고\s+|(?:였으|이)며\s+/g;
// "CATI 조사와 ARS 조사 모두 표본오차는 ±3.1%"처럼 두 조사에 함께 적용되는 문장
const BOTH_CUE = /(?:와|과|및)\s*[^,.]{0,25}?모두/;
const SHARED_OWNER = -2;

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
  const useNames = surveys.every(survey => survey.names);
  surveys.forEach((survey, owner) => {
    const others = surveys.filter((_, k) => k !== owner);
    if (survey.modes.length === 1 && !others.some(other => other.modes.includes(survey.modes[0]))) add(MODE_WORDS[survey.modes[0]], owner);
    if (survey.sample && !others.some(other => other.sample === survey.sample)) add(sampleWords(survey.sample), owner);
    if (useNames) for (const name of survey.names) {
      if (name.length >= 2 && !others.some(other => other.names.some(o => o.includes(name) || name.includes(o)))) add(new RegExp(looseName(name), "g"), owner);
    }
  });
  add(SHARED_WORDS, -1);
  return markers.sort((a, b) => a.at - b.at);
}

// 조사를 1개만 넣었을 때: 기사가 이번 조사와 다른 방법의 조사를 함께 소개하는지 본다.
function impliedOthers(text, own, sentences) {
  if (own.modes.length !== 1) return [];
  const sentenceAt = index => sentences.find(s => index >= s.start && index < s.end);
  const introduced = mode => [...text.matchAll(MODE_WORDS[mode])].filter(m => INTRO_AFTER.test(text.slice(m.index + m[0].length, m.index + m[0].length + 24)));
  if (!introduced(own.modes[0]).length) return [];
  const others = [];
  for (const mode of Object.keys(MODE_WORDS)) {
    if (mode === own.modes[0]) continue;
    const found = introduced(mode).some(m => {
      const s = sentenceAt(m.index);
      if (!s) return false;
      const sentence = text.slice(s.start, s.end);
      if (PRIOR_CUE.test(sentence)) return false;
      const counts = [...sentence.matchAll(/(?<![\d,])(\d{1,3}(?:,\d{3})+|\d{3,6})\s*명/g)].map(c => Number(c[1].replace(/,/g, "")));
      return counts.some(count => count >= 100 && count !== own.sample) || TOGETHER_CUE.test(sentence);
    });
    if (found) others.push({ number: null, modes: [mode], sample: null, names: null });
  }
  return others;
}

function buildRanges(text, sentences, markers) {
  const ranges = [];
  const push = (start, end, owner) => { if (end > start) ranges.push({ start, end, owner }); };
  let owner = null, cursor = 0, paragraph = null, paragraphOwners = new Set();
  for (const sentence of sentences) {
    // 두 조사를 번갈아 말한 문단 다음의 표지 없는 문단은 어느 조사인지 이어받지 않는다.
    if (sentence.paragraph !== paragraph) {
      if (paragraphOwners.size > 1) owner = null;
      paragraph = sentence.paragraph;
      paragraphOwners = new Set();
    }
    push(cursor, sentence.start, owner);
    const inside = markers.filter(m => m.at >= sentence.start && m.at < sentence.end);
    const owners = new Set(inside.filter(m => m.owner >= 0).map(m => m.owner));
    owners.forEach(value => paragraphOwners.add(value));
    if (!inside.length) push(sentence.start, sentence.end, owner);
    else if (owners.size > 1 && BOTH_CUE.test(text.slice(sentence.start, sentence.end))) {
      // 같은 문단의 뒤 문장("자세한 사항은 … 참조")도 두 조사 공통으로 본다. 다음 문단에서는 위 규칙으로 끊긴다.
      push(sentence.start, sentence.end, SHARED_OWNER);
      owner = SHARED_OWNER;
    } else {
      let from = sentence.start, current = inside[0].owner;
      for (const marker of inside.slice(1)) {
        if (marker.owner === current) continue;
        // "60%, 58%는 ARS에서"처럼 다음 표지 앞의 같은 절 숫자는 어느 조사인지 단정하지 않는다.
        let clause = marker.at;
        for (const end of text.slice(from, marker.at).matchAll(CLAUSE_END)) clause = from + end.index + end[0].length;
        push(from, clause, current);
        push(clause, marker.at, null);
        from = marker.at;
        current = marker.owner;
      }
      push(from, sentence.end, current);
      owner = current;
    }
    cursor = sentence.end;
  }
  push(cursor, text.length, owner);
  return ranges;
}

const blank = value => value.replace(/[^\n]/g, " ");
const INACTIVE = text => ({ active: false, single: null, at: () => "own", ownText: text, identify: () => null });

/**
 * @returns {{active:boolean, single:"own"|"other"|null, at:(index:number)=>"own"|"other"|"unclear",
 *   ownText:string, identify:(label:string)=>"own"|"other"|null}}
 * ownText는 이번 조사 구간만 남기고 나머지를 공백으로 바꾼 글이다(글자 위치는 그대로).
 */
export function surveySpans(text, own, siblings = []) {
  const sentences = segments(text);
  const others = siblings.length ? siblings : impliedOthers(text, own, sentences);
  if (!others.length) return INACTIVE(text);
  const surveys = [own, ...others];
  const identify = label => {
    const owners = new Set(findMarkers(String(label || ""), surveys).map(m => m.owner));
    if (owners.size !== 1 || owners.has(-1)) return null;
    return owners.has(0) ? "own" : "other";
  };
  const markers = findMarkers(text, surveys);
  const appearing = new Set(markers.filter(m => m.owner >= 0).map(m => m.owner));
  // 넣은 조사 중 기사에 나온 것이 하나뿐이면 기사 전체가 그 조사다.
  if (appearing.size === 1) {
    const single = appearing.has(0) ? "own" : "other";
    return { active: true, single, at: () => single, ownText: single === "own" ? text : blank(text), identify };
  }
  if (!appearing.size) return { active: true, single: null, at: () => "unclear", ownText: blank(text), identify };
  const ranges = buildRanges(text, sentences, markers);
  const at = index => {
    const owner = ranges.find(range => index >= range.start && index < range.end)?.owner;
    return owner === 0 || owner === SHARED_OWNER ? "own" : owner > 0 ? "other" : "unclear";
  };
  const ownText = ranges.map(range => range.owner === 0 || range.owner === SHARED_OWNER ? text.slice(range.start, range.end) : blank(text.slice(range.start, range.end))).join("");
  return { active: true, single: null, at, ownText, identify };
}
