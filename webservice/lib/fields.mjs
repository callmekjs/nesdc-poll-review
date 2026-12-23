// 체크리스트 항목(③ 조사지역 ⑤ 조사대상 ⑥ 조사방법 ⑧ 피조사자 선정방법 ⑪ 질문내용)을
// 등록현황(_1)·질문지(_2) 원문과 실제로 대조한다(2026-11-21 추가).
//
// 이전에는 "전국"·"RDD" 같은 키워드가 기사에 있는지만 보고 전부 회색("추가 확인 필요")이었다.
// 원칙은 수치 대조(numbers.mjs)와 같다:
// - 초록(충족·일치): 기사에서 이 조사의 설명 문장을 찾았고, 그 내용이 등록값과 같을 때.
// - 빨강(내용 불일치): 같은 항목을 기사·등록현황 양쪽에서 확실히 읽었는데 서로 충돌할 때만.
//   (예: 등록 ARS인데 기사는 전화면접만, 등록 만 18세인데 기사는 만 19세)
// - 회색: 일부만 적혔거나, 어느 문장이 이 조사 설명인지 확신이 없거나, 등록값을 못 읽었을 때.
// 거짓 빨강이 가장 큰 해악이므로, 다른 조사를 인용한 문장("지난 조사는 …")은 대조에 쓰지 않는다.

const SIDO = [
  ["서울", /서울/], ["부산", /부산/], ["대구", /대구/], ["인천", /인천/], ["광주", /광주(?!역)/], ["대전", /대전/],
  ["울산", /울산/], ["세종", /세종(?!대)/], ["경기", /경기(?!도\s*지사)/], ["강원", /강원/], ["충북", /충북|충청북/],
  ["충남", /충남|충청남/], ["전북", /전북|전라북/], ["전남", /전남|전라남/], ["경북", /경북|경상북/],
  ["경남", /경남|경상남/], ["제주", /제주/],
];
const SIDO_FULL = { 충청북: "충북", 충청남: "충남", 전라북: "전북", 전라남: "전남", 경상북: "경북", 경상남: "경남" };

// 조사기관 이름(갤럽 등)은 넣지 않는다 — 그 기관이 이번 조사기관일 수 있다.
const OTHER_POLL = /지난\s*(?:대선|총선|지방선거|지선|선거|조사|주|달|번|해|\d{1,2}\s*월)|직전\s*조사|이전\s*조사|대비|다른\s*조사|당시/;

// 따옴표로 감싼 값 뒤 조사(와/과): 마지막 글자 받침 여부로 고른다.
const wa = word => { const c = String(word).trim().slice(-1).charCodeAt(0); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? "과" : "와"; };
const iga = word => wa(word) === "과" ? "이" : "가";
const squeeze = s => String(s || "").replace(/[\s·ㆍ・,]/g, "");

export function registrationText(pdfs) {
  return (pdfs.registration?.pages || []).filter(p => p.method !== "extraction_failed")
    .map(p => p.text).join(" ").replace(/\s+/g, " ");
}

function section(text, label, ends, from = 0, max = 200) {
  const at = text.indexOf(label, from);
  if (at < 0) return null;
  const start = at + label.length;
  let end = start + max;
  for (const e of ends) {
    const m = e instanceof RegExp ? text.slice(start).search(e) : text.indexOf(e, start) - start;
    if (m >= 0 && start + m < end) end = start + m;
  }
  return text.slice(start, end).trim();
}

// ---------------------------------------------------------------- 등록현황 읽기

