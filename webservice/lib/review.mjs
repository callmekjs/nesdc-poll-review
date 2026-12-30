import { checkGroupCounts, checkAskedCounts } from "./groupcounts.mjs";
import { checkAreaPairs } from "./areapairs.mjs";
import { checkTrendFigures } from "./trendpages.mjs";
import { DEFAULT_CHECKLISTS, checkArticleChecklist } from "../../engine/rules.mjs";
import { compareNumbers, compareSurveyDate, registrationText, registrationValue, segments } from "./numbers.mjs";
import { ownPollNames, pollScope } from "./pollscope.mjs";
import { parseRegistration, checkRegion, checkTarget, checkMethod, checkSampling, checkQuestions } from "./fields.mjs";
import { surveyProfile, surveySpans } from "./surveys.mjs";

// "11월 13일~14일"뿐 아니라 "11월 16~17일"(첫 날짜 뒤 '일' 생략)도 잡는다(2026-11-21).
// "29일과 30일"·"29·30일"·"29, 30일"처럼 날을 나열한 조사일도 한 묶음으로 읽는다(2026-12-03 17387 여론조사공정).
const DATE = /(?:20\d{2}\s*년\s*)?\d{1,2}\s*월\s*(?:\d{1,2}\s*(?:일?\s*[~～∼〜\-–]|일\s*(?:부터|에서))\s*(?:20\d{2}\s*년\s*)?(?:\d{1,2}\s*월\s*)?\d{1,2}\s*일(?:\s*까지)?|\d{1,2}(?:\s*일?\s*(?:과|와|및|,|·|ㆍ)\s*\d{1,2})+\s*일|\d{1,2}\s*일)/g;
// 월 없이 일만 쓴 조사일자("지난 16~17일", "이달 13일") — 2026-11-21, 17368 기사에서 누락 의심 오판정
// "지난달 30일부터 지난 1일까지"(2026-12-03 뉴스토마토)처럼 끝 날짜 앞에도 '지난'이 붙는다.
// "지난 10월 3주차"의 '지난 10'은 날이 아니다(2026-12-04 신아일보) — 숫자 뒤에 월·주·년·차 등이 오면 빼고 본다.
const DAY_ONLY = /(?:지난\s*달|지난|이달|오는|이번\s*달)\s*\d{1,2}(?!\d|\s*(?:월|주|년|차|개|명|%|시))\s*(?:(?:일?\s*[~～∼〜\-–]|일\s*(?:부터|에서))\s*(?:(?:지난|이달|오는|이번\s*달)\s*)?\d{1,2}\s*일(?:\s*까지)?|(?:\s*일?\s*(?:과|와|및|,|·|ㆍ)\s*\d{1,2})+\s*일|일)?/g;
// "한국갤럽이 1~3일 전국 성인 1000명에게"(2026-12-04 조선·뷰스앤뉴스·신아일보)처럼 '지난' 없이 기간만 쓴 조사일.
// 하루짜리("3일")는 발표일·기사일과 헷갈리므로 두 날을 잇는 기간만 잡는다.
// "…집계됐다. 21~23일 진행한 이 조사"(2026-12-30 위키트리 17424): 앞 문장 끝의 마침표 뒤는 막지 않는다(소수점 '3.21~'만 막음).
const RANGE_ONLY = /(?<!월\s*)(?<!\d\s+)(?<!\d\.\s?)(?<![\d.])\d{1,2}\s*(?:일?\s*[~～∼〜\-–]|일\s*부터)\s*\d{1,2}\s*일(?:\s*까지)?/g;
// 날짜 비교 전에 '지난달'·'지난'·'이달' 같은 말을 뺀다("30일부터 1일까지"로 읽게).
// "지난달 30일부터 이달 4일까지"처럼 달을 넘는 기간은 '지난달·이달'을 남겨 실제 날짜로 펼친다(2026-12-13 QA, numbers.mjs datesFrom).
const CROSS_MONTH = /(?:지난\s*달|전월)\s*\d{1,2}\s*일\s*(?:부터|[~～∼〜\-–])\s*(?:이달|이번\s*달|금월)\s*\d{1,2}\s*일/;
// "지난 23일부터 이틀 동안"·"7일부터 사흘간"·"11월28일부터 3일간"처럼 끝날 대신 며칠 동안인지만 쓴 조사일(2026-12-29 담당자 의견 17425 MBC):
// 첫날에서 그 날수만큼 펼친 "23일부터 24일까지"로 바꿔 등록현황 조사일시와 비교한다. 달이 바뀌는데 달을 모르면 바꾸지 않는다(회색).
const SPAN_DAYS = { 이틀: 2, 양일: 2, 사흘: 3, 나흘: 4, 닷새: 5, 엿새: 6, 이레: 7 };
const SPAN_AFTER = /^\s*부터\s*(이틀|양일|사흘|나흘|닷새|엿새|이레|[2-7]\s*일)\s*(?:간|동안)/;
const spanOf = word => SPAN_DAYS[word] || Number(word.replace(/\D/g, ""));
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function expandSpan(text) {
  return text.replace(/(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일\s*부터\s*(이틀|양일|사흘|나흘|닷새|엿새|이레|[2-7]\s*일)\s*(?:간|동안)/, (all, month, day, word) => {
    let end = Number(day) + spanOf(word) - 1, endMonth = "";
    if (end > 28) {
      if (!month) return all;
      const length = MONTH_DAYS[Number(month) - 1];
      if (end > length) { end -= length; endMonth = `${(Number(month) % 12) + 1}월 `; }
    }
    return `${month ? `${month}월 ` : ""}${day}일부터 ${endMonth}${end}일까지`;
  });
}
// 날짜 찾기에서 바로 뒤에 "부터 이틀 동안"이 붙으면 그 말까지 한 묶음으로 잡는다.
const withSpan = (text, match) => {
  if (!/일\s*$/.test(match[0])) return match[0];
  const tail = text.slice(match.index + match[0].length, match.index + match[0].length + 16).match(SPAN_AFTER);
  return tail ? match[0] + tail[0] : match[0];
};
const dateQuote = quote => {
  const text = expandSpan(quote.replace(/일\s*에서/, "일부터"));
  return CROSS_MONTH.test(text) ? text : text.replace(/(?:지난\s*달|지난|이달|이번\s*달|오는)\s*(?=\d)/g, "");
};
const SAMPLE = /(?<!\d)(?:\d{1,3}(?:,\d{3})+|\d{3,6})\s*명(?!\w)/g;
const MARGIN = /(?:95\s*%\s*신뢰수준.{0,20})?±\s*\d+(?:\.\d+)?\s*%p/g;

function articleAnchor(text, quote) {
  if (!quote) return null;
  const start = text.indexOf(quote);
  return start < 0 ? null : { start, end: start + quote.length, quote };
}

function looseMatch(text, quote) {
  const normalize = value => value.replace(/\s+/g, "").replace(/[～–]/g, "~");
  const needle = normalize(quote);
  if (!needle) return null;
  let compact = "", positions = [];
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue;
    compact += /[～–]/.test(text[i]) ? "~" : text[i];
    positions.push(i);
  }
  const at = compact.indexOf(needle);
  return at < 0 ? null : text.slice(positions[at], positions[at + needle.length - 1] + 1);
}