export function parseRegistration(pdfs) {
  const text = registrationText(pdfs);
  if (!text) return null;
  const region = section(text, "조사지역", [/\d{4}-\d{2}-\d{2}/, "조사일시", "조사일수", "조사대상"], 0, 60);
  const sizeAt = text.indexOf("표본의 크기");
  const target = section(text, "조사대상", ["표본의 크기", "조사방법", "피조사자", "구분"], 0, 80);
  // "조사방법"이라는 글자는 앞쪽 다른 칸에도 나올 수 있어, 표본의 크기 뒤의 칸을 읽는다.
  let methodText = section(text, "조사방법", ["피조사자 선정방법", "피조사자 접촉현황"], sizeAt >= 0 ? sizeAt : 0, 300);
  const primaryModes = methodText ? parseMethods(methodText).modes : new Set();
  // 조사방법이 둘 이상이면(2026-12-22 한길리서치 17410: "무선 ARS 조사방법 1 97.8%" … "유선전화면접 조사방법 2 2.2%")
  // 둘째 칸부터는 방법 이름이 "조사방법 N" 바로 앞에 찍힌다. 그 앞 두 낱말을 함께 읽는다.
  if (methodText) for (const h of text.matchAll(/(\S+\s+\S+)\s*조사방법\s*([2-9])\s/g)) methodText += ` ${h[1]}`;
  // 조사방법이 둘 이상이면 선정방법 칸도 조사방법마다 따로 있다(2026-12-23 17422: 조사방법 1 무선 가상번호, 조사방법 2 유선 RDD).
  // 첫 칸만 읽으면 기사의 "유선 RDD"를 등록되지 않은 방법으로 보고 거짓 빨강을 띄운다 — 모든 칸을 모아 읽는다.
  const samplingParts = [];
  for (let at = text.indexOf("피조사자 선정방법"); at >= 0; at = text.indexOf("피조사자 선정방법", at + 1)) {
    const part = section(text, "피조사자 선정방법", ["피조사자 선정방법", "피조사자 접촉현황", "접촉현황", "가중"], at, 500);
    if (part) samplingParts.push(part);
  }
  const samplingText = samplingParts.length ? samplingParts.join(" ") : null;
  const wireless = text.match(/유선\s*(\d+(?:\.\d+)?)?\s*%\s*무선\s*(\d+(?:\.\d+)?)\s*%/);
  return {
    region: region ? { raw: region, ...parseRegion(region) } : null,
    target: target ? { raw: target, ...parseTarget(target) } : null,
    // primaryModes: 첫 조사방법 칸만. 한 기사 여러 조사를 가를 때(surveys.mjs)는 예전처럼 이것만 쓴다.
    method: methodText ? { raw: methodText, ...parseMethods(methodText), primaryModes } : null,
    sampling: samplingText ? { raw: samplingText, frames: new Set(samplingParts.flatMap(part => [...parseFrames(part.replace(/조사대상.*?(?=무선전화번호|유선전화번호|추출틀|$)/, ""))])) } : null,
    wirelessPercentage: wireless ? Number(wireless[2]) : undefined,
  };
}

function parseRegion(raw) {
  if (/전국/.test(raw)) return { nationwide: true, sido: [], parts: ["전국"] };
  const sido = SIDO.filter(([, re]) => re.test(raw)).map(([name]) => name);
  // 시·군·구 단위: "서울특별시 강남구" → ["서울", "강남"] (접미어를 떼고 비교)
  const parts = raw.split(/[\s,/·]+/).filter(Boolean).map(p => {
    for (const [full, short] of Object.entries(SIDO_FULL)) if (p.startsWith(full)) return short;
    return p.replace(/(특별자치시|특별자치도|특별시|광역시|자치시|자치도)$/, "").replace(/^(.{2,})(도|시|군|구)$/, "$1");
  }).filter(p => p.length >= 2 && !/^\d/.test(p));
  return { nationwide: false, sido, parts };
}

function parseTarget(raw) {
  const age = raw.match(/(\d{2})\s*세\s*이상/);
  return { age: age ? Number(age[1]) : null, extra: targetExtra(raw) };
}
// 지역·나이·성별 외에 등록된 한정어(예: "국민의힘 지지층", "당원")가 있으면 기사에도 있어야 초록.
function targetExtra(raw) {
  const rest = raw.replace(/전국|[가-힣]+(?:특별자치시|특별자치도|특별시|광역시|도|시|군|구)\b/g, " ")
    .replace(/(?:에\s*)?거주(?:하는)?|만\s*\d{2}\s*세\s*이상|\d{2}\s*세\s*이상|남녀|성인|유권자|주민|국민|남·여|남여|[()]/g, " ")
    .replace(/\s+/g, " ").trim();
  return rest.length >= 2 ? rest : null;
}

const MODES = [
  ["ARS", /ARS|자동\s*응답|자동응답/i],
  // "전화조사원 인터뷰(CATI)"(2026-12-04 갤럽 기사 대부분)도 전화면접이다.
  // "가상번호에 전화해 조사원이 인터뷰하는 방식"(2026-12-09 서울경제 갤럽 17392)처럼 '조사원이·조사원과' 뒤 인터뷰도 같다.
  // "휴대전화 100% 면접조사"(2026-12-22 17399)·"전화조사원이 직접 면접하는"(이코노미스트 17414)도 전화면접이다.
  ["전화면접", /전화\s*면접|면접원|CATI|면접\s*조사원|조사원\s*(?:이|과|와)?\s*(?:직접\s*)?면접|(?:휴대\s*전화|휴대폰|무선|유선)\s*(?:\d+(?:\.\d+)?\s*%\s*)?면접\s*조사|(?:전화\s*)?조사원\s*(?:이|과|와|이\s*직접|을\s*통한|을\s*통해)?\s*(?:전화\s*)?인터뷰/i],
  // "인터넷 홈페이지 참조" 같은 안내 문구를 조사방법으로 읽지 않도록 "조사·패널·설문"이 붙은 경우만.
  ["인터넷", /(?:인터넷|온라인|모바일|웹)\s*(?:조사|패널|설문)|문자\s*(?:메시지\s*)?(?:URL|발송)/i],
  ["대면면접", /대면|가구\s*방문|방문\s*면접|면대면/],
];
function parseMethods(raw) {
  const modes = new Set(MODES.filter(([, re]) => re.test(raw)).map(([m]) => m));
  const channels = new Set();
  if (/무선/.test(raw)) channels.add("무선");
  if (/유선/.test(raw)) channels.add("유선");
  return { modes, channels };
}

const FRAMES = [
  ["가상번호", /가상\s*번호|안심\s*번호|휴대전화\s*가상/],
  // "무선전화 무작위 추출 임의번호를 활용한"(2026-12-07 한국경제 17393)·"무작위로 생성한 무선전화번호"도 RDD다.
  ["RDD", /RDD|임의\s*(?:번호\s*)?걸기|임의\s*(?:전화\s*)?번호|무작위\s*(?:번호\s*)?(?:생성|걸기|전화\s*걸기)|무작위\s*로\s*생성/i],
  ["패널", /패널/],
  ["명부", /명부|전화번호부/],
];
function parseFrames(raw) {
  return new Set(FRAMES.filter(([, re]) => re.test(raw)).map(([f]) => f));
}

// ---------------------------------------------------------------- 기사 읽기

function sentencesOf(text) {
  const out = [];
  let paragraph = 0, start = 0;
  const push = (s, e) => { if (text.slice(s, e).trim()) out.push({ start: s, end: e, paragraph, text: text.slice(s, e) }); };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") { push(start, i); start = i + 1; if (text[i + 1] === "\n" || /\n\s*$/.test(text.slice(start - 2, start))) paragraph++; continue; }
    if (/[.!?]/.test(text[i]) && /\s/.test(text[i + 1] || " ") && !/\d/.test(text[i - 1] || "")) { push(start, i + 1); start = i + 1; }
  }
  push(start, text.length);
  return out;
}

// 이 조사 자체를 설명하는 문장들: 응답률·표본오차·"대상으로"·조사기관명 등이 같은 문단에 있는 문장.
// 다른 조사·선거를 인용하는 문장은 뺀다.
// 조사 기간 날짜("지난달 30일부터", "지난 11월 1일~3일")는 지난 조사 언급이 아니다(2026-12-05 QA: 뉴스토마토 17390).
const OWN_DATE = /지난\s*(?:달|\d{1,2}\s*월)\s*\d{1,2}\s*일(?=\s*(?:부터|~|∼|-|－|에서|과|와|,))/g;
// 지난 조사 언급이 문장 중간에 나오면 그 앞까지만 이 조사 설명으로 쓴다(2026-12-05 QA: 노컷뉴스 "한국갤럽이 1~3일 전국 만 18세 이상
// 1천명에게 물은 결과, … 지난달 27일 발표된 11월 4주차 조사보다"). 앞부분이 너무 짧으면 문장을 뺀다(예전과 같음).
function ownPart(s) {
  const masked = s.text.replace(OWN_DATE, m => "□".repeat(m.length));
  const m = masked.match(OTHER_POLL);
  if (!m) return s;
  if (m.index < 12) return null;
  return { ...s, end: s.start + m.index, text: s.text.slice(0, m.index) };
}
function ownSentences(text, agencyCore, isolated = false) {
  const sentences = sentencesOf(text).map(ownPart).filter(Boolean);
  // 여러 조사 기사에서 이번 조사 구간만 남긴 글이면, 남은 문장은 이미 이 조사의 설명이다(lib/surveys.mjs).
  if (isolated) return sentences.filter(s => s.text.trim());
  const cue = /응답률|표본\s*오차|신뢰\s*수준|대상으로|조사\s*방법|조사는|실시(?:했|하였|됐|되었)|진행(?:했|하였|됐|되었)|의뢰(?:로|해|하여|를)/;
  const ownParagraphs = new Set();
  for (const s of sentences) {
    if (cue.test(s.text) || (agencyCore && squeeze(s.text).includes(agencyCore))) ownParagraphs.add(s.paragraph);
  }
  return sentences.filter(s => ownParagraphs.has(s.paragraph));
}