function wordRect(page, quote) {
  const pieces = quote.split(/\s+/).filter(Boolean);
  for (let start = 0; start < page.words.length; start++) {
    if (!page.words[start].text.startsWith(pieces[0])) continue;
    const matched = [page.words[start]];
    for (let next = 1; next < pieces.length && start + next < page.words.length; next++) {
      if (!page.words[start + next].text.startsWith(pieces[next])) break;
      matched.push(page.words[start + next]);
    }
    if (matched.length === pieces.length && Math.max(...matched.map(w => w.rect[3])) - Math.min(...matched.map(w => w.rect[1])) < 25) {
      return [Math.min(...matched.map(w => w.rect[0])), Math.min(...matched.map(w => w.rect[1])),
        Math.max(...matched.map(w => w.rect[2])), Math.max(...matched.map(w => w.rect[3]))];
    }
    if (matched.length === pieces.length) return matched[0].rect;
  }
  return page.words.find(w => w.text.includes(quote))?.rect || null;
}

function questionEvidence(articleText, questionnaire) {
  const compactArticle = articleText.replace(/\s+/g, "");
  for (const page of questionnaire?.pages || []) {
    for (const heading of page.text.matchAll(/\[\s*([^\]\n]+?)\s*\]/g)) {
      const topic = heading[1].trim();
      if (!compactArticle.includes(topic.replace(/\s+/g, ""))) continue;
      const rest = page.text.slice(heading.index + heading[0].length);
      const question = rest.match(/Q\d{2}\.\s*[\s\S]{0,300}?\?/);
      if (!question) continue;
      return { topic, pdf: { role: "questionnaire", page: page.number, quote: question[0].trim(),
        rect: wordRect(page, question[0].trim()), method: page.method } };
    }
  }
  return null;
}

const PDF_FIELD_LABELS = {
  requester: ["조사의뢰자", "의뢰기관"], agency: ["선거여론조사기관", "실사기관"],
  region: ["조사지역"], date: ["조사일시", "조사기간"], target: ["조사대상"],
  method: ["조사방법"], sample_size: ["표본의 크기", "표본수"],
  sampling_method: ["피조사자 선정방법", "표본 추출"], response_rate: ["응답률"],
  margin_of_error: ["표본오차"], wireless_rate: ["무선 응답비율"],
};

function findPdfField(pdfs, id) {
  for (const label of PDF_FIELD_LABELS[id] || []) {
    const found = findPdfQuote(pdfs, label, "registration");
    if (found) return found;
  }
  return null;
}

function findPdfQuote(pdfs, quote, preferredRole) {
  if (!quote) return null;
  for (const role of [preferredRole, "registration", "questionnaire", "statistics"].filter(Boolean)) {
    const pdf = pdfs[role];
    if (!pdf) continue;
    for (const page of pdf.pages) {
      if (page.method === "extraction_failed") continue;
      const actualQuote = page.text.includes(quote) ? quote : looseMatch(page.text, quote);
      if (!actualQuote) continue;
      // 같은 구절이 이 쪽에 여러 번 나오면(예: 표마다 반복되는 각주), 첫 번째 위치를
      // 쓰되 "여러 번 나온다"는 사실은 남겨서 화면에서 확인하도록 한다(2026-11-20 추가).
      const occurrences = page.text.split(actualQuote).length - 1;
      return { role, page: page.number, quote: actualQuote, rect: wordRect(page, actualQuote), method: page.method,
        ambiguous: occurrences > 1 };
    }
  }
  return null;
}

// 조사의뢰자·조사기관 이름 대조 (2026-11-21): 기사엔 "코리아정보리서치", 등록현황엔
// "(주)코리아정보리서치"처럼 법인 표기만 다른 경우가 대부분이라, (주)·㈜·주식회사 등을 빼고
// 이름 자체를 비교한다. 이전에는 "의뢰"·"여론조사기관" 같은 단어만 찾아 실제 이름은 대조하지 않았다.
const CORPORATE_MARK = /\(\s*[주사재유]\s*\)|[㈜㈔㈕]|주식회사|사단법인|재단법인|유한회사|(?:^|\s)주\)/g;
function coreName(name) {
  return String(name).replace(CORPORATE_MARK, " ").replace(/[\s()·,.'"‘’“”]/g, "");
}
function registeredName(pdfs, id) {
  const text = (pdfs.registration?.pages || []).map(p => p.text).join(" ").replace(/\s+/g, " ");
  const [label, next] = id === "agency" ? ["조사기관명", "공동조사기관명"] : ["조사의뢰자", "조사기관명"];
  const at = text.indexOf(label);
  if (at < 0) return null;
  const end = text.indexOf(next, at + label.length);
  let raw = text.slice(at + label.length, end > at ? end : at + label.length + 60).trim();
  if (id === "requester" && raw.includes(":")) raw = raw.slice(raw.lastIndexOf(":") + 1).trim();
  let core = coreName(raw);
  // "한국갤럽 자체 조사"(2026-12-04 담당자 의견 "갤럽은 자체 조사야, 의뢰가 없을 거야"): 의뢰자가 곧 조사기관이다.
  // 기사에 그 기관 이름이 조사기관으로 소개되면 ① 조사의뢰자도 충족으로 본다(사용자 결정).
  let self = id === "requester" && /자체\s*조사$/.test(core);
  if (self) core = core.replace(/자체\s*조사$/, "");
  // 의뢰자 칸에 조사기관과 같은 이름만 적힌 자체 조사("(주)여론조사꽃"·"리서치뷰", 2026-12-13 QA)도 같다.
  if (id === "requester" && !self && core.length >= 2 && registeredName(pdfs, "agency")?.core === core) self = true;
  return core.length >= 2 ? { raw, core, self } : null;
}
// 등록 이름의 줄임 표기: "한국갤럽조사연구소" → 기사 "한국갤럽"(2026-12-04, 갤럽 기사 10건 모두). 끝의 '(여론)조사연구소·연구소'만
// 떼고, 남은 이름이 3글자 이상일 때만 쓴다("한국" 같은 흔한 말로 줄지 않도록).
function nameForms(core) {
  const stem = core.match(/^(.{3,}?)(?:여론조사연구소|조사연구소|연구소)$/)?.[1]
    // "코리아리서치인터내셔널" → 기사 "코리아리서치"(2026-12-14 담당자 의견, NBS 17399).
    // 등록현황 오타 "코리아리서치인터내서널"(2026-12-24 NBS 17424 담당자 의견)도 같은 끝말이다.
    || core.match(/^(.{4,}?)인터[내네][셔서]널$/)?.[1];
  return stem ? [core, stem] : [core];
}
// "여론조사꽃이 지난 20일부터 … 실시한"처럼 이름이 같은 문장의 주어로 조사를 실시한 경우도 소개로 본다.
// "여론조사 꽃의 ARS 자동응답조사는 전국 … 1008명을 대상으로 … 실시했다"처럼 '○○의 (방법) 조사는 … 실시'도 조사 소개다(2026-12-03 굿모닝충청).
const NAME_ASKED = /^(?:이|가|은|는)[^.!?]{0,40}?명에게[^.!?]{0,110}?물(?:은|었|어)/;
const NAME_CONDUCTED = /^(?:이|가|은|는|의[^.!?]{0,20}?조사(?:는|은|가))[^.!?]{0,60}?(?:실시|진행)(?:한|했|하였|됐|되었)/;
// "한국갤럽이 4일 공개한 … 조사에서", "4일 한국갤럽에 따르면", "<한국갤럽>의 … 조사결과", "한국갤럽 여론조사(1~3일 …)"처럼
// 이름 바로 뒤 조사(이·가·은·는·의)가 붙고 같은 문장(40자 안)에 조사·발표·공개·따르면·대상으로·결과가 오면 조사기관으로 소개한 것이다(2026-12-04).
const NAME_SOURCE = /^[>」』’'"]?(?:이|가|은|는|의|에따르면|측은)[^.!?[\]]{0,40}?(?:조사|발표|공개|따르면|대상으로|결과)/;
// "아시아경제가 여론조사 전문기관 리얼미터에 의뢰해"(2026-12-09 데일리안 17393): 의뢰자 이름과 '의뢰' 사이에 조사기관 소개가 길게
// 끼어도(14글자 넘게) '○○가 … ○○에 의뢰'면 의뢰자로 소개된 문장이다. 문장(마침표)을 넘지 않는다.
const REQUESTER_ASKED = /^(?:이|가|은|는|측이|측은)[^.]{0,30}?(?:에|에게|측에)의뢰/;
function findNameInArticle(text, core, cue, conducted = null, source = null) {
  const forms = nameForms(core);
  const found = forms.map(form => findNameForm(text, form, cue, conducted, source)).filter(Boolean);
  return found.find(f => f.introduced) || found[0] || null;
}
// 기관 목록 뒤 "4개 여론조사 기관이"·"4개 조사회사가"·"4개사"(NBS 공동 조사).
const FIRM_COUNT = /^(?:등)?\d+개(?:여론)?조사(?:전문)?(?:기관|회사|업체)|^(?:등)?\d+개(?:사|회사|업체|기관)/;
function findNameForm(text, core, cue, conducted, source) {
  let compact = "";
  const map = [];
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) { compact += text[i]; map.push(i); }
  const hits = [];
  for (let at = compact.indexOf(core); at >= 0; at = compact.indexOf(core, at + 1)) hits.push(at);
  if (!hits.length) return null;
  // 바이라인("[천지일보=기자]") 같은 다른 쓰임보다, "의뢰"·"조사" 같은 단서 가까이 나온 것을 고른다.
  // 이름 자체("○○리서치")는 빼고 앞뒤 글자만 본다. 사진 설명("(○○리서치 제공)")처럼 단서 없이
  // 나온 이름은 introduced=false로 돌려 확정하지 않는다.
  // "엠브레인퍼블릭·케이스탯리서치·코리아리서치·한국리서치가 … 실시한"(2026-12-14 NBS 17399): 이름이 '·'·','로 이어진 기관 목록 안에
  // 있으면 목록 끝에서 뒤 단서를 본다.
  // "엠브레인퍼블릭과 케이스탯리서치, 코리아리서치, 한국리서치가 … 실시한"(2026-12-15 오마이뉴스 17399)처럼 '과·와'로 이은 목록도 같다.
  const listEnd = at => at + core.length + (/^(?:(?:[·,、/]|과|와)\s*[가-힣A-Za-z]{2,15}(?:리서치|퍼블릭|갤럽|미터|연구소|코리아|인터내셔널|씨앤아이|여론조사|폴|스탯)(?=[^가-힣A-Za-z]|[가이은는의와과등]|$))*/.exec(compact.slice(at + core.length))?.[0].length || 0);
  // "엠브레인퍼블릭·…·한국리서치. 통신 3사 휴대전화 가상번호 전화면접조사. 응답률 19.4%."(2026-12-14 더리포트): 기관 목록 바로 다음 문장이
  // 조사방법·응답률이면 조사 개요 줄의 기관 소개다.
  const summaryLine = at => /^[.,]?(?:[^.]{0,30}(?:전화면접|자동응답|ARS|가상번호|무선전화|유선전화|응답률|표본오차|웹조사|면접조사))/.test(compact.slice(listEnd(at), listEnd(at) + 45));
  const cued = hits.find(at => cue.test(compact.slice(Math.max(0, at - 14), at) + " " + compact.slice(at + core.length, at + core.length + 14))
    || (conducted && summaryLine(at))
    || conducted?.test(compact.slice(at + core.length, at + core.length + 70))
    || (conducted && listEnd(at) > at + core.length && (conducted.test(compact.slice(listEnd(at), listEnd(at) + 70)) || source?.test(compact.slice(listEnd(at), listEnd(at) + 50))
      || /^(?:은|는|이|가)[^.]{0,30}(?:공개|발표)/.test(compact.slice(listEnd(at), listEnd(at) + 40))
      // "NBS는 엠브레인퍼블릭·…·한국리서치 4개 여론조사 기관이 … 자체 정례 시행한다"(2026-12-14 프레시안)
      // "… 4개 조사회사가 지난 21~23일 … 실시한"(2026-12-24 불교21 17424)처럼 '조사회사·조사업체'도 같다.
      || FIRM_COUNT.test(compact.slice(listEnd(at), listEnd(at) + 20))))
    // 목록의 마지막 이름("…·코리아리서치·한국리서치 4개 조사회사가", 2026-12-24 불교21 17424)은 뒤로 이어지는 이름이 없으므로 앞이 목록 이음표일 때 본다.
    || (conducted && /[·,、/]$/.test(compact.slice(Math.max(0, at - 1), at)) && FIRM_COUNT.test(compact.slice(at + core.length, at + core.length + 20)))
    // "한국갤럽은 지난 8~10일 전국 만 18살 이상 1003명에게 ‘…’를 물은 결과"(2026-12-13 한겨레·뉴스케이프 17400)도 조사기관 소개다.
    || (conducted && NAME_ASKED.test(compact.slice(at + core.length, at + core.length + 160)))
    || source?.test(compact.slice(at + core.length, at + core.length + 50)));
  const at = cued ?? hits[0];
  const start = map[at], end = map[at + core.length - 1] + 1;
  return { start, end, quote: text.slice(start, end), introduced: cued !== undefined };
}

// 여러 조사를 함께 다룬 기사면 이번 조사 문장(own)의 날짜·표본 수를 먼저 고른다(lib/pollscope.mjs).
function ownFirst(matches, scope) {
  const list = [...matches];
  return scope?.multi ? [...list.filter(m => scope.at(m.index) === "own"), ...list.filter(m => scope.at(m.index) !== "own")] : list;
}

// "직전 조사(10월 31일~11월 1일) 대비", "지난 22차(10월 16~17일·1055명) 당시"처럼 지난 조사의 날짜는
// 이번 조사일이 아니다(2026-11-22 올리서치 — 이 날짜를 조사일로 읽어 거짓 빨강).
function priorDate(text, match) {
  const before = text.slice(Math.max(0, match.index - 16), match.index), after = text.slice(match.index + match[0].length, match.index + match[0].length + 30);
  return /(?:지난|직전|이전|앞선)\s*(?:\d+\s*차|조사|주|달)[^()]{0,6}\(\s*$/.test(before) || /^[^()]{0,16}\)\s*(?:대비|보다|에\s*비해|와\s*비교|과\s*비교|당시)/.test(after)
    // "이 조사의 종전 최저치인 9월 11~12일 조사 37.3%"(2026-12-03 위키트리): 지난 조사의 날짜.
    || /(?:종전|이전|역대|직전|당시)[^.]{0,10}$|(?:최저치|최고치|최저|최고)(?:인|였던|이던|를\s*기록한)?\s*$/.test(before);
}
// 지난 조사 날짜(연보라 'PDF에 없음'으로 따로 표시, 2026-12-03 담당자 의견 "9월 11~12일 이건 보라색이 나와야 해").
function priorSurveyDates(text) {
  return [...text.matchAll(DATE)].filter(match => /\d\s*일/.test(match[0]) && priorDate(text, match)).map((match, k) => ({
    id: `date-prior-${k}`, item: "지난 조사 날짜", status: "비해당", outsidePdf: true, changeKind: "prior",
    article: { start: match.index, end: match.index + match[0].length, quote: match[0] }, pdf: null,
    detail: "지난 조사의 날짜입니다. 이번 조사 PDF에는 원래 없는 정보라 조사일자 판정에 쓰지 않았습니다." }));
}

function matchingArticleQuote(text, item, engineFinding, scope, pdfs) {
  const id = item.id;
  if (id === "date") {
    const prior = match => priorDate(text, match);
    // "방송일 : 2026년 11월 17일"처럼 조사일이 아닌 날짜 항목
    // "11월 16일 발표 조사부터 47.0%→…"(2026-12-09 톱스타)처럼 날짜 바로 뒤가 '발표·공표'면 발표일이다.
    const labeled = match => /(?:방송|발표|공표|보도|게재|입력|수정|등록|송고|기사)\s*(?:일|일시|날짜)?\s*[:：]?\s*$/.test(text.slice(Math.max(0, match.index - 10), match.index))
      || /^\s*(?:에\s*)?(?:발표|공표)(?:한|된|된\s*조사|\s*조사|했|됐)/.test(text.slice(match.index + match[0].length, match.index + match[0].length + 12));
    const found = [];
    for (const match of ownFirst(text.matchAll(DATE), scope)) {
      const context = text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 40);
      // "정당 지지도는 12월 3일부터 4일까지 전국 만 18세 이상 1007명을 대상으로"(2026-12-09 톱스타 17393): '조사' 낱말이 멀어도
      // 바로 뒤에 조사 대상(전국·성인·유권자·N명)이 오면 조사일이다.
      const after = text.slice(match.index + match[0].length, match.index + match[0].length + 30);
      // "1001명을 대상으로 12월 7일부터 9일까지 사흘간 전화면접 방식으로 이뤄졌다"(2026-12-14 데일리중앙 17399): 대상·방법·기간 낱말도 조사일 단서다.
      if ((/조사|실시|진행|여론|대상으로|전화면접|자동응답|ARS/.test(context) || /^\s*(?:까지\s*)?(?:이틀|사흘|나흘|양일)\s*간/.test(after) || /^\s*(?:동안\s*)?(?:전국|성인|유권자|만\s*18)/.test(after)) && !prior(match) && !labeled(match)) found.push(withSpan(text, match));
    }
    for (const match of ownFirst(text.matchAll(DAY_ONLY), scope)) {
      const context = text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 60);
      if (/조사|실시|진행|여론|대상/.test(context) && !prior(match) && !labeled(match)) found.push(withSpan(text, { index: match.index, 0: match[0].trimEnd() }).trim());
    }
    for (const match of ownFirst(text.matchAll(RANGE_ONLY), scope)) {
      const context = text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 60);
      // "1~3일 전국 성인 1000명에게 … 물은 결과"처럼 바로 뒤에 조사 대상(전국·성인·유권자·N명)이 와도 조사일이다.
      const after = text.slice(match.index + match[0].length, match.index + match[0].length + 30);
      if ((/조사|실시|진행|여론|대상/.test(context) || /전국|성인|유권자|\d\s*명/.test(after)) && !prior(match) && !labeled(match)) found.push(match[0].trim());
    }
    // 기사에 날짜가 여럿이면(지난 조사·다른 조사 날짜 등) 등록현황 조사일시와 맞는 것을 먼저 쓴다(2026-11-22).
    return found.find(q => compareSurveyDate(dateQuote(q), pdfs)?.ok) || found[0] || null;
  }
  if (id === "sample_size") {
    for (const match of ownFirst(text.matchAll(SAMPLE), scope)) {
      const context = text.slice(Math.max(0, match.index - 32), match.index + match[0].length + 32);
      if (/조사|응답|표본|대상/.test(context)) return match[0];
    }
  }
  if (id === "margin_of_error") return text.match(MARGIN)?.[0] || null;
  const keyword = engineFinding.evidence?.matched_keyword;
  return keyword || null;
}