function firstMatch(sentences, re) {
  for (const s of sentences) {
    const m = s.text.match(re);
    if (m) return { start: s.start + m.index, end: s.start + m.index + m[0].length, quote: m[0], sentence: s };
  }
  return null;
}

// "전국 만 18세 이상 남녀 1002명을 대상으로" 같은 대상 구절
// 연령 뒤 40자 안에 "명"·"대상"이 있어야 대상 구절로 본다("60세 이상에서는 …" 같은 결과 문장 배제).
const TARGET_PHRASE = /((?:(?<![가-힣\d~])[가-힣]{2,10}\s+){0,3}?)(?:에\s*)?(?:거주(?:하는)?\s*)?(만\s*\d{2}\s*세\s*이상|\d{2}\s*세\s*이상|성인|유권자)(\s*(?:남녀|남·여|남여|성인|유권자|주민|국민))?[^.\n]{0,40}?(?:대상|상대|명)/;
function articleTarget(sentences) {
  let first = null;
  for (const s of sentences) {
    const m = s.text.match(TARGET_PHRASE);
    if (!m) continue;
    const start = s.start + m.index;
    const quote = m[0].replace(/\s*[\d,]+\s*명[\s\S]*$/, "").trim();
    const lead = m[1] || "";
    const age = m[2].match(/(\d{2})/);
    const found = { start, end: start + quote.length, quote, lead, age: age ? Number(age[1]) : null, sentence: s };
    // 앞 문장은 "서대문구 갑 유권자 500명"(연령 없음), 끝 조사 개요에 "서대문구 갑 선거구 거주 만 18세 이상 남녀"(2026-12-14 미디어트리뷴 17406)면
    // 연령까지 적힌 구절을 쓴다.
    if (found.age) return found;
    first ||= found;
  }
  return first;
}
// 지역 표기 비교: "서울특별시 서대문구 갑 지역" ↔ 기사 "서울 서대문구 갑 선거구"(2026-12-14). 특별시·광역시 같은 끝말과 '지역·선거구'를 빼고 본다.
const areaKey = x => squeeze(x).replace(/특별자치시|특별자치도|특별시|광역시/g, "").replace(/(?:지역|선거구역|선거구)(?:에)?/g, "").replace(/에$/, "");

function regionInText(segment, reg) {
  const compact = squeeze(segment);
  if (reg.nationwide) return /전국/.test(segment) ? "same" : SIDO.some(([, re]) => re.test(segment)) ? "conflict" : "absent";
  if (reg.parts.length && reg.parts.every(p => compact.includes(p))) return "same";
  if (/전국/.test(segment)) return "conflict";
  const other = SIDO.filter(([name, re]) => re.test(segment) && !reg.sido.includes(name));
  if (other.length && !reg.parts.some(p => compact.includes(p))) return "conflict";
  return "absent";
}

const quoteOf = (text, start, end) => ({ start, end, quote: text.slice(start, end) });

// ---------------------------------------------------------------- 항목별 대조
// 반환: { status, detail, article, pdfQuote } — pdfQuote는 등록현황에서 찾을 구절(review.mjs가 위치를 찾는다)