// ⑦ 표본의 크기 ⑨ 응답률 ⑩ 표본오차 ⑫ 무선 응답비율은 기사 수치 대조(numbers.mjs)가 이미 등록현황
// 값과 비교했으므로 그 결과를 그대로 쓴다(2026-11-21). 하나라도 빨강이면 빨강, 회색이 섞이면 회색.
const NUMBER_FIELDS = { sample_size: ["sample"], response_rate: ["response_rate"], margin_of_error: ["margin", "confidence"], wireless_rate: ["wireless", "wired"] };
function fromNumbers(id, numbers) {
  let hits = numbers.filter(n => NUMBER_FIELDS[id]?.includes(n.registrationField) && n.comparisonReason !== "other_survey");
  if (!hits.length) return null;
  // 여러 조사 기사: 이번 조사 문장의 수치가 있으면 그것만 쓴다(다른 조사의 1004명·응답률 3.0% 제외).
  const own = hits.filter(n => !n.scope || n.scope === "own");
  if (own.length) hits = own;
  if (id === "sample_size") hits = hits.slice(0, 1); // 첫 번째로 나온 전체 표본 수
  const bad = hits.find(n => n.status === "수치 불일치");
  const pending = hits.find(n => n.status !== "충족·일치" && n.status !== "수치 불일치");
  let status = bad ? "수치 불일치" : pending ? null : "충족·일치";
  let detail = hits.map(n => n.detail).join(" / ");
  if (id === "margin_of_error" && !bad && !hits.some(n => n.registrationField === "margin")) {
    status = null; detail += " — 표본오차(±) 값을 기사에서 찾지 못했습니다.";
  } else if (id === "margin_of_error" && status === "충족·일치" && !hits.some(n => n.registrationField === "confidence")) {
    status = null; detail += " — 신뢰수준(예: 95%)이 기사에 없습니다. 직접 확인하세요.";
  }
  // 표본오차는 신뢰수준(95%)보다 ±값 칸을 보여준다.
  const pick = bad || pending || hits.find(n => n.registrationField === "margin") || hits[0];
  return { status, article: pick.article, pdf: pick.pdf, detail };
}

const SAME_PERIOD = /같은\s*기간|같은\s*날|동일\s*기간/;
// 이번 조사일 수도 있는 구간(mayBeOwn)만 남기고 나머지 글자는 공백으로(글자 위치 유지).
const blankUnlessMaybeOwn = (text, surveys) => {
  if (!surveys.mayBeOwn) return "";
  let out = "";
  for (let i = 0; i < text.length; i++) out += text[i] === "\n" || surveys.mayBeOwn(i) ? text[i] : " ";
  return out;
};

// 여러 조사의 개요를 잇달아 적고 맨 끝에 한 줄로 "자세한 사항은 중앙선거여론조사심의위원회 홈페이지 참조"를 단 기사(2026-12-17 OBS
// 17409·17410): 이 줄은 조사 이름이 없는 공통 안내라 앞 조사(다른 조사) 개요에만 붙은 것이 아니다. 이번 조사 구간이 끝난 뒤부터 이 줄까지
// '항목 : 내용' 개요 줄만 있고, 이 줄이 심의위원회 안내로 시작하면 기사 속 조사 모두에 해당한다고 본다.
function referenceAfterOverviews(text, anchor, surveys) {
  const lineStart = text.lastIndexOf("\n", anchor.start) + 1;
  const lineEnd = text.indexOf("\n", anchor.start);
  const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
  if (!/^\s*(?:※\s*)?(?:자세한|그\s*밖의|그밖의|기타|상세한|그\s*외)?[^\n:：]{0,12}중앙\s*선거\s*여론\s*조사\s*심의/.test(line)) return false;
  let ownEnd = -1;
  for (let i = lineStart - 1; i >= 0; i--) if (surveys.at(i) === "own") { ownEnd = i; break; }
  if (ownEnd < 0) return false;
  const between = text.slice(text.indexOf("\n", ownEnd) + 1, lineStart).split("\n").map(l => l.trim()).filter(Boolean);
  return between.length <= 12 && between.every(l => /^[<\[(]?[가-힣A-Za-z\s·()]{2,14}[>\])]?\s*[:：]/.test(l));
}

export function reviewSources({ article, pdfs, kind, wirelessPercentage, siblings = [] }) {
  const text = article.text || "";
  // 한 기사에 조사가 여럿이면 기재사항은 이번 조사 구간(view)에서만 찾는다. 글자 위치는 원문과 같다.
  const surveys = surveySpans(text, surveyProfile(pdfs), siblings);
  const view = surveys.ownText;
  const items = DEFAULT_CHECKLISTS[kind].items;
  const reg = parseRegistration(pdfs);
  // 무선 응답비율을 따로 안 넘겨도, 전화조사면 등록현황의 유·무선 비율로 ⑫ 적용 여부를 정한다.
  const phone = reg?.method && [...reg.method.modes].some(m => m === "ARS" || m === "전화면접");
  const wireless = Number.isFinite(wirelessPercentage) ? wirelessPercentage : phone && Number.isFinite(reg?.wirelessPercentage) ? reg.wirelessPercentage : undefined;
  const engineOptions = Number.isFinite(wireless) ? { wirelessPercentage: wireless } : {};
  const engine = checkArticleChecklist(view, items, {}, engineOptions);
  const fullEngine = surveys.active ? checkArticleChecklist(text, items, {}, engineOptions) : engine;
  const numbers = compareNumbers(text, pdfs, (quote, role) => findPdfQuote(pdfs, quote, role), surveys);
  // D4(2026-12-03): 집단 사람 수("중도층(390명)")는 결과통계표의 가중값 적용 사례수와 대조한다(같으면 초록, 다르면 회색).
  if (pdfs.statistics) { checkGroupCounts(numbers, text, pdfs.statistics, segments(text)); checkAskedCounts(numbers, text, pdfs.statistics, segments(text)); }
  // 분야별 정책 평가 "복지(47%:33%)"(2026-12-04): 분야 이름으로 표를 정해 같으면 초록(빨강 금지).
  if (pdfs.statistics) checkAreaPairs(numbers, text, pdfs.statistics, segments(text));
  // 지난 시점 값이 결과표 추이 그림 쪽에 있으면 'PDF에 없음' 대신 회색 + 그 쪽 안내(2026-12-04, 초록 금지).
  if (pdfs.statistics) checkTrendFigures(numbers, text, pdfs.statistics, segments(text));
  const scope = pollScope(text, segments(text), ownPollNames(pdfs));
  // 조사 설명 문단 찾기에는 줄임 표기도 쓴다("한국갤럽조사연구소" → 기사 "한국갤럽이 1~3일 …", 2026-12-05 QA 노컷뉴스).
  const agencyName = registeredName(pdfs, "agency")?.core;
  const agencyCore = agencyName ? nameForms(agencyName).at(-1) : agencyName;
  const published = numbers.filter(n => n.pdf?.role === "statistics" && (n.status === "충족·일치" || n.status === "수치 불일치")).map(n => n.pdf.table);
  const checklist = items.map((item, index) => {
    const itemEngine = engine[index];
    const question = item.id === "questions" ? questionEvidence(view, pdfs.questionnaire) : null;
    let quote = question?.topic || matchingArticleQuote(view, item, itemEngine, scope, pdfs);
    let quoteSource = view;
    // 여러 조사 기사에서 이번 조사 구간에 등록 조사일과 같은 날짜가 없으면, 기사 전체에서 등록 조사일과 정확히 같은 날짜를 찾는다
    // (2026-12-09 톱스타: 끝의 '조사개요' 문단이 앞 ARS 문단을 이어받아 다른 조사로 분류됨 — 두 조사의 날짜가 같다).
    // 같은 날짜일 때만 쓰므로 빨강은 새로 생기지 않는다.
    if (item.id === "date" && surveys.active && !(quote && compareSurveyDate(dateQuote(quote), pdfs)?.ok)) {
      const whole = matchingArticleQuote(text, item, itemEngine, null, pdfs);
      if (whole && compareSurveyDate(dateQuote(whole), pdfs)?.ok) { quote = whole; quoteSource = text; }
    }
    const articleEvidence = articleAnchor(quoteSource, quote);
    const pdfEvidence = question?.pdf || findPdfQuote(pdfs, quote, item.id === "questions" ? "questionnaire" : "registration")
      || (!articleEvidence ? findPdfField(pdfs, item.id) : null);
    let status = itemEngine.observed === "해당 없음" ? "비해당" : item.alwaysManual ? "추가 확인 필요" : articleEvidence ? "추가 확인 필요" : "누락 의심";
    if (["date", "sample_size", "margin_of_error"].includes(item.id) && articleEvidence && pdfEvidence?.method === "text") status = "충족·일치";
    let dateCheck = null;
    if (item.id === "date" && articleEvidence) {
      // 등록현황 조사일시와 실제 날짜(일)를 비교한다. 비교가 되면 그 결과로 판정한다.
      dateCheck = compareSurveyDate(dateQuote(articleEvidence.quote), pdfs);
      if (dateCheck) dateCheck.quote = articleEvidence.quote.replace(/\s+/g, " ").trim();
      if (dateCheck) status = dateCheck.ok ? "충족·일치" : "수치 불일치";
      // 기사 날짜가 조사일시의 일부만 잡힌 경우(조사일 30·1일 중 '1일'만)는 틀렸다고 단정하지 않는다(2026-12-03 뉴스토마토).
      if (dateCheck && !dateCheck.ok && dateCheck.article.length < dateCheck.registered.length
        && dateCheck.article.every(day => dateCheck.registered.includes(day))) { status = "추가 확인 필요"; dateCheck.partial = true; }
      // 기사 기간이 등록 조사일을 모두 포함하고 더 길면(2026-12-06 담당자 의견, 강원일보 17070: 18개 시·군 공동조사의 전체 기간
      // '5월 18일~23일', 태백시 등록분은 20~21일) 여러 지역·여러 등록번호로 나뉜 공동조사의 전체 기간일 수 있어 단정하지 않는다.
      // 단 더 긴 날이 하루뿐이면('26~28일' ↔ 등록 26~27일, 12-03 결정) 기자의 날짜 실수로 보고 빨강을 유지한다.
      // 정당 결과 기사에 국정수행 조사 기간('지난달 30일부터 이달 4일까지' ↔ 등록 12월 3·4일, 리얼미터 17393)만 적은 것은
      // 12-07 판단대로 기사 오류로 보고 빨강을 유지한다(달이 바뀌는 기간은 여기 해당하지 않음).
      if (dateCheck && !dateCheck.ok && dateCheck.reasons.every(r => r === "일") && dateCheck.article.length >= dateCheck.registered.length + 2
        && dateCheck.registered.every(day => dateCheck.article.includes(day))) { status = "추가 확인 필요"; dateCheck.wider = true; }
      // "한국갤럽이 지난달 24~26일 성인 1,000명을 대상으로 조사해"·"한국갤럽의 지난달 27일 조사에서"(2026-12-14 자동 검토 17400 — 같은 기관의
      // 지난 조사를 인용한 기사): '지난달' 날짜가 등록 조사일과 하루도 겹치지 않으면 이번 조사 날짜가 아니라 다른(지난) 조사의 날짜다.
      // '지난달 30일부터 이달 4일까지'처럼 이달로 이어지는 기간(12-07 판단, 빨강 유지)은 여기 해당하지 않는다.
      if (dateCheck && !dateCheck.ok && !dateCheck.wider && !dateCheck.partial && /^\s*(?:지난\s*달|전월)/.test(dateCheck.quote)
        && !/이달|이번\s*달|금월/.test(dateCheck.quote) && !dateCheck.article.some(day => dateCheck.registered.includes(day))) {
        status = "추가 확인 필요"; dateCheck.prior = true;
      }
      // 등록 조사일과 하루도 겹치지 않는 날짜(2026-12-18 로그 점검 17414):
      //  · 둘레(같은 줄 앞뒤 80자)에 조사 낱말이 없으면 조사일이 아니다 — 칼럼의 "9월11일 법무부 장관 후보자"(시사저널).
      //  · 둘레에 이번 조사와 다른 표본 수가 있으면 같은 기관의 다른(지난) 조사다 — "한국갤럽이 지난 8~10일 … 1003명"(등록 1004명, 미디어워치).
      if (dateCheck && !dateCheck.ok && !dateCheck.wider && !dateCheck.partial && !dateCheck.prior
        && !dateCheck.article.some(day => dateCheck.registered.includes(day))) {
        const line = quoteSource.lastIndexOf("\n", articleEvidence.start) + 1, lineEnd = quoteSource.indexOf("\n", articleEvidence.end);
        const around = quoteSource.slice(Math.max(line, articleEvidence.start - 80), Math.min(lineEnd < 0 ? quoteSource.length : lineEnd, articleEvidence.end + 80));
        const registeredSample = registrationValue(registrationText(pdfs), "sample")?.value;
        const samples = [...around.replace(/(\d),(\d{3})/g, "$1$2").matchAll(/(?<![\d.])(\d{3,5})\s*명/g)].map(m => Number(m[1])).filter(n => n >= 300);
        // · 두 달 이상 앞선 달로 적은 날짜("9월11일 … 부적합 43% 조사가 나왔다", 등록 12월)는 지난 다른 조사다(한 달 차이는 기자 실수일 수 있어 빨강 유지).
        const quoteMonth = Number(/(\d{1,2})\s*월/.exec(dateCheck.quote)?.[1]), registeredMonth = Number(/(\d{1,2})\s*월/.exec(dateCheck.registeredLabel)?.[1]);
        const monthsBack = quoteMonth && registeredMonth ? (registeredMonth - quoteMonth + 12) % 12 : 0;
        if (monthsBack >= 2 && monthsBack <= 10) { status = "추가 확인 필요"; dateCheck.prior = true; }
        else if (!/조사|여론|설문|응답|실시|대상|표본|지지율|지지도/.test(around)) { status = "추가 확인 필요"; dateCheck.unrelated = true; }
        else if (registeredSample && samples.length && !samples.includes(registeredSample)) { status = "추가 확인 필요"; dateCheck.otherSample = samples[0]; }
      }
    }
    let nameDetail = null, namePdf = null, nameAnchor = null, otherNameAnchor = null;
    if ((item.id === "agency" || item.id === "requester") && status !== "비해당") {
      const registered = registeredName(pdfs, item.id);
      const [label, topic, as] = item.id === "agency" ? ["조사기관명", "조사기관명은", "조사기관으로"] : ["조사의뢰자", "조사의뢰자는", "조사의뢰자로"];
      if (registered) {
        // "뉴데일리가 리서치웰에 의뢰해 지난 9~10일 …"(2026-12-15 한국경제 17401): 이름 바로 뒤 '에 의뢰'도 조사기관 소개다(뒤 글자 맨 앞만, 앞뒤를 이은 문자열의 공백 뒤).
        const AGENCY_CUE = /조사기관|여론조사|전문기관|의뢰로|실시|자체조사|조사(?:했|한|를|결과|에서|\()| (?:에|에게|측에)의뢰/;
        // 공동 의뢰 회사 나누기: "(주)엠브레인퍼블릭, 케이스탯리서치, …"(2026-12-24 NBS 17424)처럼 쉼표로 이은 이름은 core에서 쉼표가
        // 지워져 한 덩어리가 되므로, 원래 표기(raw)에서 먼저 나눈 뒤 법인 표기를 뗀다.
        const parts = item.id === "requester" && !registered.self ? registered.raw.split(/[\/,、]|및/).map(coreName).filter(part => part.length >= 3) : [];
        // "엠브레인퍼블릭 등 여론조사기관 4개사가 … 내놓은 전국지표조사"(2026-12-30 위키트리 17424 NBS): 공동 의뢰 회사 하나와 '등 N개사'(N = 등록된 회사 수)로
        // 모두를 가리켰으면 의뢰자는 기재된 것이다. 조사기관이 그 공동 회사 중 하나면 조사기관도 같다.
        const jointParts = registeredName(pdfs, "requester")?.raw.split(/[\/,、]|및/).map(coreName).filter(part => part.length >= 3) || [];
        const groupOf = source => {
          if (jointParts.length < 2 || (item.id === "agency" && !jointParts.includes(registered.core))) return null;
          const NUM = { 2: "두|2", 3: "세|3", 4: "네|4", 5: "다섯|5" }[jointParts.length];
          if (!NUM) return null;
          for (const part of jointParts) {
            const re = new RegExp(`${[...part].join("\\s*")}\\s*(?:\\([^)]{0,10}\\))?\\s*등\\s*(?:여론\\s*조사\\s*)?(?:조사\\s*)?(?:전문\\s*)?(?:기관\\s*)?(?:${NUM})\\s*(?:개\\s*사|개\\s*기관|곳|개\\s*회사|개\\s*업체|사)`);
            const m = re.exec(source);
            if (m) return { start: m.index, end: m.index + m[0].length, quote: m[0], introduced: true, group: jointParts.length };
          }
          return null;
        };
        const findName = source => {
          if (item.id === "agency" || registered.self) return findNameInArticle(source, registered.core, AGENCY_CUE, NAME_CONDUCTED, NAME_SOURCE);
          if (parts.length < 2) return findNameInArticle(source, registered.core, /의뢰/, REQUESTER_ASKED);
          // "코리아리서치인터내셔널/(주)엠브레인퍼블릭"(2026-12-14 담당자 의견, NBS 17399): 공동 의뢰 회사를 하나씩 찾는다. 모두 소개돼 있어야 충족.
          const each = parts.map(part => findNameInArticle(source, part, /의뢰/, REQUESTER_ASKED)?.introduced
            ? findNameInArticle(source, part, /의뢰/, REQUESTER_ASKED) : findNameInArticle(source, part, AGENCY_CUE, NAME_CONDUCTED, NAME_SOURCE));
          if (each.some(f => !f)) return null;
          const first = each.reduce((a, b) => (a.start <= b.start ? a : b));
          return { ...first, quote: each.map(f => f.quote).join("·"), introduced: each.every(f => f.introduced), parts: parts.length };
        };
        // "이날 한국갤럽 조사(지난 8~10일 전화면접조사·…)"(2026-12-14 한겨레·대구일보 17400): 이름 바로 뒤 '조사(날짜 …)'도 조사기관 소개다.
        let found = findName(view) || groupOf(view);
        if (!found && surveys.active) otherNameAnchor = findName(text);
        // 이름 자체가 등록된 기관·의뢰자 이름과 같고, 그 문장이 이번 조사일 수도 있는 곳(같은 기관의 두 조사를 함께 말한 문장)이면
        // 어느 조사 것이든 이름은 맞다(2026-12-03 굿모닝충청: 여론조사꽃 ARS·전화면접).
        // 이번 조사 구간에는 '(출처 : 여론조사 꽃)' 같은 사진 설명만 있을 때도 마찬가지다.
        if (surveys.active && !found?.introduced) {
          const shared = findName(blankUnlessMaybeOwn(text, surveys));
          if (shared?.introduced) { found = shared; otherNameAnchor = null; }
        }
        // 같은 기관의 두 조사를 한 기사에서 다룰 때(2026-12-22 톱스타뉴스·TV조선·JIBS, 여론조사꽃 전화면접 17417·ARS 17418):
        // 이번 조사 구간에는 소개 문장이 아닌 언급("여론조사꽃 발표 기준")만 있고, 소개 문장("여론조사꽃이 지난 18~19일 실시해 … 전화면접
        // 조사")은 다른 조사 쪽에 있으면 누락 의심(빨강)이 아니라, 이름이 다른 조사 문장에만 있을 때처럼 회색(직접 확인)으로 둔다.
        if (surveys.active && found && !found.introduced && !otherNameAnchor) {
          const anywhere = findName(text);
          if (anywhere?.introduced) otherNameAnchor = anywhere;
        }
        namePdf = findPdfQuote(pdfs, registered.raw, "registration");
        if (found && !found.introduced) {
          nameAnchor = found;
          nameDetail = `기사에 '${found.quote}'가 나오지만 ${as} 소개된 문장이 아닙니다(사진 설명 등). 등록현황 ${topic} '${registered.raw}'입니다. 직접 확인하세요.`;
        } else if (found) {
          nameAnchor = found;
          status = "충족·일치";
          nameDetail = registered.self
            ? `등록현황 조사의뢰자는 '${registered.raw}'(자체 조사)라 의뢰자가 곧 조사기관입니다. 기사에 '${found.quote}'가 조사기관으로 나옵니다.`
            : found.group ? `기사의 '${found.quote}'가 등록현황 조사의뢰자 '${registeredName(pdfs, "requester").raw}' ${found.group}곳을 모두 가리킵니다${item.id === "agency" ? `(조사기관 '${registered.raw}'도 그중 하나)` : ""}.`
            : found.parts ? `등록현황 ${label} '${registered.raw}'의 ${found.parts}곳(${found.quote})이 모두 기사에 조사 주체로 나옵니다((주) 같은 법인 표기와 '인터내셔널' 같은 끝말은 빼고 비교).`
            : `기사의 '${found.quote}'가 등록현황 ${label} '${registered.raw}'와 같습니다((주) 같은 법인 표기와 '조사연구소' 같은 끝말은 빼고 비교).`;
        } else {
          nameDetail = `등록현황 ${topic} '${registered.raw}'입니다. 기사에서 이 이름을 찾지 못했습니다. 다른 표기로 적혔는지 직접 확인하세요.`;
        }
      }
    }
    // ③⑤⑥⑧⑪: 등록현황·질문지 원문과 내용 대조, ⑦⑨⑩⑫: 수치 대조 결과 연결 (2026-11-21)
    let field = null, fieldPdf = null;
    if (status !== "비해당" || NUMBER_FIELDS[item.id]) {
      const check = { region: checkRegion, target: checkTarget, method: checkMethod, sampling_method: checkSampling }[item.id];
      if (check) field = check(view, reg, agencyCore, surveys.active);
      if (item.id === "questions") {
        field = checkQuestions(view, pdfs.questionnaire, published);
        // 어느 문항의 결과를 보도했는지는 결과표와 연결해야 알 수 있다. _3이 없으면 초록으로 단정하지 않는다.
        if (field && !pdfs.statistics) field = { ...field, detail: "결과통계표(_3)가 없어 기사가 어느 문항의 결과를 보도했는지 자동으로 확정하지 못했습니다. 질문지와 직접 대조하세요." };
      }
      if (NUMBER_FIELDS[item.id]) {
        const n = fromNumbers(item.id, numbers);
        if (n) { field = n; fieldPdf = n.pdf; }
      }
    }
    if (field) {
      status = field.status || (field.missing && !articleEvidence ? "누락 의심" : "추가 확인 필요");
      if (!fieldPdf && field.question) fieldPdf = findPdfQuote(pdfs, `${field.question.number}. ${field.question.question}`, "questionnaire")
        || findPdfQuote(pdfs, field.question.question, "questionnaire");
      if (!fieldPdf && field.pdfQuote) fieldPdf = findPdfQuote(pdfs, field.pdfQuote, "registration") || findPdfField(pdfs, item.id);
    }
    // ⑤ "자세한 내용은 중앙선거여론조사심의위원회 홈페이지를 참조"(2026-12-02 담당자 의견): 기관 이름 바로 뒤(20자 안)에
    // '홈페이지'가 있으면 안내가 기재된 것이다. 이름만 있으면 지금처럼 직접 확인.
    let referenceDetail = null, referenceAnchor = null;
    if (item.id === "nesdc_reference" && status === "추가 확인 필요") {
      // "중앙선거여론조사심의위 홈페이지에서 상세 사항을 확인"(2026-12-14 프레시안)처럼 '심의위'로 줄여 써도 같다.
      // "심의위원회(www.nesdc.go.kr) 홈페이지 참조"(2026-12-17 OBS)처럼 괄호 속 주소의 점은 문장 끝이 아니다.
      const home = /중앙\s*선거\s*여론\s*조사\s*심의\s*위(?:\s*원\s*회)?\s*(?:\([^)\n]{0,40}\))?[^.\n]{0,20}?(?:홈\s*페이지|누리집|웹\s*사이트)/.exec(view); // '누리집'(2026-12-30 위키트리)
      if (home) {
        status = "충족·일치";
        referenceDetail = `기사에 '${home[0].replace(/\s+/g, " ")}' 안내가 있습니다.`;
        referenceAnchor = articleAnchor(view, home[0]);
      }
    }
    const dateDetail = dateCheck ? (dateCheck.ok ? `기사 조사일(${dateCheck.articleLabel})이 등록현황 조사일시(${dateCheck.registeredLabel})와 같습니다.`
      : dateCheck.wider ? `기사 조사기간(${dateCheck.articleLabel})이 등록현황 조사일시(${dateCheck.registeredLabel})를 모두 포함하지만 더 깁니다. 여러 지역·여러 등록번호로 나뉜 공동조사의 전체 기간일 수 있습니다. 직접 확인하세요.`
      : dateCheck.unrelated ? `기사의 '${dateCheck.quote}'는 등록현황 조사일시(${dateCheck.registeredLabel})와 다르지만, 앞뒤에 조사 이야기가 없어 조사일이 아닌 날짜일 수 있습니다. 기사에 이번 조사 날짜가 적혔는지 직접 확인하세요.`
      : dateCheck.otherSample ? `기사의 '${dateCheck.quote}'는 등록현황 조사일시(${dateCheck.registeredLabel})와 하루도 겹치지 않고, 함께 적힌 표본 수(${dateCheck.otherSample}명)도 이번 조사와 달라 다른(지난) 조사를 인용한 것으로 보입니다. 이번 조사를 인용한 기사인지 직접 확인하세요.`
      : dateCheck.prior ? `기사의 '${dateCheck.quote}'는 등록현황 조사일시(${dateCheck.registeredLabel})와 하루도 겹치지 않는 지난 날짜라, 같은 기관의 다른(지난) 조사를 인용한 것으로 보입니다. 이번 조사를 인용한 기사인지 직접 확인하세요.`
      : dateCheck.partial ? `기사에서 찾은 조사일(${dateCheck.articleLabel})은 등록현황 조사일시(${dateCheck.registeredLabel})의 일부입니다. 조사 기간 전체가 적혔는지 직접 확인하세요.`
      // "지난 달 30일에서 이달 4일까지"(2026-12-07 TV조선)처럼 기사에 달이 숫자로 없으면 '4·30일'로 줄이지 않고 기사 표현을 그대로 보인다.
      : `기사 조사일(${/\d\s*월|\d{4}-\d/.test(dateCheck.quote) ? dateCheck.articleLabel : `'${dateCheck.quote}'`})이 등록현황 조사일시(${dateCheck.registeredLabel})와 다릅니다(다른 부분: ${dateCheck.reasons.join("·")}).`) : null;
    if (status !== "비해당" && !pdfs.registration?.pages?.some(page => page.method === "text")) status = "추출 실패";
    if (!text.trim()) status = "추출 실패";
    // 이번 조사 구간에는 없지만 다른 조사 문장에 있는 기재사항은 '누락'이라 단정하지 않는다.
    // "같은 기간"처럼 앞 조사의 날짜를 가리키면 그 날짜를 이번 조사 조사일과 비교한다.
    let surveyAnchor = null, surveyDetail = null;
    if (surveys.active && status === "누락 의심") {
      surveyAnchor = otherNameAnchor || articleAnchor(text, matchingArticleQuote(text, item, fullEngine[index], scope, pdfs));
      if (surveyAnchor) {
        const shared = item.id === "date" && SAME_PERIOD.test(view) ? compareSurveyDate(dateQuote(surveyAnchor.quote), pdfs) : null;
        if (shared?.ok) {
          status = "충족·일치";
          surveyDetail = `기사가 '같은 기간'으로 적은 조사일(${shared.articleLabel})이 등록현황 조사일시(${shared.registeredLabel})와 같습니다.`;
        } else if (item.id === "nesdc_reference" && (surveys.at(surveyAnchor.start) !== "other" || referenceAfterOverviews(text, surveyAnchor, surveys))) {
          // "자세한 내용은 중앙선거여론조사심의위원회 홈페이지 참조" 한 문장은 다른 조사 설명 안이 아니면 기사 속 조사 모두에
          // 해당한다(2026-12-05 QA 이데일리 17384·17385).
          status = "충족·일치";
          surveyDetail = "기사의 중앙선거여론조사심의위원회 안내 문장은 특정 조사 설명 안이 아니라 기사 속 조사 모두에 해당합니다.";
        } else {
          status = "추가 확인 필요";
          // "(무선 RDD 100%·응답률 4.2%·…)"(2026-12-21 에너지경제 17412): 이번 조사 설명에 전화 종류·추출 방법만 있고 ARS·전화면접 같은
          // 조사방법 낱말이 없으면, 다른 조사 문장의 방법을 가리키지 말고 그 사실을 알려 준다(판정은 회색 그대로).
          const phoneOnly = item.id === "method" && /(?:무선|유선|휴대\s*전화)[^.\n]{0,12}?(?:RDD|가상\s*번호|\d+\s*%)/i.exec(view);
          if (phoneOnly && !/ARS|자동\s*응답|전화\s*면접|면접원|CATI|인터넷|온라인|모바일\s*조사/i.test(view)) {
            surveyAnchor = articleAnchor(text, phoneOnly[0]) || surveyAnchor;
            surveyDetail = `이번 조사 설명에는 '${phoneOnly[0].replace(/\s+/g, " ")}'만 있고 ARS·전화면접 같은 조사방법이 적혀 있지 않습니다(등록현황: ${String(reg?.method?.raw || "").match(/(?:[유무]선\s*)?(?:ARS|전화\s*면접|자동\s*응답|인터넷)/i)?.[0] || [...(reg?.method?.modes || [])].join("·") || "확인 필요"}). 기사의 다른 방법 표현은 함께 나온 다른 조사의 것입니다. 조사방법이 기재됐다고 볼지 직접 판단하세요.`;
          } else surveyDetail = surveys.at(surveyAnchor.start) === "other"
            ? "이 항목은 기사에서 다른 조사를 설명하는 문장에만 보입니다. 이번 조사에도 해당하는지 직접 확인하세요."
            : "기사에서 관련 표현을 찾았지만 어느 조사에 해당하는지 확정하지 못했습니다. 직접 확인하세요.";
        }
      }
    }
    // 여러 조사를 함께 다룬 기사에서 근거 구절이 이번 조사 문장이 아니면 빨강으로 단정하지 않는다(2026-11-22,
    // "조사방법 : 무선전화면접 100%"가 다른 조사 설명이었던 사례).
    const usedAnchor = field ? field.article || articleEvidence : nameAnchor || articleEvidence;
    let scopeNote = "";
    if (["수치 불일치", "내용 불일치"].includes(status) && scope.multi && usedAnchor && scope.at(usedAnchor.start) !== "own") {
      status = "추가 확인 필요";
      scopeNote = ` — 여러 조사(${scope.others.slice(0, 4).join("·")} 등)를 함께 다룬 기사이고 이번 조사 문장인지 분명하지 않아 단정하지 않습니다.`;
    }
    let detail = referenceDetail ?? surveyDetail ?? field?.detail ?? nameDetail ?? dateDetail ?? (item.alwaysManual
      ? "질문 주제와 실제 질문내용을 구분해 질문지 원문과 대조하세요."
      : status === "비해당" ? itemEngine.explanation
      : articleEvidence ? "관련 표현을 찾았습니다. 기재 내용과 등록자료를 직접 확인하세요."
      : "기사에서 관련 표현을 찾지 못했습니다. 다른 표현이나 추출 누락을 확인하세요.");
    if (!nameDetail && (field ? fieldPdf?.ambiguous : pdfEvidence?.ambiguous)) detail += " (같은 문구가 이 PDF에 여러 번 나와 표시된 위치가 그 중 하나일 수 있습니다.)";
    detail += scopeNote;
    return { id: `check-${item.id}`, item: item.label, status, detail,
      article: referenceAnchor || surveyAnchor || (field ? (field.article || (field.status ? null : articleEvidence)) : nameAnchor || articleEvidence),
      pdf: fieldPdf || namePdf || (dateCheck && findPdfField(pdfs, "date")) || pdfEvidence };
  });
  return [...checklist, ...priorSurveyDates(text), ...numbers];
}