export function checkRegion(text, reg, agencyCore, isolated = false) {
  if (!reg?.region) return null;
  const region = reg.region;
  const sentences = ownSentences(text, agencyCore, isolated);
  const target = articleTarget(sentences);
  const pdfQuote = `조사지역 ${region.raw}`;
  if (target) {
    // 대상 구절 바로 앞 지역(예: "전국 만 18세", "서울 거주 만 18세")
    const lead = text.slice(Math.max(target.sentence.start, target.start - 20), target.start + target.quote.length);
    const where = regionInText(target.lead || lead, region);
    const leadAt = target.lead ? target.start : Math.max(target.sentence.start, target.start - 20);
    if (where === "same") {
      const word = region.nationwide ? "전국" : region.parts.find(p => text.slice(leadAt).startsWith(p)) || region.parts[0];
      const at = text.indexOf(word.slice(0, 2), leadAt);
      const anchor = at >= 0 && at < target.end ? quoteOf(text, at, at + (region.nationwide ? 2 : word.length)) : quoteOf(text, target.start, target.end);
      return { status: "충족·일치", article: anchor, pdfQuote, detail: `기사 조사대상 구절의 지역('${anchor.quote}')이 등록현황 조사지역 '${region.raw}'${wa(region.raw)} 같습니다.` };
    }
    if (where === "conflict") {
      return { status: "내용 불일치", article: quoteOf(text, target.start, target.end), pdfQuote,
        detail: `기사 조사대상 구절 '${target.quote}'의 지역이 등록현황 조사지역 '${region.raw}'${wa(region.raw)} 다릅니다.` };
    }
  }
  // 대상 구절에 지역이 없으면, 이 조사 설명 문장에서 등록 지역을 찾는다(찾으면 초록, 충돌은 단정하지 않음).
  const words = region.nationwide ? ["전국"] : region.parts;
  for (const s of sentences) {
    if (words.every(w => squeeze(s.text).includes(w))) {
      const at = s.text.indexOf(words[0].slice(0, 2));
      if (at >= 0) {
        const anchor = quoteOf(text, s.start + at, s.start + at + words[0].length);
        return { status: "충족·일치", article: anchor, pdfQuote, detail: `조사 설명 문장의 '${anchor.quote}'${iga(anchor.quote)} 등록현황 조사지역 '${region.raw}'${wa(region.raw)} 같습니다.` };
      }
    }
  }
  return { status: null, article: null, pdfQuote, detail: `등록현황 조사지역은 '${region.raw}'입니다. 기사의 조사 설명 문장에서 이 지역을 찾지 못했습니다. 직접 확인하세요.` };
}

export function checkTarget(text, reg, agencyCore, isolated = false) {
  if (!reg?.target) return null;
  const t = reg.target;
  const pdfQuote = `조사대상 ${t.raw}`;
  const target = articleTarget(ownSentences(text, agencyCore, isolated));
  if (!target) return { status: null, article: null, pdfQuote, detail: `등록현황 조사대상은 '${t.raw}'입니다. 기사에서 조사대상 구절을 찾지 못했습니다.` };
  const anchor = quoteOf(text, target.start, target.end);
  if (t.age && target.age && t.age !== target.age) {
    return { status: "내용 불일치", article: anchor, pdfQuote, detail: `기사 조사대상 '${target.quote}'(${target.age}세 이상)이 등록현황 '${t.raw}'(${t.age}세 이상)와 다릅니다.` };
  }
  const notes = [];
  if (!t.age || !target.age) notes.push(t.age ? "기사에 연령 기준이 없습니다" : "등록현황 연령 기준을 읽지 못했습니다");
  if (t.extra && !squeeze(target.sentence.text).includes(squeeze(t.extra)) && !areaKey(target.sentence.text).includes(areaKey(t.extra))) notes.push(`등록 조사대상의 '${t.extra}'${iga(t.extra)} 기사 구절에 없습니다`);
  if (reg.region && regionInText(target.lead || text.slice(Math.max(target.sentence.start, target.start - 20), target.end), reg.region) === "conflict") notes.push("지역이 다릅니다(③ 조사지역 참고)");
  if (notes.length) return { status: null, article: anchor, pdfQuote, detail: `기사 '${target.quote}' ↔ 등록현황 '${t.raw}': ${notes.join(", ")}. 직접 확인하세요.` };
  return { status: "충족·일치", article: anchor, pdfQuote, detail: `기사 조사대상 '${target.quote}'${iga(target.quote)} 등록현황 '${t.raw}'${wa(t.raw)} 같습니다.` };
}