export function applyAiSuggestions(findings, ai, article, pdfs) {
  for (const suggestion of ai.suggestions || []) {
    const finding = findings.find(item => item.id === suggestion.id);
    if (!finding) continue;
    if (finding.id.startsWith("number-")) {
      const cell = Number.isInteger(suggestion.candidate_index) && finding.comparisonCandidates?.[suggestion.candidate_index];
      if (finding.status === "추가 확인 필요" && !finding.pdf && cell) {
        finding.pdf = cell;
        finding.detail += " AI가 확인할 PDF 셀을 제안했습니다.";
      }
      continue;
    }
    if (!finding.article && suggestion.article_quote) {
      // AI가 찾은 구절은 참고 정보로만 덧붙인다 — 판정(status)은 규칙 검사 결과를 그대로
      // 유지한다. 원문에 실제 있는 구절인지는 확인했지만, 그게 "맞는" 근거인지(의미가
      // 통하는지)까지는 검증하지 않았으므로, 상태를 완화하면 안 된다(2026-11-20 수정).
      finding.article = articleAnchor(article.text, suggestion.article_quote);
      finding.detail += " 참고: 로컬 AI가 이 구절을 근거 후보로 찾았습니다(담당자 확인 필요).";
    }
    if (!finding.pdf && suggestion.pdf_quote) {
      finding.pdf = findPdfQuote(pdfs, suggestion.pdf_quote.quote, suggestion.pdf_quote.role);
    }
  }
  return findings;
}