const ARTICLE_METHOD = new RegExp(MODES.map(([, re]) => re.source).join("|"), "i");
export function checkMethod(text, reg, agencyCore, isolated = false) {
  if (!reg?.method || !reg.method.modes.size) return null;
  const m = reg.method;
  const registered = `${[...m.channels].join("·")} ${[...m.modes].join("·")}`.trim();
  const pdfQuote = m.raw.match(/(?:유선|무선)\s*(?:ARS|전화면접|[가-힣]+)/)?.[0] || "조사방법";
  // "한국갤럽의 지지율 변동 폭이 ARS 여론조사보다 크지 않다"(2026-12-14 허프포스트 17400)처럼 다른 방식과 견주는 말은 이 조사의 방법이 아니다.
  const COMPARED = /^\s*(?:방식의?\s*)?(?:여론\s*)?(?:조사)?\s*(?:들)?\s*(?:보다|에\s*비해|와\s*달리|과\s*달리|와\s*비교|과\s*비교|처럼|만큼)/;
  const describes = s => [...s.text.matchAll(new RegExp(ARTICLE_METHOD.source, "gi"))].some(h => !COMPARED.test(s.text.slice(h.index + h[0].length, h.index + h[0].length + 16)));
  const sentences = ownSentences(text, agencyCore, isolated).filter(s => ARTICLE_METHOD.test(s.text) && describes(s));
  if (!sentences.length) {
    const anywhere = text.match(ARTICLE_METHOD);
    // "(무선 RDD 100%·응답률 4.2%·…)"(2026-12-21 담당자 17412 에너지경제: "무선 유선 RDD 이런 거 나와 있으면 조사방법이 나온 거야"):
    // 이 조사 설명에 전화 종류·추출 방법이 적혀 있으면 빠진 것(누락 의심)이 아니다. 등록 방법(ARS·전화면접)과 같은지는 몰라 회색으로 둔다.
    const PHONE = /(?:무선|유선|휴대\s*전화)[^.\n]{0,12}?(?:RDD|가상\s*번호|\d+\s*%)/i;
    const phone = anywhere ? null : ownSentences(text, agencyCore, isolated).map(x => ({ x, m: PHONE.exec(x.text) })).find(p => p.m);
    if (phone) {
      const at = phone.x.start + phone.m.index;
      return { status: null, article: quoteOf(text, at, at + phone.m[0].length), pdfQuote,
        detail: `기사에 '${phone.m[0].replace(/\s+/g, " ")}'(전화 종류·추출 방법)이 적혀 있습니다. 등록현황 조사방법은 '${registered}'입니다. 조사방법이 기재됐다고 볼지 직접 판단하세요.` };
    }
    return { status: null, article: anywhere ? quoteOf(text, anywhere.index, anywhere.index + anywhere[0].length) : null, pdfQuote, missing: !anywhere,
      detail: anywhere ? `조사방법 표현('${anywhere[0]}')이 있지만 이 조사를 설명하는 문장인지 확인하지 못했습니다. 등록현황은 '${registered}'입니다.`
        : `기사에서 조사방법(ARS·자동응답·전화면접 등)을 찾지 못했습니다. 등록현황은 '${registered}'입니다.` };
  }
  const s = sentences[0];
  const modes = new Set(MODES.filter(([, re]) => re.test(s.text)).map(([x]) => x));
  // "전화면접조사"의 "면접조사"를 대면면접으로 잘못 세지 않도록 — 대면 표현은 명시적일 때만.
  const hit = s.text.match(ARTICLE_METHOD);
  const anchor = quoteOf(text, s.start + hit.index, s.start + hit.index + hit[0].length);
  const channels = new Set();
  if (/유\s*[·ㆍ]?\s*무선|유무선/.test(s.text)) { channels.add("유선"); channels.add("무선"); }
  else {
    if (/무선|휴대\s*전화|휴대폰/.test(s.text)) channels.add("무선");
    if (/유선|집\s*전화/.test(s.text)) channels.add("유선");
  }
  const said = `${[...channels].join("·")} ${[...modes].join("·")}`.trim();
  const overlap = [...modes].filter(x => m.modes.has(x));
  const channelConflict = channels.size && m.channels.size && ![...channels].some(c => m.channels.has(c));
  if (!overlap.length || channelConflict) {
    return { status: "내용 불일치", article: anchor, pdfQuote, detail: `기사 조사방법 '${said}'${iga(said)} 등록현황 '${registered}'${wa(registered)} 다릅니다.` };
  }
  const missingModes = [...m.modes].filter(x => !modes.has(x));
  const extraModes = [...modes].filter(x => !m.modes.has(x));
  const extraChannels = [...channels].filter(c => !m.channels.has(c));
  if (missingModes.length || extraModes.length || extraChannels.length) {
    return { status: null, article: anchor, pdfQuote,
      detail: `기사 '${said}' ↔ 등록현황 '${registered}': ${[missingModes.length && `${missingModes.join("·")} 미기재`, extraModes.length && `${extraModes.join("·")}는 등록되지 않은 방법`, extraChannels.length && `${extraChannels.join("·")}는 등록되지 않음`].filter(Boolean).join(", ")}. 직접 확인하세요.` };
  }
  return { status: "충족·일치", article: anchor, pdfQuote, detail: `기사 조사방법 '${said}'${iga(said)} 등록현황 '${registered}'${wa(registered)} 같습니다.` };
}

const ARTICLE_FRAME = new RegExp(FRAMES.map(([, re]) => re.source).join("|"), "i");
export function checkSampling(text, reg, agencyCore, isolated = false) {
  if (!reg?.sampling || !reg.sampling.frames.size) return null;
  const frames = reg.sampling.frames;
  const registered = [...frames].join("·");
  const pdfQuote = reg.sampling.raw.match(/추출틀\s*\S+/)?.[0] || "피조사자 선정방법";
  const own = ownSentences(text, agencyCore, isolated);
  const hit = firstMatch(own, ARTICLE_FRAME);
  if (!hit) {
    return { status: null, article: null, pdfQuote, missing: !ARTICLE_FRAME.test(text),
      detail: `등록현황 피조사자 선정방법(추출틀)은 '${registered}'입니다. 기사의 조사 설명 문장에서 RDD·가상번호 등을 찾지 못했습니다.` };
  }
  // 기사도 "무선은 가상번호…", "유선은 RDD…"처럼 방법마다 다른 문장에 적곤 한다 — 이 조사 설명 문장 전체에서 모은다.
  const said = new Set(FRAMES.filter(([, re]) => own.some(s => ARTICLE_FRAME.test(s.text) && re.test(s.text))).map(([f]) => f));
  const overlap = [...said].filter(f => frames.has(f));
  const anchor = { start: hit.start, end: hit.end, quote: hit.quote };
  if (!overlap.length) return { status: "내용 불일치", article: anchor, pdfQuote, detail: `기사 '${[...said].join("·")}'${iga([...said].join("·"))} 등록현황 추출틀 '${registered}'${wa(registered)} 다릅니다.` };
  const missing = [...frames].filter(f => !said.has(f)), extra = [...said].filter(f => !frames.has(f));
  if (missing.length || extra.length) return { status: null, article: anchor, pdfQuote,
    detail: `기사 '${[...said].join("·")}' ↔ 등록현황 '${registered}': 일부만 일치합니다. 직접 확인하세요.` };
  return { status: "충족·일치", article: anchor, pdfQuote, detail: `기사 '${hit.quote}'${iga(hit.quote)} 등록현황 추출틀 '${registered}'${wa(registered)} 같습니다.` };
}

// ---------------------------------------------------------------- ⑪ 질문내용
// 기사는 질문을 풀어 쓰는 게 보통이라(2026-11-19 사용자 확인) 빨강·누락 판정은 하지 않는다.
// 기사가 결과를 보도한 표마다 질문지의 해당 문항을 찾고, 기사에 그 문항 문구가 그대로(띄어쓰기 무시)
// 인용됐으면 초록. 하나라도 문구를 못 찾으면 회색으로 두고 어느 문항인지 알려준다.

export function parseQuestions(questionnaire) {
  const out = [];
  for (const page of questionnaire?.pages || []) {
    if (page.method === "extraction_failed") continue;
    const t = page.text;
    const heads = [...t.matchAll(/(?:\[\s*([^\]\n]{2,40}?)\s*\]\s*)?\b(S?Q\s*\d{1,2})\s*[.)]\s*(?:\[\s*([^\]\n]{2,40}?)\s*\])?/g)];
    heads.forEach((h, i) => {
      if (/^S/.test(h[2])) return; // 선별 문항(SQ)은 결과 보도 대상이 아님
      const bodyStart = h.index + h[0].length;
      const bodyEnd = i + 1 < heads.length ? heads[i + 1].index : t.length;
      const body = t.slice(bodyStart, bodyEnd);
      const q = body.match(/^[\s\S]{4,300}?[?？]/);
      out.push({ number: h[2].replace(/\s/g, ""), topic: (h[3] || h[1] || "").trim(), question: (q ? q[0] : body.slice(0, 120)).replace(/\s+/g, " ").trim(),
        page: page.number, method: page.method, page_ref: page });
    });
  }
  return out;
}

const GENERIC_QUESTION = /^(?:선생님께서는?|선생님은|귀하께서는?|귀하는|그렇다면|다음\s*중)\s*/;
function questionQuote(text, question) {
  // 기사 속 따옴표 구절 중 문항 문구 안에 그대로 들어 있는 것(8자 이상)
  const q = squeeze(question.question.replace(GENERIC_QUESTION, ""));
  for (const m of text.matchAll(/[‘'“"「『]([^’'”"」』\n]{6,80})[’'”"」』]/g)) {
    const inner = squeeze(m[1]);
    if (inner.length >= 8 && q.includes(inner.replace(/(?:은|는|이|가|을|를)$/, ""))) {
      const start = m.index + 1;
      return { start, end: start + m[1].length, quote: m[1] };
    }
  }
  // 따옴표 없이 문항 문구를 15자 이상 그대로 옮긴 경우
  const { str, map } = (() => { let s = "", mp = []; for (let i = 0; i < text.length; i++) if (!/[\s·ㆍ・,]/.test(text[i])) { s += text[i]; mp.push(i); } return { str: s, map: mp }; })();
  for (let len = Math.min(q.length, 40); len >= 15; len--) {
    for (let i = 0; i + len <= q.length; i++) {
      const at = str.indexOf(q.slice(i, i + len));
      if (at >= 0) return { start: map[at], end: map[at + len - 1] + 1, quote: text.slice(map[at], map[at + len - 1] + 1) };
    }
  }
  return null;
}

export function checkQuestions(text, questionnaire, publishedTables) {
  const questions = parseQuestions(questionnaire);
  if (!questions.length) return null;
  const titles = [...new Set(publishedTables.filter(Boolean))];
  const matched = [];
  for (const title of titles) {
    const key = squeeze(title);
    let q = questions.find(x => x.topic && (squeeze(x.topic) === key || squeeze(x.topic).includes(key) || key.includes(squeeze(x.topic))));
    if (!q) {
      // 결과표 "범여권 대선후보 적합도" ↔ 질문지 "[범여권 성향 대선후보 적합도]"처럼 단어가 하나 더 낀 경우:
      // 결과표 제목의 단어가 모두 들어 있는 문항 중 가장 짧은 것(2026-11-21, 17368 Q4·Q5)
      const words = String(title).split(/\s+/).map(squeeze).filter(Boolean);
      const hits = questions.filter(x => x.topic && words.length >= 2 && words.every(w => squeeze(x.topic).includes(w)));
      q = hits.sort((a, b) => squeeze(a.topic).length - squeeze(b.topic).length)[0] || null;
    }
    matched.push({ title, question: q || null });
  }
  if (!matched.length) return { status: null, article: null, question: null,
    detail: "기사 수치가 연결된 결과표가 없어 어느 문항을 보도했는지 확정하지 못했습니다. 질문지와 직접 대조하세요." };
  const checks = matched.map(m => ({ ...m, quote: m.question ? questionQuote(text, m.question) : null }));
  const first = checks.find(c => c.question);
  const lacking = checks.filter(c => !c.quote);
  const name = c => c.question ? `${c.question.number} ${c.question.topic}` : `'${c.title}'(질문지에서 문항을 찾지 못함)`;
  if (!lacking.length) {
    const c = checks[0];
    return { status: "충족·일치", article: c.quote, question: c.question,
      detail: `기사가 보도한 문항(${checks.map(name).join(", ")})의 질문 문구가 기사에 있습니다: '${c.quote.quote}' ↔ 질문지 '${c.question.question}'.` };
  }
  const found = checks.filter(c => c.quote);
  return { status: null, article: found[0]?.quote || null, question: (lacking.find(c => c.question) || first)?.question || null,
    detail: `기사가 결과를 보도한 문항: ${checks.map(name).join(", ")}. ${lacking.map(name).join(", ")}의 질문 문구를 기사에서 그대로 찾지 못했습니다(풀어 쓴 표현일 수 있음). 질문지 원문과 직접 대조하세요.` };
}
