// 기사 수치 ↔ PDF 수치 대조 (초록 = 일치, 빨강 = 다름, 회색 = 자동 대조 불가).
//
// 2026-11-21 재작성. 원칙:
// - 빨강(수치 불일치)은 "어느 칸과 비교해야 하는지"를 확신할 때만 쓴다. 연결이 불확실하면
//   절대 빨강으로 단정하지 않고 회색(추가 확인 필요)으로 둔다 — 담당자에게 거짓 경보를 주는
//   것이 가장 큰 해악이기 때문이다.
// - 초록(충족·일치)은 연결한 칸의 값이 반올림 범위 안에서 같을 때만 쓴다.
// - 연결은 문장 단위로 한다: 숫자 바로 앞의 열 이름(정당명 등) + 같은 문장 안에서 가장
//   가까운 행 이름(남성·40대·서울·진보층 등). 행 이름이 없으면 같은 문단의 바로 앞 문장에서
//   이어받고, 그것도 없으면 합계(전체) 행으로 본다.
// - 응답률·표본오차·신뢰수준·무선 비율·표본 크기 같은 조사방법 수치는 결과표가 아니라
//   등록현황(_1.pdf)과 비교한다.
import { articleGridCells } from "./articlegrid.mjs";
import { displayedDecimals, extractNumbersFromText, matchesDisplayedValue } from "../../engine/rules.mjs";
import { ownPollNames, pollScope } from "./pollscope.mjs";

export const TOTAL_ROW_LABELS = ["전체", "합계", "계", "총계", "Total", "TOTAL"];
// 2026-11-25 사용자 정정: "±4 이상 차이만 빨강"은 조사완료 응답자 특성 규칙이지 기사 대조 규칙이 아니다.
// 기사 숫자와 PDF 숫자는 완벽히 일치해야 한다. 반올림 표기 차이만 허용하고, 칸을 확신하면 1 차이도 빨강이다.

const SKIP_CHAR = /[\s·・ㆍ/]/;
const DASH_CHAR = /[～∼〜–—\-]/; // "18∼29세"(연합뉴스)처럼 물결표 모양이 다른 글자도 같은 범위 표시다

// "공직자 인사(人事)"·"무당(無黨)층"처럼 한글 낱말 뒤에 괄호로 덧붙인 한자 풀이는 이름 비교 때 없는 글자로 본다(2026-12-22 담당자:
// 한 문장에서 '대북 25%:50%'는 맞는데 '공직자 인사(人事) 21%:53%'만 못 읽던 원인).
const HANJA_GLOSS = /(?<=[가-힣])\([\u4e00-\u9fff]{1,6}\)/g;
function glossMask(text) {
  const mask = new Uint8Array(text.length);
  for (const m of text.matchAll(HANJA_GLOSS)) mask.fill(1, m.index, m.index + m[0].length);
  return mask;
}

// 호환용 한자(U+F900~FAFF: 겉모양은 같지만 번호가 다른 '李' 등)를 보통 한자로(2026-12-29 담당자 의견 17427 충청일보 "李지지율 34.2%" 회색:
// 기사의 李가 U+F9E1이라 '李 지지율' 규칙이 못 알아봄). 한 글자가 한 글자로 바뀔 때만 바꿔 글자 위치는 그대로다.
export function unifyCompatChars(text) {
  return String(text ?? "").replace(/[\uF900-\uFAFF]/g, ch => { const n = ch.normalize("NFKC"); return n.length === 1 ? n : ch; });
}

export function squeeze(value) {
  const text = String(value ?? "");
  const mask = text.includes("(") ? glossMask(text) : null;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (SKIP_CHAR.test(ch) || mask?.[i]) continue;
    out += DASH_CHAR.test(ch) ? "~" : ch;
  }
  return out;
}

function compactMap(text) {
  let str = "";
  const map = [];
  const mask = glossMask(text);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (SKIP_CHAR.test(ch) || mask[i]) continue;
    str += DASH_CHAR.test(ch) ? "~" : ch;
    map.push(i);
  }
  return { str, map };
}

function toCompact(map, original) {
  let lo = 0, hi = map.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (map[mid] < original) lo = mid + 1; else hi = mid;
  }
  return lo;
}

export function segments(text) {
  const sentences = [];
  let paragraph = -1;
  for (const p of text.matchAll(/[^\n]+/g)) {
    if (!p[0].trim()) continue;
    paragraph++;
    const pEnd = p.index + p[0].length;
    let start = p.index;
    // 소수점(44.7)은 뒤에 숫자가 오므로 문장 끝으로 오인하지 않는다.
    // "…높았다.조국혁신당은 4%"(2026-12-14 경북매일 17400)처럼 마침표 뒤에 띄어쓰기 없이 다음 문장이 붙어도 '다.'·'요.' 뒤 한글이면 끝이다.
    for (const b of p[0].matchAll(/[.!?](?=\s|$)|(?<=[다요])\.(?=[가-힣])/g)) {
      const end = p.index + b.index + 1;
      sentences.push({ start, end, paragraph });
      start = end;
    }
    if (start < pEnd && text.slice(start, pEnd).trim()) sentences.push({ start, end: pEnd, paragraph });
  }
  return sentences;
}

// ---------------------------------------------------------------- 열(column) 표현

const COLUMN_ALIASES = {
  더불어민주당: ["민주당", "더민주"],
  국민의힘: ["국힘"],
  // "민주 32.7% 국힘 50.7% 혁신 9.1%"(여론조사꽃 기사 줄임 나열, 2026-12-30 회색 정리)
  조국혁신당: ["혁신당", "조국당", "혁신"],
  개혁신당: ["개혁"],
  높다: ["긍정전망", "긍정적전망"],
  낮다: ["부정전망", "부정적전망", "회의적"],
  불신: ["신뢰하지않", "신뢰안함", "신뢰안해", "신뢰하지아니"],
  기타정당: ["기타당", "그외정당", "그밖의정당"],
};

// '전반적으로 잘못한다'(갤럽 평가 이유 항목, 2026-11-27)의 뒷부분 '잘못한다'도 줄임말이 아니라 부정 평가 전체를 가리킨다.
const STRENGTH_PREFIX = /^(?:매우|대체로|다소|약간|전혀|별로|조금|아주|정말|어느정도|그다지|비교적|전반적으로)/;

// 무당층(2026-12-02 리서치뷰 17388·여론조사꽃 17385): 결과표에 따라 '없음'만, '없음/모름'(합친 칸), '없음'+'모름'(따로 있는 두 칸) 중
// 어느 것일 수도 있다. 기사 값과 같은 쪽이 있으면 초록이고, 하나도 같지 않으면 회색이다(빨강 금지, partylessOptions).
// "특정 정당을 지지하지 않는 유권자가 38%"(2026-12-04 갤럽 기사 3건)도 무당층이다.
// "진보당 1%, 태도유보 34%"(2026-12-30 아시아경제 17424: 없다 33+모름/무응답 1)의 '태도유보'도 정당 지지도에선 무당층이다.
const PARTYLESS_FORMS = ["지지정당이없", "지지하는정당이없", "지지정당없", "무당층", "무당파", "정당을지지하지않", "태도유보"];
const PARTYLESS_COMBINED = /없.*(?:모름|무응답)|(?:모름|무응답).*없/;
// 케이스탯 양식 '지지하는정당이없다'·'모름/무응답'(2026-12-30 17424 NBS)도 같은 두 칸이다.
export const PARTYLESS_NONE = /^(?:지지(?:하는)?정당(?:이|은)?)?없(?:음|다)$/;
const PARTYLESS_UNKNOWN = /^(?:잘)?(?:모름|모르겠(?:다|음)?)(?:[/·,]?무응답)?$|^무응답$/;
export function partylessOptions(rowCells) {
  // 여론조사꽃처럼 표가 두 쪽에 이어지면 '전체' 행이 쪽마다 같은 값으로 반복된다. 같은 칸·같은 값은 하나로 본다.
  const once = list => list.filter((c, i) => list.findIndex(o => o.column === c.column && o.value === c.value) === i);
  const none = once(rowCells.filter(c => PARTYLESS_NONE.test(c.column)));
  const unknown = once(rowCells.filter(c => PARTYLESS_UNKNOWN.test(c.column)));
  const options = [...none, ...rowCells.filter(c => PARTYLESS_COMBINED.test(c.column) || /^★?무당/.test(c.column))];
  if (none.length === 1 && unknown.length === 1 && !options.some(c => PARTYLESS_COMBINED.test(c.column))) {
    const [a, b] = [none[0], unknown[0]];
    const places = Math.max(...[a.raw, b.raw].map(r => (String(r).replace(/%$/, "").split(".")[1] || "").length));
    options.push({ ...a, value: Number((a.value + b.value).toFixed(places)), raw: `${String(a.raw).replace(/%$/, "")}+${String(b.raw).replace(/%$/, "")}`,
      column_label: `${a.column_label || a.column}+${b.column_label || b.column}`, partylessSum: true });
  }
  return options;
}

// 두 낱말을 이은 이름의 다른 표기(2026-12-22 담당자 "한 문장에 하나는 읽고 하나는 못 읽어"): 표 '경제/민생' ↔ 기사 "경제와 민생",
// 표 '공직인사' ↔ 기사 "공직자 인사". 빗금으로 나눈 두 낱말은 와·과·및으로 이은 말, 빗금 없는 4~8글자 이름은 가운데(앞뒤 2글자 이상)에
// '자·와·과·및·의' 한 글자가 끼어든 말까지 같은 이름으로 본다. 이름 전체가 그대로 나와야 하므로 낱말 하나만 맞는 일은 없다.
export function joinForms(name) {
  const out = new Set();
  const plain = String(name || "").replace(/\s+/g, "");
  const parts = plain.split("/");
  if (parts.length === 2 && parts.every(p => /^[가-힣]{2,6}$/.test(p))) for (const glue of ["", "와", "과", "및"]) out.add(parts[0] + glue + parts[1]);
  if (/^[가-힣]{4,8}$/.test(plain)) for (let i = 2; i <= plain.length - 2; i++) for (const glue of ["자", "와", "과", "및", "의"]) out.add(plain.slice(0, i) + glue + plain.slice(i));
  return [...out];
}

export function columnForms(column) {
  const base = column.replace(/\(.*?\)/g, "").replace(/[+]/g, "");
  const forms = new Set([column, base]);
  const responseLabel = column.replace(/[()+]/g, "");
  const unknown = /^(?:잘)?(?:모름|모르겠(?:다|음)?)$/;
  const noResponse = /^(?:무응답|응답없음|답변없음)$/;
  const combined = /^(?:(?:잘)?(?:모름|모르겠다)(?:및)?무응답|무응답(?:및)?(?:잘)?(?:모름|모르겠다))$/.test(responseLabel);
  const hasUnknown = unknown.test(base) || unknown.test(responseLabel) || combined;
  const hasNoResponse = noResponse.test(base) || noResponse.test(responseLabel) || combined;
  if (hasUnknown) ["모름", "모르겠다", "잘모름", "잘모르겠다"].forEach(form => forms.add(form));
  if (hasNoResponse) ["무응답", "응답없음", "답변없음"].forEach(form => forms.add(form));
  if (hasUnknown || hasNoResponse) return [...forms].filter(form => form.length >= 2);
  // "좋아질것이다"·"잘하는편이다" 칸 ↔ 기사 "좋아질 것이라는 응답"·"잘하는 편이라는 응답"(2026-12-30 회색 정리): 끝의 '이다'를 뗀 줄기도 이름이다.
  // 줄기가 '것'·'편'·'수'로 끝나고 네 글자 이상일 때만(짧은 줄기는 엉뚱한 낱말과 겹침).
  const nounStem = base.match(/^([가-힣]{3,}(?:것|편|수))이다$/)?.[1];
  if (nounStem) forms.add(nounStem);
  // 평가 문항의 '모름/기타' 칸 ↔ 기사 "무응답은 2.8%"(2026-12-05 리서치뷰). '없음/모름'(정당 문항)에는 붙이지 않는다.
  if (/^모름\/?기타$|^기타\/?모름$/.test(column)) ["무응답", "모름"].forEach(form => forms.add(form));
  // 이유 표 '도덕성문제/본인재판회피' ↔ 기사 "도덕성 문제(16%)": 빗금으로 나눈 부분(4글자 이상)도 그 칸 이름이다.
  if (column.includes("/")) for (const part of column.split("/")) if (part.length >= 4) forms.add(part);
  if (base === "무당층") forms.add("무당(無黨)층");
  for (const form of joinForms(base)) forms.add(form);
  // 조원씨앤아이 '비적합(합)' ↔ 기사 "부적합 75.8%"(2026-12-17 17409): 부정 접두어(비·부·불)만 다른 같은 말.
  const negated = base.match(/^[비부불](적합|적절|타당|공정|호감)$/)?.[1];
  if (negated) ["비", "부", "불"].forEach(p => forms.add(p + negated));
  for (const alias of COLUMN_ALIASES[base] || []) forms.add(alias);
  if (base === "더불어민주당") forms.add("민주");
  // 총선 가상 투표 표 '조국혁신당후보'·'더불어민주당후보' ↔ 기사 "조국혁신당 9.1%"·"민주당 32.1%"(2026-12-30 담당자 17426·17427):
  // 정당 이름 뒤에 '후보'만 붙은 칸은 그 정당 이름(줄임말 포함)으로도 부른다. 같은 이름 칸이 있는 다른 표(정당지지도)와 겹치면
  // 표 고르기(문맥·앞 문장 표)와 '다른 표 같은 값' 의심이 정한다.
  const partyCandidate = base.match(/^([가-힣]{1,}당|국민의힘)후보자?$/)?.[1];
  if (partyCandidate) for (const form of columnForms(partyCandidate)) forms.add(form);
  // '그외 다른 정당'·'이외 다른 인물' ↔ 기사 "기타 정당은 2.2%"·"기타 인물은 2.3%"(2026-12-05)
  const other = base.match(/^(?:그외|이외)(?:다른)?(정당|인물)$/)?.[1];
  if (other) [`그외${other}`, `그외다른${other}`, `이외${other}`, `이외다른${other}`, `기타${other}`].forEach(form => forms.add(form));
  if (/^(?:두)?방향에큰차이없[음다]$/.test(base)) ["큰차이가없", "큰차이없"].forEach(form => forms.add(form));
  // "더불어민주당"을 "민주당"으로 줄여 쓰는 것처럼 뒷부분(3글자 이상)만 쓰는 경우.
  // 단, "매우잘못한다"의 뒷부분 "잘못한다"는 줄임말이 아니라 더 넓은 다른 응답(부정 평가 전체)이다(2026-11-23 거짓 빨강).
  // "정년을60세로유지해야한다"의 뒷부분 "해야한다"·"야한다"는 어떤 문장에나 오는 끝말이라 칸 이름이 아니다(2026-12-13 연합인포맥스
  // "우선시해야 한다고 보는지 묻자 유권자의 73%가"를 이 칸과 비교해 거짓 빨강).
  if (base.length >= 4 && !STRENGTH_PREFIX.test(base)) for (let len = base.length - 1; len >= 3; len--) {
    const tail = base.slice(base.length - len);
    if (!/^(?:[가-힣]?(?:해야|어야|아야|여야)|야)(?:한다|하다|된다)$/.test(tail)) forms.add(tail);
  }
  if (/없/.test(base)) ["없음", "없다"].forEach(f => forms.add(f));
  // 결과표 "내란 아니다" ↔ 기사 "'내란이 아니다'"(2026-11-27 갤럽 17380): 표는 조사(이/가)를 빼고 적는다.
  const notStem = base.match(/^(.+[가-힣])아니다$/)?.[1];
  if (notStem && notStem.length >= 2) [`${notStem}이아니다`, `${notStem}가아니다`].forEach(f => forms.add(f));
  // "무당층"·"지지 정당이 없다"는 정당 지지 문항의 '없음'만 가리킨다("적합 후보 없음"에 붙이면 엉뚱한 표와 비교, 2026-11-22 17361)
  if (/없/.test(base) && (/정당|지지/.test(base) || base === "없음" || PARTYLESS_COMBINED.test(base))) PARTYLESS_FORMS.forEach(f => forms.add(f));
  if (/평가$/.test(base) && base.length > 3) forms.add(base.replace(/평가$/, ""));
  // 결과표 "적합하지않다" ↔ 기사 "'부적합' 54%"(2026-12-13 갤럽 17400). 이 표현이 없으면 '부적합' 속 '적합'이 '적합하다' 칸으로
  // 잡혀 거짓 빨강이었다. 한자말 두 글자 줄기에만 '부·불'을 붙인다(부적합·부적절·불필요·불공정 등).
  const notStem2 = base.match(/^([가-힣]{2})하지않(?:다|음|는다)$/)?.[1];
  if (notStem2) [`부${notStem2}`, `불${notStem2}`].forEach(f => forms.add(f));
  // 결과표 "매우찬성하다" ↔ 기사 "매우 찬성한다"(2026-11-22 17361 — 표 표기 차이 때문에 '찬성한다' 합계 칸과 비교)
  if (/(?:한다|하다)$/.test(base) && base.length >= 4) { const stem = base.slice(0, -2); forms.add(stem + "한다"); forms.add(stem + "하다"); if (stem.length >= 2) forms.add(stem); }
  // 평가 문항 보기: "매우잘함"·"매우잘하고있음" ↔ 기사 "'매우 잘하고 있다'"·"'매우 잘함'" (2026-11-21)
  const stem = base.match(/^(.*잘(?:못)?)(?:함|하고있음|하고있다|한다)$/)?.[1];
  if (stem && stem.length >= 2) for (const tail of ["함", "하고있", "한다"]) forms.add(stem + tail);
  // 한길리서치 보기 '아주 잘하고 있다' ↔ 기사 "'매우 잘하고 있다'는 25.4%"(2026-12-23 17420): 강도 말 '아주'와 '매우'는 같은 말이다.
  for (const form of [...forms]) { const swap = form.match(/^(아주|매우)(.{2,})$/); if (swap) forms.add((swap[1] === "아주" ? "매우" : "아주") + swap[2]); }
  const out = [...forms].filter(f => f.length >= 2);
  // 제목·요약에서 사람 이름을 한자 성 한 글자로 줄여 쓴다("吳 17.8% 金 14.1% 韓 13.1%", 2026-11-22 뉴스핌).
  // 같은 표에 성이 같은 사람이 둘 이상이면 prepareTable에서 이 표현은 빠진다(한 칸만 가리킬 때만 사용).
  if (/^[가-힣]{3}$/.test(base) && !/(?:당|다|음|름|층|함|임|요)$/.test(base)) for (const h of HANJA_SURNAMES[base[0]] || []) out.push(h);
  // 제목의 "與 32.2%"(여당 = 지금은 더불어민주당, 2026-12-08 디지털타임스). 한 글자 한자라 맞을 때만 초록(columnVia "hanja").
  if (base === "더불어민주당") out.push("與");
  return out;
}
const HANJA_SURNAMES = Object.entries({ 金: "김", 李: "이", 朴: "박", 崔: "최", 鄭: "정", 姜: "강", 趙: "조", 尹: "윤", 張: "장", 林: "임",
  韓: "한", 吳: "오", 徐: "서", 申: "신", 權: "권", 黃: "황", 安: "안", 宋: "송", 洪: "홍", 全: "전", 高: "고", 文: "문", 孫: "손",
  梁: "양", 裵: "배", 白: "백", 曺: "조", 許: "허", 南: "남", 沈: "심", 盧: "노", 河: "하", 丁: "정", 成: "성", 車: "차", 朱: "주",
  禹: "우", 羅: "나", 閔: "민", 秋: "추", 元: "원", 千: "천", 玄: "현", 卞: "변", 廉: "염", 陳: "진", 池: "지", 嚴: "엄", 蔡: "채",
  任: "임", 薛: "설", 劉: "유", 柳: "유", 兪: "유", 印: "인", 都: "도", 秦: "진", 石: "석", 康: "강", 孔: "공", 魏: "위", 吉: "길" })
  .reduce((acc, [h, k]) => ((acc[k] ||= []).push(h), acc), {});

// ---------------------------------------------------------------- 행(row) 표현

const REGION_NAMES = ["서울", "경기", "인천", "부산", "울산", "경남", "대구", "경북", "대전", "세종", "충청", "충북", "충남",
  "강원", "제주", "광주", "전남", "전북", "전라", "호남", "영남", "수도권", "경인", "전남광주", "광주전라", "광주전남"];
const REGION_PART_ALIASES = {
  전남광주: ["호남", "광주", "전남", "광주전남"], 광주전남: ["호남", "광주", "전남"], 광주: ["호남"], 전남: ["호남"],
  전북: ["호남"], 전라: ["호남"], 광주전라: ["호남"], 충북: ["충청"], 충남: ["충청"],
};

function regionForms(label) {
  // 한길리서치 줄 '충청권'·'호남권'·'강원/제주권'(2026-12-23 QA): 끝의 '권'을 떼고 본다(기사는 "▲충청 39.9%", "▲호남 50.7%").
  let parts = String(label).split(/[\s/·ㆍ・,]+/).filter(Boolean).map(p => REGION_NAMES.includes(p) ? p : p.replace(/권$/, ""));
  // 가운뎃점을 지운 줄 이름("부산울산경남"·"대전세종충청", 칸 찾기 규칙이 squeeze로 붙여 넘김 — 2026-12-29 충청일보 17427: 그래서 부울경·경인
  // 별명이 안 만들어졌음)은 앞에서부터 가장 긴 지역 이름으로 나눠 본다.
  if (parts.length === 1 && !REGION_NAMES.includes(parts[0])) {
    const split = [];
    let rest = parts[0];
    while (rest) {
      const name = [...REGION_NAMES].sort((a, b) => b.length - a.length).find(n => rest.startsWith(n));
      if (!name) break;
      split.push(name);
      rest = rest.slice(name.length);
    }
    if (!rest && split.length > 1) parts = split;
  }
  if (!parts.length || parts.length > 6 || !parts.every(p => REGION_NAMES.includes(p))) return null;
  const options = parts.map(p => [p, ...(REGION_PART_ALIASES[p] || [])]);
  const forms = new Set();
  const walk = (index, pieces) => {
    if (forms.size > 400) return;
    if (index === parts.length) {
      if (pieces.length) forms.add(pieces.join(""));
      // "대구.경북 (38.4%)"처럼 점으로 이어 쓰기도 한다(2026-11-22 올리서치)
      if (pieces.length > 1) forms.add(pieces.join("."));
      return;
    }
    walk(index + 1, pieces); // 이 부분은 기사에서 생략
    for (const option of options[index]) walk(index + 1, pieces.at(-1) === option ? pieces : [...pieces, option]);
  };
  walk(0, []);
  // 기사에서 흔히 쓰는 권역 약칭(2026-11-22 디지털타임스 "TK에서 한동훈 19.5%")
  if (parts.includes("대구") && parts.includes("경북")) ["TK", "대구경북"].forEach(f => forms.add(f));
  if (parts.includes("부산") && parts.includes("경남")) ["PK", "부울경", "부산울산경남"].forEach(f => forms.add(f));
  if (parts.includes("대전") && parts.includes("세종")) forms.add("충청");
  // "경인권(61.8%), 충청권(64.7%)"(2026-12-29 담당자 의견 17427 충청일보): 인천·경기 = 경인, 권역 이름 끝의 '권'도 붙여 본다.
  if (parts.includes("인천") && parts.includes("경기")) ["경인", "경기인천"].forEach(f => forms.add(f));
  for (const f of [...forms]) if (/^[가-힣]{2,6}$/.test(f) && !/권$/.test(f)) forms.add(f + "권");
  return [...forms];
}

export function rowForms(label) {
  const row = squeeze(label);
  const forms = new Set([row]);
  // 지지정당별 행 "더불어민주당"을 기사에서 "민주당 지지층"으로 쓰는 경우(2026-11-21)
  for (const alias of COLUMN_ALIASES[row] || []) forms.add(alias);
  let m;
  if (/^(?:만\d{2}~\d{2}세|\d{2}대|\d{2}세이상)(?:남성|여성)$/.test(row)) return { forms, demographic: true };
  if (/^남(성|자)?$/.test(row)) { ["남성", "남자"].forEach(f => forms.add(f)); return { forms, demographic: true }; }
  if (/^여(성|자)?$/.test(row)) { ["여성", "여자"].forEach(f => forms.add(f)); return { forms, demographic: true }; }
  if ((m = row.match(/^만?(\d{2})세?~(\d{2})세$/))) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const decade = Math.floor(b / 10) * 10;
    for (const f of [`${a}~${b}세`, `만${a}~${b}세`, `${a}세~${b}세`, `만${a}세~${b}세`, `${a}세~${decade}대`,
      `만${a}세~${decade}대`, `${a}~${decade}대`, `만${a}~${decade}대`]) forms.add(f);
    if (b - a <= 11) forms.add(`${decade}대`);
    if (a < 20) forms.add(`${decade}대이하`);
    return { forms, demographic: true };
  }
  // 리서치뷰 "18/20대"(만 18~29세, 2026-12-02 17388): 기사는 "20대", "18·20대", "20대 이하"로 쓴다.
  if ((m = row.match(/^(1[89])(20)대$/))) {
    [`${m[1]}~${m[2]}대`, "20대", "20대이하", `만${m[1]}~${m[2]}대`, `${m[1]}세~${m[2]}대`, `${m[1]}~29세`].forEach(f => forms.add(f));
    return { forms, demographic: true };
  }
  // 리서치뷰 "70대+"(70세 이상)
  if ((m = row.match(/^(\d{2})(?:세|대)\+$/))) {
    const n = Number(m[1]);
    [`${n}세이상`, `${n}대이상`, `${n}대`].forEach(f => forms.add(f));
    return { forms, demographic: true };
  }
  if ((m = row.match(/^(?:만)?(\d{2})(?:세|대)(이상|이후)$/))) {
    const n = Number(m[1]);
    [`${n}세이상`, `${n}대이상`, `${n}세이후`].forEach(f => forms.add(f));
    if (n % 10 === 0) forms.add(`${n}대`);
    return { forms, demographic: true };
  }
  // 표기 양식이 다른 연령 행: "만30대", "만18세~만20대", "18~20대"(2026-11-23 17363·17370)
  if ((m = row.match(/^만?(\d{2})세?~만?(\d{2})대$/))) {
    const [a, b] = [m[1], m[2]];
    [`${b}대`, `${b}대이하`, `${a}~${b}대`, `만${a}~${b}대`, `${a}세~${b}대`, `만${a}세~${b}대`, `${a}~${Number(b) + 9}세`, `만${a}~${Number(b) + 9}세`].forEach(f => forms.add(f));
    return { forms, demographic: true };
  }
  if ((m = row.match(/^만?(\d{2})대$/))) { [`${m[1]}대`, `만${m[1]}대`, `${m[1]}~${Number(m[1]) + 9}세`].forEach(f => forms.add(f)); return { forms, demographic: true }; }
  // 갤럽 장래 지도자 표의 "(매우+약간)진보"·"(매우+약간)보수"도 기사에서는 "진보층"·"보수층"이다(2026-12-04 폴리뉴스).
  if ((m = row.match(/^(?:\(매우\+약간\))?(진보|중도|보수)(층|성향)?$/))) {
    [`${m[1]}층`, `${m[1]}성향`, `${m[1]}`, `${m[1]}응답층`, `${m[1]}응답자`, `${m[1]}성향층`, `${m[1]}성향응답자`, `${m[1]}유권자`].forEach(f => forms.add(f));
    return { forms, demographic: true };
  }
  // 리얼미터 응답자 특성 표는 "대 구 / 경 북"처럼 글자마다 띄어 적는다(2026-12-07 경북매일 17393) — 띄어쓰기를 지운 이름으로도 본다.
  const regions = regionForms(label) || regionForms(String(label).replace(/\s+/g, ""));
  if (regions) { regions.forEach(f => forms.add(f)); return { forms, demographic: true }; }
  return { forms, demographic: false };
}

// 행 이름이 진짜 "~에서는/~은" 같은 하위집단 표현으로 쓰였는지(그냥 사람 이름·일반 명사가
// 아닌지) 뒤따르는 글자로 확인한다. 인구학적 행(성·연령·지역·이념)은 조사만 붙으면 되고,
// 그 외 행(지지 후보·국정평가 응답 등)은 "지지층/응답자" 같은 표현이 있어야 인정한다.
// 숫자가 바로 오는 경우("조국혁신당은 남성 8.4%, 여성 7.0%")도 인정한다(2026-11-21, 천지일보 3449773).
// "무당층 대상 조사에서는"(2026-12-02 시민일보 17388)처럼 집단 뒤에 '대상 (조사)'가 붙기도 한다.
const DEMOGRAPHIC_TAIL = /^(?:지역|권역|권|연령층|연령대|세대|층|응답자|응답층|유권자)?(?:대상(?:조사)?)?(?:에서는|에서도|에서의|에선|에서|서는|서도|서|선|은|는|도|의|이|가|와|과|만|마저|조차|까지|역시|또한|\(|~|,|:|대비|['"‘’“”]|\d)/;
// "18·20대 긍정률은 직전 34.4%에서 20.7%로"(2026-12-05 리서치뷰 17388): 인구학적 집단 바로 뒤에 국정평가 낱말이 붙어도 집단이다.
// "오세훈 서울시장은 8%"(2026-12-05)의 '서울'처럼 지역 이름 뒤에 직함·기관이 붙으면 지역 집단이 아니다.
const TITLE_AFTER_REGION = /^(?:특별|광역)?(?:시장|시청|시당|시의회|시교육감|도지사|지사|도당|도청|도의회|도교육감|교육감|구청장|군수|시정)/;
// "중도 외연 확장 가능성이 높은 보수 성향의 정치지도자들인 한동훈 … 10%"(2026-12-09 데일리안 갤럽 17392): 이념 낱말이 응답자가
// 아니라 인물·정당을 꾸미는 말이면 집단이 아니다(보수 성향의 정치지도자, 진보 진영 후보, 중도 외연 확장).
const IDEOLOGY_DESCRIBES = /^(?:성향|계열|진영|쪽)?(?:의|인|적인)?(?:정치지도자|지도자|정치인|인물|후보|주자|대선주자|잠룡|정당|진영|외연|확장|표심을|민심을)/;
const DEMOGRAPHIC_APPROVAL_TAIL = /^(?:긍정|부정)(?:평가율|평가|률|율)?(?:은|는|이|가|도)/;
// "내란에 해당한다고 본 응답층(497명)에서는"(2026-12-05 꽃 17386), "약간 보수적인 응답자에서"(갤럽 5단계 이념 줄 '약간 보수적', 톱스타뉴스): 응답 이름 뒤 '고 본·고 답한 … 응답층'도 그 응답 집단이다.
const OTHER_TAIL = /^(?:지지층|지지자|응답자|응답층|평가층|평가자|이라고응답한|라고응답한|응답한|(?:고|라고)(?:본|답한|응답한|생각한|생각하는|평가한)(?:응답층|응답자|층|유권자))/;
const SUPPORTER_SUFFIXES = ["지지층", "지지자"];

function prepareTable(table) {
  // 표에 '모름' 행이 여러 개(이념성향·국정평가·신뢰도별 등)라 이름만으로는 구별이 안 된다.
  // 같은 열에서 보수·중도·진보 바로 다음에 오는 '모름'은 이념성향 모름으로 따로 이름 붙인다.
  const lastRowByColumn = new Map();
  for (const c of table.cells) {
    const prev = lastRowByColumn.get(c.column);
    if (/^(?:모름|잘모름|무응답)$/.test(c.row) && prev && /^(?:진보|중도|보수)/.test(prev)) c.row = `이념성향${c.row}`;
    // 지지정당별 '지지정당없음' 바로 다음 '모름'은 "지지 정당을 모른다는 응답층"
    else if (/^(?:모름|잘모름|무응답)$/.test(c.row) && prev && /지지정당없/.test(prev)) c.row = `지지정당${c.row}`;
    lastRowByColumn.set(c.column, c.row);
  }
  // 같은 행 이름이 한 표에 두 번 이상(예: 지지정당별 '국민의힘'과 다른 정당별 '국민의힘') 나오면
  // 첫 번째(보통 지지정당별)를 기본으로 쓰고 뒤의 것은 '이름#2'로 따로 둔다. 이렇게 겹친 행은
  // 어느 쪽인지 확실하지 않으므로 값이 달라도 빨강으로 단정하지 않는다(2026-11-21, 천지일보 3449927).
  // 단, 겹친 행의 모든 칸 값이 첫 행과 똑같으면 같은 집단을 두 번 찍은 것이라(조원씨앤아이 권역별 '서울'·지역별 '서울',
  // 2026-12-17 17409) 뒤의 것을 버린다 — 어느 행이든 같은 값이므로 모호하지 않다.
  const rowValues = new Map();
  for (const c of table.cells) {
    const byColumn = rowValues.get(c.row) || new Map();
    rowValues.set(c.row, byColumn);
    byColumn.set(c.column, [...(byColumn.get(c.column) || []), Number(c.value)]);
  }
  const twinRows = new Set([...rowValues].filter(([row, byColumn]) => !TOTAL_ROW_LABELS.includes(row)
    && [...byColumn.values()].every(v => v.length > 1 && v.every(x => x === v[0]))).map(([row]) => row));
  if (twinRows.size) {
    const kept = new Set();
    table.cells = table.cells.filter(c => {
      if (!twinRows.has(c.row)) return true;
      const k = `${c.row}|${c.column}`;
      if (kept.has(k)) return false;
      kept.add(k);
      return true;
    });
  }
  const seenRowColumn = new Map();
  for (const c of table.cells) {
    const k = `${c.row}|${c.column}`;
    const n = (seenRowColumn.get(k) || 0) + 1;
    seenRowColumn.set(k, n);
    if (n > 1 && !TOTAL_ROW_LABELS.includes(c.row)) c.row = `${c.row}#${n}`; // 전체 행 중복은 정말 모호하므로 그대로(회색)
  }
  const columns = [...new Set(table.cells.map(c => c.column))];
  const columnFormMap = new Map();
  for (const column of columns) {
    for (const form of columnForms(column)) {
      if (!columnFormMap.has(form)) columnFormMap.set(form, new Set());
      columnFormMap.get(form).add(column);
    }
  }
  table.columnForms = [];
  for (const [form, set] of columnFormMap) {
    if (columns.includes(form)) table.columnForms.push({ form, key: form });
    else if (set.size === 1) table.columnForms.push({ form, key: [...set][0] });
    else if (PARTYLESS_FORMS.includes(form)) {
      const key = [...set].find(c => PARTYLESS_COMBINED.test(c)) || [...set].find(c => PARTYLESS_NONE.test(c));
      if (key) table.columnForms.push({ form, key });
    } else {
      // 갤럽 정당 표에는 '사회민주당' 칸도 있어 '민주당'이 두 칸의 뒷부분이 된다(2026-12-04 — 갤럽 기사 '민주당 38%'를 한 번도
      // 대조하지 못함). 정해 둔 줄임말(COLUMN_ALIASES: 더불어민주당 → 민주당)이면 그 칸으로 본다.
      const named = [...set].filter(c => (COLUMN_ALIASES[c.replace(/\(.*?\)/g, "").replace(/[+]/g, "")] || []).includes(form));
      if (named.length === 1) table.columnForms.push({ form, key: named[0] });
    }
  }
  const allColumnForms = table.columnForms.map(f => f.form);

  const rawLabels = new Map(table.cells.map(c => [c.row, c.row_label || c.row]));
  const rows = [...rawLabels.keys()].filter(r => r && !TOTAL_ROW_LABELS.includes(r) && !r.includes("#"));
  const rowFormMap = new Map();
  const add = (form, row, type) => {
    if (form.length < 2) return;
    if (!rowFormMap.has(form)) rowFormMap.set(form, new Map());
    rowFormMap.get(form).set(row, type);
  };
  for (const row of rows) {
    const { forms, demographic } = rowForms(rawLabels.get(row));
    const overlaps = f => allColumnForms.some(c => c.includes(f) || f.includes(c));
    // "조국"(지지후보별 행) ⊂ "조국혁신당"(열)처럼 행 이름 자체가 열 이름과 겹치면, 열 이름으로
    // 쓰인 것과 구별이 안 되므로 "조국 지지층"처럼 분명한 표현일 때만 행으로 인정한다.
    const collides = !demographic && overlaps(row);
    const supporterBases = new Set(forms);
    if (collides) for (const c of table.columnForms) if (c.key === row || row.includes(c.key)) supporterBases.add(c.form);
    for (const f of supporterBases) for (const suffix of SUPPORTER_SUFFIXES) add(f + suffix, row, "supporter");
    // 줄임 표현 하나가 열 이름과 겹치는 경우("진보층"의 "진보" ⊂ "진보당")엔 그 표현만 뺀다.
    if (!collides) for (const f of forms) if (!overlaps(f)) add(f, row, demographic ? "demographic" : "other");
  }
  // 기사 표현과 표의 행 이름이 다른 경우(2026-11-21, 천지일보 3449773):
  // "무당층"·"지지 정당이 없는" ↔ 지지정당별 '지지정당없음' 행, "부동층" ↔ 이념성향별 '모름' 행.
  // '무당층'은 정당 지지도 표에선 '없음' 열이기도 하므로 alias로 표시해 두고, 뒤에 다른 열 이름이
  // 없으면 열로 되돌린다(아래 compareNumbers).
  // 리서치뷰 결과표의 지지정당별 묶음은 무당층을 '없음/모름' 행으로 적는다(2026-12-02 17388 11쪽). 같은 표에 정당 행이 있을 때만.
  const partyRows = rows.some(r => /^(?:더불어민주당|국민의힘)$/.test(r)) && !rows.some(r => /지지정당없|무당/.test(squeeze(rawLabels.get(r))));
  rows.forEach(row => {
    const label = squeeze(rawLabels.get(row));
    if (/지지정당없|무당/.test(label) || (partyRows && /^(?:없음모름|모름없음)$/.test(label))) ["무당층", "무당파", "지지정당이없는", "지지하는정당이없는", "지지정당이없다는", "지지정당이없다고", "지지정당없는"].forEach(f => add(f, row, "alias"));
    if (/^지지정당(?:모름|잘모름|무응답)$/.test(row)) ["지지정당을모른다는", "지지정당을모르는", "지지정당을잘모른다는"].forEach(f => add(f, row, "alias"));
    // 갤럽 5단계 이념 줄 '약간 보수적'·'매우 보수적' ↔ 기사 "약보수자(18%)-극보수자(10%)"(2026-12-05 같은 줄 회색 점검)
    const lean = label.match(/^(약간|매우)(보수|진보)적?$/);
    if (lean) (lean[1] === "약간" ? ["약", "온건"] : ["극", "강"]).forEach(pre => ["자", "층", "응답자"].forEach(t => add(pre + lean[2] + t, row, "alias")));
    if (/^이념성향(?:모름|잘모름|무응답)$/.test(row)) {
      ["부동층", "이념성향모름", "성향모름"].forEach(f => add(f, row, "alias"));
    }
  });
  // 국정평가별 줄 '잘 못하고 있음'·'잘하고 있음'을 기사는 "국정 부정평가층(612명)"·"긍정 평가층"으로 쓴다(2026-12-08 디지털타임스 17394).
  rows.forEach(row => {
    const label = squeeze(rawLabels.get(row));
    // 갤럽 결과표는 같은 줄을 '긍정 평가자'·'부정 평가자'로 적고, 기사는 "국정지지층의 적합도가 38%"로 쓴다(2026-12-14 디지털타임스 17400).
    const side = /^(?:잘못하고있(?:음|다)|잘못함|잘못한다|부정평가|부정평가자|부정적)$/.test(label) ? "부정" : /^(?:잘하고있(?:음|다)|잘함|잘한다|긍정평가|긍정평가자|긍정적)$/.test(label) ? "긍정" : null;
    if (side && rows.some(r => r !== row && /^(?:잘못하고있|잘하고있|잘못함|잘함|잘못한다|잘한다|부정평가|긍정평가|부정적|긍정적)/.test(squeeze(rawLabels.get(r))))) {
      // 줄 이름 그대로인 표현('긍정평가자')은 이미 있는 종류를 덮어쓰지 않는다(집단 사람 수 대조가 그 종류를 쓴다).
      [`${side}평가층`, `국정${side}평가층`, `${side}평가자`, `국정${side}평가자`, `${side}평가응답층`, `${side}평가응답자`].filter(f => f !== label).forEach(f => add(f, row, "alias"));
      (side === "긍정" ? ["국정지지층", "국정지지자", "국정지지응답자"] : ["국정반대층", "국정비판층"]).forEach(f => add(f, row, "alias"));
    }
  });
  table.partyRowLabels = rows.filter(r => /^(?:더불어민주당|국민의힘|조국혁신당|개혁신당|진보당|기본소득당|사회민주당)$/.test(squeeze(rawLabels.get(r)))).map(r => [r, rawLabels.get(r)]);
  table.rowForms = [];
  for (const [form, map] of rowFormMap) if (map.size === 1) { const [[key, type]] = map; table.rowForms.push({ form, key, type }); }
  table.meaningForms = meaningForms(table, columns, new Set(allColumnForms));
}

// 문항 종류별 같은 뜻 단어장(2026-11-23). 기사 "잘못한다" = 표 "부정평가", "동의한다" = "찬성"처럼 표현만 다른 경우.
// 표에 짝이 되는 두 칸이 모두 있을 때 그 문항 안에서만 쓰고, 값이 정확히 같을 때만 초록이다(빨강 금지).
const SAME_MEANING = [
  { title: /평가|국정|직무|시정|운영/, sides: [
    { column: /^긍정(?:평가)?$/, words: ["잘한다", "잘함", "잘하고있", "잘하는", "국정지지율", "국정지지도"] },
    { column: /^부정(?:평가)?$/, words: ["잘못한다", "잘못함", "잘못하고있", "잘못하는", "못한다", "못하고있"] },
  ] },
  // 한국갤럽처럼 평가 칸 이름이 '잘하고 있다'·'잘못하고 있다'인 표(2026-11-24 17369). 기사는 "긍정 평가·지지율"로 쓴다.
  { title: /평가|국정|직무|시정|운영/, sides: [
    // "▲서울 긍정 31.6% 부정 67.9%"처럼 '긍정'·'부정' 한 단어로도 쓴다(2026-12-01 디지털타임스·여론조사꽃).
    { column: /^잘(?:하고있다|한다|함)$/, words: ["긍정평가", "긍정적으로평가", "긍정적평가", "긍정률", "긍정비율", "긍정응답", "국정지지율", "국정지지도", "대통령지지율", "지지율", "지지도", "긍정"] },
    { column: /^잘못(?:하고있다|한다|함)$/, words: ["부정평가", "부정적으로평가", "부정적인평가", "부정적평가", "부정률", "부정비율", "부정응답", "부정"] },
  ] },
  { title: /평가|국정|직무|시정|운영/, sides: [
    { column: /^의견유보$/, words: ["의견을유보", "판단을유보", "평가를유보"] },
  ] },
  // 갤럽 장래 정치 지도자(자유응답) 표(2026-12-05 톱스타뉴스): "특정 인물을 답하지 않은 비율 38%" = 의견유보, "기타 인물을 언급한 응답자 10%" = 이외 인물.
  { title: /지도자|선호도|적합도/, sides: [
    // "선호하는 인물이 없는 유보층(54%)"(2026-12-09 문화일보 갤럽 17392)
    { column: /^의견유보$/, words: ["특정인물을답하지않은", "특정인물을답하지않", "특정인물을언급하지않", "특정인물유보", "인물을답하지않은", "유보층", "의견유보층"] },
    { column: /^이외인물$/, words: ["기타인물을언급한", "기타인물을꼽은", "기타인물", "그외인물", "이외인물"] },
  ] },
  // "정부 지원론 37%·정부 견제론 47%" ↔ 표 '현 정부 지원 여당 다수 당선'·'정부 견제 야당 다수 당선'(17369)
  { title: /국회의원선거|총선/, sides: [
    { column: /지원.*여당.*당선/, words: ["정부지원론", "지원론", "여당후보가많이당선", "여당승리"] },
    { column: /견제.*야당.*당선/, words: ["정부견제론", "견제론", "야당후보가많이당선", "야당승리"] },
  ] },
  // "경기 낙관론 26%·비관론 38%" ↔ 표 '좋아질 것'·'나빠질 것'(17369)
  { title: /전망/, sides: [
    { column: /^좋아질것$/, words: ["낙관론", "낙관"] },
    { column: /^나빠질것$/, words: ["비관론", "비관"] },
  ] },
  { title: /./, sides: [
    { column: /^찬성(?:한다|함)?$/, words: ["동의한다", "동의", "공감한다", "공감", "필요하다", "필요"] },
    { column: /^반대(?:한다|함)?$/, words: ["동의하지않", "동의하지못", "비동의", "공감하지않", "공감하지못", "비공감", "필요없", "불필요", "필요하지않"] },
  ] },
  { title: /(?:승리|당선|총선|대선|지방선거).*(?:전망|가능성)$/, excludedTitle: /패배|낙선|실패|불가능|어려움/, sides: [
    { column: /^높다$/, words: ["승리할", "이길", "이긴다", "낙관"] },
    { column: /^낮다$/, words: ["패배할", "질것", "어렵", "어려울", "비관", "승리불가능", "불가능"] },
  ] },
];

function meaningForms(table, columns, taken) {
  const out = [];
  const titleText = squeeze(table.title);
  for (const { title, excludedTitle, sides } of SAME_MEANING) {
    if (!title.test(titleText) || excludedTitle?.test(titleText)) continue;
    // 한길리서치 합계 칸 '①+② 잘 함'은 칸 이름이 "+잘함"으로 읽힌다(2026-12-23 17420). 앞의 '+'는 떼고 본다.
    const keys = sides.map(side => columns.filter(c => side.column.test(c.replace(/^\++/, ""))));
    if (keys.some(k => k.length !== 1)) continue;
    sides.forEach((side, i) => {
      for (const form of side.words) if (!taken.has(form)) out.push({ form, key: keys[i][0] });
    });
  }
  // "23%는 의견을 유보했다"(2026-11-27 갤럽 684호 매경): '의견유보' 칸이 없는 문항은 '모름/응답거절' 칸이 그 응답이다.
  // 어느 문항인지는 칸 이름이 아니라 앞 문장의 문항 제목으로 정한다(아래 표 고르기의 제목 위치 비교).
  if (!columns.some(c => /^의견유보$/.test(c))) {
    const unsure = columns.filter(c => /^모름[/·]?(?:응답거절|무응답)$/.test(c));
    if (unsure.length === 1) for (const form of ["의견을유보", "판단을유보", "평가를유보", "답을유보"]) if (!taken.has(form)) out.push({ form, key: unsure[0], fallback: true });
  }
  // 결과표가 "★무당층"(지지정당 없음+모름 합계)처럼 ★을 붙여 따로 둔 칸.
  for (const column of columns) {
    const form = column.match(/^★(.{2,})$/)?.[1];
    if (form && !taken.has(form)) out.push({ form, key: column });
  }
  return out;
}

const BARE_MEANING = new Set(["긍정", "부정"]);

// 단어장 표현이 기사에 나온 자리. "매우 잘한다"(강도 칸), "잘하는 편"(세부 칸), "동의하지 않는다"(반대)는 뺀다.
function meaningMentions(table, compact) {
  const found = [];
  for (const { form, key, fallback } of table.meaningForms) {
    for (const start of findAll(compact, form)) {
      const end = start + form.length;
      if (INTENSIFIER.test(compact.slice(Math.max(0, start - 6), start))) continue;
      const after = compact.slice(end, end + 6);
      if (after.startsWith("편") || NEGATED_AFTER.test(after)) continue;
      // 한 단어 '긍정'·'부정'은 "▲서울 긍정 31.6%", "부정은 62%"처럼 바로 숫자가 붙을 때만 쓴다.
      // "긍정적으로 평가하지는 않았다"·"부정평가층(627명)"처럼 더 긴 말의 앞부분이면 쓰지 않는다(2026-12-01).
      if (BARE_MEANING.has(form) && /^[가-힣]/.test(after) && !/^(?:은|는|이|가|도|만)\d/.test(after)) continue;
      found.push({ start, end, key, form, ...(fallback ? { fallback } : {}) });
    }
  }
  return dropContained(found).sort((a, b) => a.start - b.start);
}

function findAll(haystack, needle) {
  const out = [];
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) out.push(at);
  return out;
}

function dropContained(mentions) {
  return mentions.filter(m => !mentions.some(o => o !== m && o.start <= m.start && o.end >= m.end && (o.end - o.start) > (m.end - m.start)));
}

// 후보 이름 열("오세훈")을 기사에서 "오 시장"처럼 성+직함으로 줄여 부르는 경우. 기사에 "오세훈 서울시장"처럼
// 전체 이름+직함이 나온 경우에만, 그리고 같은 표에 같은 성+직함인 사람이 없을 때만 인정한다(2026-11-21).
const TITLE_WORDS = ["시장", "의원", "대표", "지사", "장관", "총리", "위원장", "원장", "대통령", "후보", "원내대표", "최고위원", "교육감", "구청장", "군수", "대법원장", "전대표", "전의원", "전장관", "전총리", "전시장"];
const NOT_PERSON = /없음|모름|기타|이외|무응답|합계|전체|사례수|정당|평가|찬성|반대|신뢰/;
function addTitleForms(table, compact) {
  const names = [...new Set(table.cells.map(c => c.column))].filter(n => /^[가-힣]{2,4}$/.test(n) && !NOT_PERSON.test(n));
  const found = new Map(); // "오시장" → Set(이름)
  for (const name of names) {
    for (const at of findAll(compact, name)) {
      // "오세훈 서울시장"·"조국 혁신정책연구원장"처럼 사이에 지역·소속 글자가 끼어도 되지만,
      // 다음 숫자나 다른 후보 이름이 나오기 전까지의 첫 직함만 그 사람의 것으로 본다.
      let after = compact.slice(at + name.length, at + name.length + 14);
      const cut = Math.min(...[after.search(/\d/), ...names.filter(n => n !== name).map(n => after.indexOf(n))].filter(i => i >= 0), after.length);
      after = after.slice(0, cut);
      let best = null;
      for (const title of TITLE_WORDS) {
        const i = after.indexOf(title);
        if (i >= 0 && i <= 10 && (!best || i < best.i || (i === best.i && title.length > best.title.length))) best = { i, title };
      }
      if (best) {
        // "김부겸 전 국무총리" → "김 총리"·"김 전 총리" 둘 다
        const title = best.title.replace(/^전/, "");
        const former = best.title.startsWith("전") || after.slice(0, best.i).includes("전");
        for (const form of [name[0] + title, ...(former ? [name[0] + "전" + title] : [])]) {
          if (!found.has(form)) found.set(form, new Set());
          found.get(form).add(name);
        }
      }
    }
  }
  const existing = new Set(table.columnForms.map(f => f.form));
  for (const [form, set] of found) if (set.size === 1 && !existing.has(form)) table.columnForms.push({ form, key: [...set][0] });
}

// 응답 강도 수식어. "'매우 찬성한다'(23.6%)"는 표에 '매우 찬성' 칸이 없으면 '찬성한다'(합계) 칸이 아니다(2026-11-22, 17361).
// 지난 조사 대비 증감처럼 이번 결과표에 아예 없는 값: 회색(직접 확인)이 아니라 "대조 대상 아님"으로 따로 보인다(2026-11-22).
export const NOT_COMPARABLE = "비해당";
// 표 제목의 짧은 단어 중 여러 주제에 두루 쓰여 표를 가리키는 말로 볼 수 없는 것.
const GENERIC_TITLE_WORDS = new Set(["찬반", "평가", "전망", "지지", "지지도", "정당", "차기", "후보", "대선", "총선", "조사", "여부", "의견", "인식", "이유", "방향", "결과", "투표", "선거", "적합도", "전대표", "대표", "의원", "현안", "정책", "필요성", "가능성", "선호도", "호감도"]);
// "연령별로 민주당과 …"(2026-12-14 파이낸셜투데이 17400)의 '별로'는 '연령별'+'로'라 정도를 낮추는 말이 아니다.
const INTENSIFIER = /(?:매우|대체로|다소|약간|전혀|(?<!(?:연령|연령대|나이|세대|지역|권역|성|성향|이념|정당|지지정당|직업|계층|특성|집단|유형|문항|항목|분야|부문|시기|월|주))별로|조금|아주|정말|어느정도|그다지|비교적)['"‘’“”]?$/;
const NEGATED_AFTER = /^(?:(?:하?지)(?:는|도|만)?(?:않|아니|못)|않|안함|안한|안해|안하|수없|수는없)/;
const APPROVAL_TOPIC = /대통령[^.!?\n]{0,35}(?:직무|국정|지지[율도]|긍정|부정)|국정\s*(?:운영|수행|지지[율도])|직무\s*수행/g;
const OTHER_SUPPORT_TOPIC = /정당\s*지지[율도]|후보(?:자)?\s*(?:의|는|가|를|도|지지[율도]|적합도|선호도)/g;
const GENERIC_SUPPORT = /^(?:지지율|지지도)$/;
const GROUP_LIST_AFTER = /^(?:\)[▲△■□◆◇●○•▶▷][^(]+?\(\d+(?:\.\d+)?%)+\)(?:의|로|으로)?$/;
export function isPartyMention(compact, form, start) {
  const tail = compact.slice(start + form.length);
  if (SUPPORTER_SUFFIXES.some(suffix => tail.startsWith(suffix))) return false;
  if (form === "민주") return /^(?:지지율(?:은|이)?)?\d+(?:\.\d+)?%/.test(tail);
  return !/^[가-힣]/.test(tail) || /^(?:은|는|이|가|을|를|의|과|와|도|에|쪽|측|지지율|지지도)/.test(tail);
}

// '글 먼저 맞추기'(2026-12-05 담당자: "AI가 같은 수치를 다른 쪽에서 읽는다 — 글을 먼저 PDF와 맞추고 그다음 숫자"):
// 결과표 한 칸의 칸 이름(열)과 줄 이름(행)이 기사 글(압축한 문자열)에 나오는지 본다. 칸 이름은 표기 변형·같은 뜻 낱말장까지,
// 줄 이름은 나이·지역·이념 표기 변형까지 본다. 전체 줄은 이름이 없어도 된다.
const TOTAL_NAME = /^[◈■]?(?:전체|전체합계|합계|계|총계|소계)[◈■]?$/;
export function cellNamedIn(windowCompact, title, column, row) {
  // 갤럽 분야별 표의 '잘하고있다ⓐ'처럼 칸 이름 뒤에 붙은 동그라미 글자는 뺀다.
  const col = squeeze(column).replace(/[ⓐ-ⓩⒶ-Ⓩ①-⑳]+$/, ""), rowKey = squeeze(String(row || "").replace(/#\d+$/, ""));
  let columnNamed = columnForms(col).some(f => f.length >= 2 && windowCompact.includes(f));
  if (!columnNamed) for (const { title: t, excludedTitle, sides } of SAME_MEANING) {
    if (!t.test(title || "") || excludedTitle?.test(title || "")) continue;
    for (const side of sides) if (side.column.test(col) && side.words.some(w => windowCompact.includes(w))) columnNamed = true;
  }
  if (!columnNamed && /^(?:잘하고있다|잘한다|잘함|긍정(?:평가)?)$/.test(col) && /직무|국정|평가/.test(title || "")) columnNamed = /긍정|지지율|지지도/.test(windowCompact);
  if (!columnNamed && /^(?:잘못하고있다|잘못한다|잘못함|부정(?:평가)?)$/.test(col) && /직무|국정|평가/.test(title || "")) columnNamed = /부정/.test(windowCompact);
  const total = TOTAL_NAME.test(rowKey);
  const rowNamed = total || [...rowForms(rowKey).forms].some(f => f.length >= 2 && windowCompact.includes(f));
  return { columnNamed, rowNamed, total };
}

export function contradictsApproval(text) {
  return text.search(OTHER_SUPPORT_TOPIC) >= 0
    || /긍정(?:적(?:으로)?)?평가(?:를)?(?:하?지)(?:는|도|만)?(?:않|아니|못)/.test(squeeze(text));
}
const QUOTE_CHARS = "'\"‘’“”";
// 응답 이름이 따옴표 속 더 긴 말의 일부인지("'유시민 등 강경파'", "'유시민 방향 동의'"). 따옴표 속 나머지 말이
// 어미(다·한다·함 등)만이면 같은 응답의 다른 표기('매우 잘하고 있다')로 본다.
function insideLongerQuote(compact, start, end) {
  let qs = -1, qe = -1;
  for (let i = start - 1; i >= Math.max(0, start - 20); i--) if (QUOTE_CHARS.includes(compact[i])) { qs = i; break; }
  for (let i = end; i < Math.min(compact.length, end + 20); i++) if (QUOTE_CHARS.includes(compact[i])) { qe = i; break; }
  if (qs < 0 || qe < 0) return false;
  const content = compact.slice(qs + 1, qe);
  if (/[\d%]/.test(content)) return false;
  const rest = (compact.slice(qs + 1, start) + compact.slice(end, qe)).replace(/(?:이다|한다|하다|있다|다|함|음|요)$/, "");
  return (rest.match(/[가-힣]/g) || []).length >= 2;
}
// 결과표의 긴 응답 이름을 줄여 쓴 후보 표현: 따옴표 속 한글 말, "○○ 등 ○○". 같은 자리의 여러 길이를 긴 것부터 낸다.
function responsePhrases(compact) {
  const groups = [];
  for (const m of compact.matchAll(/['"‘’“”]([가-힣]{2,20})['"‘’“”]/g)) {
    const start = m.index + 1;
    groups.push([{ start, end: start + m[1].length, text: m[1] }]);
  }
  for (const m of compact.matchAll(/등/g)) {
    const left = compact.slice(Math.max(0, m.index - 5), m.index).match(/[가-힣]*$/)[0];
    const right = compact.slice(m.index + 1, m.index + 9).match(/^[가-힣]*/)[0];
    const alts = [];
    for (let r = right.length; r >= 2; r--) for (let l = left.length; l >= 2; l--) {
      const start = m.index - l, end = m.index + 1 + r;
      alts.push({ start, end, text: compact.slice(start, end) });
    }
    if (alts.length) groups.push(alts);
  }
  return groups;
}
// 짧은 표현의 낱말(2글자 이상)이 순서대로 모두 칸 이름 안에 있는지. '등·의·과·와·및·이' 한 글자는 건너뛴다.
function phraseFits(phrase, key) {
  let i = 0, at = 0, matched = 0;
  while (i < phrase.length) {
    let found = false;
    for (let l = Math.min(phrase.length - i, 12); l >= 2; l--) {
      const k = key.indexOf(phrase.substr(i, l), at);
      if (k >= 0) { at = k + l; i += l; matched += l; found = true; break; }
    }
    if (found) continue;
    if ("등의과와및이".includes(phrase[i])) { i++; continue; }
    return false;
  }
  return matched >= 3 && matched >= phrase.length * 0.6;
}

function tableMentions(table, compact, labelForms) {
  const columnStarts = new Set();
  for (const { form } of table.columnForms) for (const at of findAll(compact, form)) columnStarts.add(at);
  let rows = [];
  for (const { form, key, type } of table.rowForms) {
    for (const start of findAll(compact, form)) {
      const tail = compact.slice(start + form.length, start + form.length + 12);
      // "▲30대 오세훈 20.1%"처럼 집단 이름 바로 뒤에 같은 표의 응답(열) 이름이 오는 나열도 행으로 인정(2026-11-22 디지털타임스)
      const listed = type !== "supporter" && columnStarts.has(start + form.length) && !table.columnForms.some(c => c.form === form);
      // "오세훈 서울시장은 8%"(2026-12-05)의 '서울'은 지역 집단이 아니라 직함의 일부다.
      if (type === "demographic" && TITLE_AFTER_REGION.test(tail)) continue;
      if (/^(?:진보|중도|보수)/.test(form) && IDEOLOGY_DESCRIBES.test(compact.slice(start + form.length - (/성향$/.test(form) ? 2 : 0), start + form.length + 12))) continue;
      const ok = type === "supporter" || listed || (type === "demographic" || type === "alias" ? DEMOGRAPHIC_TAIL.test(tail) || OTHER_TAIL.test(tail) || (type === "demographic" && DEMOGRAPHIC_APPROVAL_TAIL.test(tail)) : OTHER_TAIL.test(tail) || (/적$/.test(form) && /^인(?:응답자|응답층|유권자|층)/.test(tail)));
      // "국민의힘 장동혁 대표는 각각 4%"(2026-12-05 갤럽 17392)처럼 정당 이름 바로 뒤에 사람(열) 이름이 오면 소속 정당
      // 표시일 수 있다. 그 정당 지지층 줄로 쓰되 값이 맞을 때만 초록이고, 다르면 전체 줄로 다시 본다(빨강 금지, 아래 rowSource "listed").
      const affiliation = listed && type !== "demographic" && /(?:당|국민의힘)$/.test(key);
      if (ok) rows.push({ start, end: start + form.length, key, form, type, ...(affiliation ? { affiliation } : {}) });
    }
  }
  rows = dropContained(rows).sort((a, b) => a.start - b.start);
  // 조사 없이 이름만 나온 행 표현("혁신당은 과반 미달(47.1%)", "국민의힘 86.0%가 반대"). 행 연결을 의심하거나,
  // 값이 정확히 맞을 때 초록으로만 쓴다.
  const looseRows = [];
  for (const { form, key, type } of table.rowForms) {
    if (type === "supporter" || form.length < 2) continue;
    for (const start of findAll(compact, form)) {
      if (type === "demographic" && TITLE_AFTER_REGION.test(compact.slice(start + form.length, start + form.length + 6))) continue;
      if (/^(?:진보|중도|보수)/.test(form) && IDEOLOGY_DESCRIBES.test(compact.slice(start + form.length - (/성향$/.test(form) ? 2 : 0), start + form.length + 12))) continue;
      looseRows.push({ start, end: start + form.length, key, form });
    }
  }
  let columns = [];
  for (const { form, key } of table.columnForms) {
    for (const start of findAll(compact, form)) {
      const end = start + form.length;
      if (form === "민주" && key === "더불어민주당" && !isPartyMention(compact, form, start)) continue;
      // "與 32.2%"처럼 숫자가 바로 붙을 때만 '여당' 칸이다("與 10년 만에 최저…총선 심판론 56.4%"의 與는 아님, 2026-12-08).
      if (form === "與" && !/^\d+(?:\.\d+)?%/.test(compact.slice(end, end + 8))) continue;
      if (SUPPORTER_SUFFIXES.some(s => compact.startsWith(s, end))) continue; // "민주당 지지층"은 행
      // "신뢰하지 않는다"·"지지 안 해"는 '신뢰'·'지지' 칸이 아니라 그 반대(2026-11-21, 천지일보 3449950)
      if (NEGATED_AFTER.test(compact.slice(end, end + 6))) continue;
      // "적합 여부를 판단하기 어렵다는 응답은 29%"(2026-12-13 한스경제 17400)의 '적합'은 응답이 아니라 질문 이름이다.
      if (/^여부/.test(compact.slice(end, end + 2))) continue;
      // "보수 진영 후보 적합도 총합은 48.7%"(2026-12-17 뉴스1)의 '적합도'도 응답이 아니라 질문 이름이다.
      if (/^적합/.test(form) && !/도$/.test(form) && compact[end] === "도" && !/^도[는가]?\d/.test(compact.slice(end, end + 3))) continue;
      // "부적합하다는 반대 의견이 75.8%"(2026-12-17 17409)의 '적합'은 '적합(합)' 칸이 아니라 그 반대 칸이다.
      if (/^(?:적합|적절|타당|공정|호감)/.test(form) && /[비부불]/.test(compact[start - 1] || "") && !/^[비부불]/.test(key)) continue;
      if (form.length === 2 && /^(?:로|편|쪽|측|의견을|입장)/.test(compact.slice(end, end + 3)) && !/^로\d/.test(compact.slice(end, end + 2))) continue; // "반대로", "찬성 측"
      // (표에 '매우 찬성' 칸이 있으면 더 긴 그 표현이 먼저 잡히므로 여기 오지 않는다)
      if (INTENSIFIER.test(compact.slice(Math.max(0, start - 6), start))) continue;
      // "부적합하다고 한 응답은 54%"(2026-12-13 연합뉴스 등 17400): '부적합' 속 '적합하다'는 '적합하다' 칸이 아니다. 같은 표의 다른 칸
      // 표현('부적합' ↔ '적합하지않다')이 이 자리를 덮으면(잘린 표현 "합하다"도) 그 칸으로 본다.
      if (table.columnForms.some(f => f.key !== key && /^[부불]/.test(f.form)
        && [1, 2, 3].some(back => start - back >= 0 && compact.startsWith(f.form, start - back) && start - back + f.form.length > start))) continue;
      // "장동혁 체제로 총선을 치르면"·"김민석 대표 체제"의 이름은 후보 칸이 아니라 다른 문항(체제별 총선 전망)이다.
      if (/^[가-힣]{2,4}$/.test(key) && /^(?:당?대표|위원장|원내대표|지도부)?체제/.test(compact.slice(end, end + 8))) continue;
      // "이재명 대통령의 국정 지지율이 40%"의 이재명은 현직 대통령이라 장래 지도자 추이표(예전 후보 이재명 칸)의 칸이 아니다(2026-12-04).
      if (/^[가-힣]{3}$/.test(key) && (/^대통령/.test(compact.slice(end, end + 3)) || /대통령$/.test(form)) && !/직무|국정|대통령/.test(table.title || "")) continue; // "이 대통령이"도 같음
      // "조국혁신당"의 "조국"처럼 다른 표의 더 긴 다른 이름 안에 들어 있으면 이 칸이 아니다.
      // "유시민 등 강경파"·"'유시민 방향 동의'"의 '유시민'은 후보 '유시민' 칸이 아니라 더 긴 다른 응답 이름의
      // 일부다(2026-11-22 뉴스토마토 17322 ④ — 대척점 인물 표 '유시민'과 비교해 빨강 12건 오판).
      // 사람 이름 칸(3글자, '승리 가능성 낮다'의 '낮다' 같은 응답 말은 제외)에만 적용한다.
      const personKey = /^[가-힣]{3}$/.test(key) && !NOT_PERSON.test(key) && !/(?:당|다|음|름|층|함|임|요|성|대)$/.test(key);
      if (personKey && /^등[가-힣]/.test(compact.slice(end, end + 2))) continue;
      if (personKey && insideLongerQuote(compact, start, end)) continue;
      columns.push({ start, end, key, form });
    }
  }
  // 결과표의 긴 응답 이름을 기사에서 줄여 쓴 표현: 따옴표 속 말이나 "○○ 등 ○○"의 낱말이 순서대로 모두 한 칸 이름
  // 안에 들어 있으면 그 칸이다('유시민 등 강경파' → 유시민작가등강경파방향에동의, '이 대통령' → 이재명대통령방향에동의).
  // 한 표에서 한 칸만 맞을 때만 쓰고, 맞을 때만 초록으로 쓴다(columnVia "phrase").
  const longKeys = [...new Set(table.columnForms.map(f => f.key))].filter(k => k.length >= 6);
  if (longKeys.length) {
    for (const alts of responsePhrases(compact)) {
      for (const span of alts) {
        if (table.columnForms.some(f => f.form === span.text)) break;
        const hits = longKeys.filter(k => phraseFits(span.text, k));
        if (hits.length !== 1) continue;
        // 이미 그 칸 이름이 그대로 잡힌 자리면 그대로 둔다(확실한 연결을 약한 연결로 바꾸지 않음).
        if (!columns.some(c => c.key === hits[0] && c.start >= span.start && c.end <= span.end))
          columns.push({ start: span.start, end: span.end, key: hits[0], form: span.text, phrase: true });
        break;
      }
    }
  }
  columns = dropContained(columns).filter(c => !rows.some(r => r.start <= c.start && r.end >= c.end)).sort((a, b) => a.start - b.start);
  const titles = [];
  const title = squeeze(table.title);
  if (title.length >= 2) {
    // 제목 속 단어가 정당명·행 이름이면("국민의힘 당대표 적합도"의 "국민의힘") 표를 가리키는
    // 표현이 아니므로 제외한다(2026-11-21, 17358에서 이 때문에 엉뚱한 표와 비교해 빨강 오판).
    const tokens = String(table.title).split(/\s+/).map(squeeze).filter(t => t.length >= 4 && !labelForms.has(t));
    // 기사에서는 '장동혁 체제의 차기 총선 전망'을 '장동혁 체제 국민의힘 총선 승리 가능성'으로 쓴다.
    // "김민석 대표 체제로", "장 대표 체제로"처럼 직함이 끼거나 성만 쓰는 경우도(2026-11-22 TV조선·뷰스앤뉴스)
    const leader = title.match(/^([가-힣]{2,4})체제(?:의)?차기총선전망$/)?.[1];
    if (leader) tokens.push(`${leader}체제`, `${leader}대표체제`, `${leader}당대표체제`, `${leader[0]}대표체제`, `${leader[0]}체제`);
    // '절대 찍고 싶지 않은 정당' 표를 기사는 "'안 찍겠다' 민주 50.4%", "찍지 않겠다"로 줄여 쓴다(2026-12-05 QA 뉴스1 17388).
    if (/찍고싶지않은/.test(title)) tokens.push("안찍겠", "찍지않겠", "안찍을", "찍지않을");
    // 제목 대신 질문을 쓴 표(한길리서치 '문1) 선생님은 이재명 대통령의 국정수행에 대해 어떻게 평가하십니까?', 2026-12-23 17420)는 낱말마다
    // 조사가 붙어 있어("국정수행에") 기사의 "국정수행 긍정평가"와 맞지 않았다. 질문 낱말은 조사를 떼고, 질문 투 낱말은 뺀다.
    if (/[?？]$/.test(String(table.title).trim())) for (const word of String(table.title).split(/\s+/)) {
      const stem = squeeze(word).replace(/[?？]$/, "").replace(QUESTION_PARTICLE, "");
      if (stem.length >= 4 && !labelForms.has(stem) && !QUESTION_FILLER.test(stem)) tokens.push(stem);
    }
    for (const needle of new Set([title, ...tokens])) for (const at of findAll(compact, needle)) titles.push(at);
  }
  // 지지정당별 줄(더불어민주당·국민의힘·조국혁신당…)의 정당 이름이 나온 자리. 열 이름과 겹쳐 줄 표현에서 빠진 이름('혁신당' ⊂ 후보
  // '조국'과 겹침)도 넣는다. "민주당 지지층에선 … 순, 혁신당 조국 46.9%"처럼 앞에서 말한 집단이 중간에 바뀌었는지 볼 때만 쓴다(2026-12-08).
  const partyRows = [];
  for (const [key, label] of table.partyRowLabels || []) {
    for (const form of rowForms(label).forms) {
      if (form.length < 2) continue;
      for (const start of findAll(compact, form)) {
        if (form === "민주" && !isPartyMention(compact, form, start)) continue;
        partyRows.push({ start, end: start + form.length, key, form });
      }
    }
  }
  return { rows, columns, looseRows: dropContained(looseRows), partyRows: dropContained(partyRows), titles: titles.sort((a, b) => a - b), meanings: meaningMentions(table, compact) };
}

// 리얼미터 결과표는 전체 줄을 '◈전체◈'로 적는다(2026-12-06 천지일보 17383 "혁신당 8.5%"·"민주당 31.8%"가 전체 줄을 못 찾아 회색).
// 기호만 떼어 '전체' 줄로 본다. 다른 줄 이름은 그대로 둔다.
// 조원씨앤아이 '▣ 전체 ▣'(2026-12-17 17409 9쪽 정당 지지도: '지지 정당이 없거나 모른다는 응답은 13.2%'가 전체 줄을 못 찾아 회색)도 전체 줄이다.
// 표 제목 칸에 장 제목만 잡힌 경우(한길리서치 '4. 통계표'). lib/aicells.mjs도 같은 기준을 쓴다.
// 질문 낱말 끝 조사(긴 것부터)와, 표를 가리키지 않는 질문 투 낱말
const QUESTION_PARTICLE = /(?:으로서의|로서의|으로서|로서|에서는|에서|에게|에는|으로는|으로|에|의|은|는|이|가|을|를|과|와|로|도)$/;
const QUESTION_FILLER = /^(?:선생님|귀하|여러분|어떻게|어느|다음|무엇|누구|얼마나|평가하십니까|생각하십니까|지지하십니까|보십니까|하십니까|입니까|있습니까)/;
export const GENERIC_TABLE_TITLE = /^(?:통계표|결과표|표)$/;
const decoratedTotal = row => { const m = /^[\u25A0-\u25FF]+(전체|합계|계|총계)[\u25A0-\u25FF]+$/.exec(row); return m ? m[1] : row; };
function normalizeCell(v) {
  if (!Number.isFinite(v?.value)) return null;
  if (v.column_label) {
    // 한길리서치(2026-12-22 17419 강릉 보선): 단위 줄 '%'가 칸 이름에 붙어 "국민의힘후보%"로 읽힌다. 끝의 단위는 뗀다.
    // 표 제목이 없고 질문("문4) 귀하께선 … 어느 당 후보를 지지하시겠습니까?")만 있는 표는 질문을 제목으로 쓴다. 제목이 없으면 같은 이름 칸
    // ('잘모름'·'국민의힘')이 여러 표에 겹쳐 모두 회색이 됐다(표 제목 못 읽음 93%). 질문이 없는 예전 추출 결과는 그대로 둔다.
    // 첫 쪽 표는 장 제목 '4. 통계표'가 제목으로 잡힌다(2026-12-23 17420 5쪽 '문1) 국정수행'). 이런 장 제목은 제목이 없는 것으로 본다.
    const asked = (!v.table_title || GENERIC_TABLE_TITLE.test(squeeze(v.table_title))) && v.table_question;
    const column = asked ? squeeze(v.column_label).replace(/(?<=[가-힣A-Za-z)])\(?%\)?$/, "") : squeeze(v.column_label);
    const title = asked ? v.table_question : v.table_title || "";
    return { ...v, title, row: decoratedTotal(squeeze(v.row_label || "")), column };
  }
  // 표 구조 없이 "표 제목 / (행) / 열" 문맥만 있는 값(텍스트 추출 등)
  const parts = String(v.context || "").split(" / ").map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  return { ...v, title: parts[0], row: parts.length > 2 ? squeeze(parts[1]) : "전체", column: squeeze(parts.at(-1)) };
}

// 쪽을 넘기며 다시 찍힌 같은 표인지: 제목(괄호 설명 빼고)이 같고, 쪽이 이어지고(한 쪽 차이), 열 이름이 같고,
// '전체' 줄의 열별 값이 열 3개 이상에서 모두 같다. 하나라도 어긋나면 다른 표로 본다(회색 유지).
function sameTableRepeated(tables) {
  const unique = [...new Set(tables)];
  if (unique.length < 2) return false;
  const titleOf = t => squeeze(String(t.title || "").replace(/\(.*?\)/g, ""));
  if (unique.some(t => titleOf(t) !== titleOf(unique[0]))) return false;
  const pageOf = t => Math.min(...t.cells.map(c => c.page ?? Infinity));
  const pages = unique.map(pageOf).sort((a, b) => a - b);
  if (!Number.isFinite(pages[0]) || pages.some((p, i) => i && p - pages[i - 1] !== 1)) return false;
  const signature = t => {
    const total = new Map();
    for (const c of t.cells) if (TOTAL_ROW_LABELS.includes(c.row)) {
      if (total.has(c.column) && total.get(c.column) !== c.value) return null;
      total.set(c.column, c.value);
    }
    const columns = [...new Set(t.cells.map(c => c.column))].sort().join("|");
    return total.size >= 3 ? `${columns}#${[...total].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => `${k}=${v}`).join("|")}` : null;
  };
  const first = signature(unique[0]);
  return first != null && unique.every(t => signature(t) === first);
}

// 이름만 조금 다른 같은 응답(2026-12-30 담당자 17426 한국경제, "굉장히 위험"): 총선 가상 투표 표의 '조국혁신당후보'는 기사의 '조국혁신당'과
// 같은 응답이다. 한쪽 이름이 다른 쪽 이름에 '후보·후보자·지지'만 더 붙은 모양이면 같은 이름으로 본다.
export function sameAnswerName(a, b) {
  const x = String(a || ""), y = String(b || "");
  if (x.length < 2 || y.length < 2 || x === y) return x === y && x.length >= 2;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return long.startsWith(short) && /^(?:후보자?|후보지지|지지)$/.test(long.slice(short.length));
}
// 다른 표의 같은 집단(행)·같은 응답(이름만 조금 달라도) 칸 값이 기사 숫자와 정확히 같은지: 그러면 표를 잘못 골랐을 수 있어
// 빨강으로 단정하지 않는다(가상 투표 문단의 '조국혁신당 9.1%'를 정당지지도 표 7.2와 비교한 거짓 빨강).
function nameTwinIn(tables, cell, value, unit) {
  return tables.find(t => t.id !== cell.tableId && t.title !== cell.title && t.cells.some(c => c.row === cell.row && c.unit === unit
    && Math.abs(c.value - value) < 1e-9 && sameAnswerName(c.column, cell.column))) || null;
}
function buildTables(statistics, ownDates = null) {
  const byId = new Map();
  for (const raw of statistics?.table_values || []) {
    const cell = normalizeCell(raw);
    if (!cell) continue;
    const key = squeeze(cell.title);
    const id = raw.table_id ? `table/${raw.table_id}` : key ? `title/${key}` : `page/${cell.page}/${raw.table_index ?? 0}`;
    const label = cell.title || `${cell.page}쪽 표 ${1 + (raw.table_index ?? 0)}(제목 미확인)`;
    if (!byId.has(id)) byId.set(id, { title: cell.title, label, key, id, cells: [] });
    byId.get(id).cells.push({ ...cell, tableId: id });
  }
  // 표본 구성표(사례수·비율 칸뿐, NBS _3 6쪽 2026-12-17): '비율(%)'은 응답자 구성비라 응답 결과가 아니다. '▣ 전체 ▣'를 전체 줄로 알아보자
  // 기사 "부정평가(60%)"가 이 표의 전체 100%와 비교됐다. 비율 칸은 빼고 사례수 칸만 남긴다.
  for (const table of byId.values()) {
    const columns = [...new Set(table.cells.map(c => c.column))];
    const ratio = c => /^(?:비율|구성비)(?:\(%\))?$/.test(c);
    if (columns.some(ratio) && columns.every(c => ratio(c) || /사례수/.test(c))) table.cells = table.cells.filter(c => !ratio(c.column));
  }
  const tables = [...byId.values()].filter(t => t.cells.length);
  // 리서치뷰 추이표(2026-12-02 17388 7·11·12쪽): '전체' 줄 없이 'YYYY년 M월(m/d~d)' 월별 줄이 있으면, 등록 조사일과 같은 줄이 이번 조사(전체)다.
  if (ownDates?.dates?.length) for (const table of tables) {
    if (table.cells.some(c => TOTAL_ROW_LABELS.includes(c.row))) continue;
    const current = [...new Set(table.cells.filter(c => isCurrentPeriod(periodOfRow(c.row_label || c.row), ownDates)).map(c => c.row))];
    if (current.length === 1) for (const c of table.cells) if (c.row === current[0]) { c.row = TOTAL_ROW_LABELS[0]; c.periodTotal = true; }
  }
  tables.forEach(prepareTable);
  return tables;
}

// ---------------------------------------------------------------- 등록현황(_1.pdf) 값

export function registrationText(pdfs) {
  return (pdfs.registration?.pages || []).filter(p => p.method !== "extraction_failed")
    .map(p => p.text).join(" ").replace(/\s+/g, " ");
}

const REGISTRATION_FIELDS = {
  response_rate: { label: "응답률", patterns: [/전체\s*응답률\s*(\d+(?:\.\d+)?)\s*%/, /응답률[^%\d]{0,30}?(\d+(?:\.\d+)?)\s*%/] },
  contact_rate: { label: "접촉률", patterns: [/전체\s*접촉률\s*(\d+(?:\.\d+)?)\s*%/, /접촉률[^%\d]{0,30}?(\d+(?:\.\d+)?)\s*%/] },
  margin: { label: "표본오차", patterns: [/±\s*(\d+(?:\.\d+)?)\s*%\s*[pP]?/] },
  confidence: { label: "신뢰수준", patterns: [/(\d+(?:\.\d+)?)\s*%\s*신뢰\s*수준/] },
  wireless: { label: "무선 비율", patterns: [/무선\s*(\d+(?:\.\d+)?)\s*%/] },
  wired: { label: "유선 비율", patterns: [/유선\s*(\d+(?:\.\d+)?)\s*%/] },
  // 조사방법별 비율(2026-12-22 실제 검토 17412 "무선전화 100% 자동응답 방식 100%로 실시됐다"): 등록현황 "무선 ARS 조사방법 1 100 %".
  ars: { label: "ARS(자동응답) 비율", patterns: [/ARS\s*조사방법\s*\d\s*(\d+(?:\.\d+)?)\s*%/] },
  interview: { label: "전화면접 비율", patterns: [/전화\s*면접\s*조사방법\s*\d\s*(\d+(?:\.\d+)?)\s*%/] },
  sample: { label: "표본의 크기(전체)", patterns: [/표본의\s*크기[\s\S]{0,200}?전체\s*([\d,]+)/, /응답완료\s*사례수\s*\(I\)\s*(?:합계\s*)?([\d,]+)/] },
};

export function registrationValue(text, field) {
  for (const pattern of REGISTRATION_FIELDS[field].patterns) {
    const m = text.match(pattern);
    if (!m) continue;
    // 표본 크기는 "표본의 크기 … 전체 1002" 전체가 아니라 값이 있는 "전체 1002" 부분을 PDF에 표시한다.
    const raw = field === "sample" ? `전체 ${m[1]}` : m[0].trim();
    return { value: Number(m[1].replace(/,/g, "")), raw };
  }
  return null;
}

// "대구·경북의 실제 응답자는"·"20대 응답자는"·"여성 표본은"처럼 집단 이름 뒤에 오는 응답자 수 표현
const SUBGROUP_RESPONDENTS = new RegExp(`(?:(?:${REGION_NAMES.join("|")})(?:\\s*[·/,]\\s*(?:${REGION_NAMES.join("|")}))*(?:\\s*지역|권)?|[2-7]0\\s*대(?:\\s*이상|\\s*이하)?|남성|여성|남자|여자|지지층)\\s*(?:의|에서|에서는|에서의)?\\s*(?:실제\\s*)?(?:응답자|응답\\s*인원|표본|사례)\\s*(?:수)?\\s*(?:은|는|이|가|도)?\\s*$`);
const SUBGROUP_SIZE_GAP = /^(?:의|에서|에서는|에서의)?(?:실제)?(?:응답자|응답인원|표본|사례)(?:수)?(?:은|는|이|가|도)?$/;

// 숫자 앞뒤 글자로 조사방법 수치인지 판단한다.
function methodologyField(text, sentence, number, numbers, multiSurvey = false) {
  const after = text.slice(number.index + number.raw.length, sentence.end);
  // "표본오차 95%에 신뢰수준 ±3.1%p"·"표본오차 95%·신뢰수준 ±3.1%p"(2026-12-22 담당자 요청: 낱말 순서를 섞어 쓴 기사)와
  // "95% 신뢰구간"(갤럽·NBS 설명)도 신뢰수준이다.
  if (number.unit === "%" && /^\s*(?:에|의|[·,])?\s*신뢰\s*(?:수준|구간)/.test(after)) return "confidence";
  const previousEnd = Math.max(sentence.start, ...numbers.filter(n => n.index < number.index && n.index >= sentence.start).map(n => n.index + n.raw.length));
  const tail = text.slice(previousEnd, number.index).slice(-30);
  // "신뢰수준 95%에 표본오차는"·"신뢰수준은 95%"처럼 낱말이 숫자 바로 앞에 오는 경우.
  if (number.unit === "%" && /신뢰\s*수준\s*(?:은|는|이|이며)?\s*$/.test(tail)) return "confidence";
  // "오차범위 밖 26.9%p 앞서"의 %p는 표본오차가 아니라 두 응답의 격차(2026-11-21 에브리뉴스 48877)
  if (number.unit === "%p" && (/±\s*$/.test(tail) || (/오차/.test(tail) && !/오차\s*범위\s*(?:밖|내|안|이내|를|에서)/.test(tail)))) return "margin";
  if (number.unit === "명") {
    // "국민 10명 중 6명"·"3명 가운데 1명"은 표본 수가 아니라 비율 표현(2026-11-21, 천지일보 3449950)
    if (/^\s*(?:중|가운데)/.test(after) || /\d\s*명\s*(?:중|가운데)\s*$/.test(tail)) return null;
    // "국민의힘(398명)"·"표본이 50명 미만"·"1명씩 추천"은 전체 표본 수가 아니다(2026-11-22, 디지털타임스·위키트리).
    // "응답자 과반으로 500명을 넘긴 국민의힘 지지층(517명)"(2026-12-15 디지털타임스 17401)처럼 '을/를' 뒤의 넘·웃돌·돌파도 기준값이다.
    if (/\(\s*$/.test(tail) || /^\s*(?:씩|미만|이하|이상|초과|가량|정도|안팎|내외|넘|남짓)/.test(after) || /^\s*[을를]\s*(?:넘|웃돌|상회|돌파|밑돌|하회)/.test(after)) return null;
    const near = tail.slice(-14);
    // "대구·경북의 실제 응답자는 88명"(2026-12-07 경북매일 17393)은 전체 표본이 아니라 그 집단의 사례수다(전체와 비교해 거짓 빨강이었음).
    if (SUBGROUP_RESPONDENTS.test(tail)) return null;
    // "더불어민주당 지지층 336명을 대상으로 한 조사에서"(2026-12-13 TV조선 17400)도 그 집단의 사례수다.
    // "부정평가자 540명을 대상으로 이유를 물은 결과"(2026-12-13 톱스타뉴스 17400)도 같다.
    if (/(?:지지층|지지자|성향층|무당층|평가자|응답자\s*중)\s*(?:의|에서|에서는)?\s*$/.test(near)) return null;
    if (/전국\s*$/.test(near) && /^\s*[/|·]\s*(?:표본\s*오차|오차\s*범위|응답률|접촉률)/.test(after)) return "sample";
    // "리얼미터(10~11일, 1012명, 무선 ARS, 응답률 2.8%)"(2026-12-21 한국경제): 조사 개요 괄호 속 '날짜, ○명, 방법·응답률'의 ○명은 표본 수다.
    if (/\(\s*[^()]{0,12}\d{1,2}\s*[~～∼〜\-–]\s*\d{1,2}\s*일\s*[,·]\s*$/.test(tail) && /^\s*[,·][^()]{0,30}(?:ARS|자동\s*응답|전화|면접|응답률)/i.test(after)) return "sample";
    // 여러 조사 기사의 "같은 기간 1007명에게 물은 ARS 조사"(2026-11-23). 조사 1개 기사의 판정은 바꾸지 않는다.
    if (multiSurvey && /^\s*에게\s*(?:물|질문|조사)/.test(after)) return "sample";
    // "전국 만 18세 이상 1천7명에게"(2026-12-07 청년일보 17393): 성인 전체를 뜻하는 '만 18세 이상'도 표본 수 표지다.
    // ('60세 이상 312명'은 연령 집단이라 18·19세만.)
    if (/(?:^|[^\d])1[89]\s*세\s*이상\s*$/.test(near)) return "sample";
    if (/남녀|성인|유권자|국민|주민|대상|표본|응답자/.test(near) || /^\s*을?\s*(대상|상대)/.test(after) || /^\s*\(/.test(after) && /표본/.test(near)) return "sample";
    return null;
  }
  if (number.unit !== "%") return null;
  // "자동응답 방식 100%로 실시됐다"·"전화면접 100%로 진행"(2026-12-22): 방법 이름 바로 뒤 숫자이고 뒤에 '실시·진행'이 올 때만 조사방법 비율이다.
  // "전화면접 55.4%, ARS 59.0%로 집계됐다"(방법별 결과)는 뒤에 '실시·진행'이 없어 해당하지 않는다.
  if (/^\s*(?:로|으로)?\s*(?:실시|진행|시행|이뤄|이루어)/.test(after)) {
    if (/(?:ARS|자동\s*응답)\s*(?:\(\s*ARS\s*\)\s*)?(?:전화\s*)?(?:방식|조사)?\s*(?:이|가|은|는)?\s*$/i.test(tail)) return "ars";
    if (/전화\s*면접\s*(?:방식|조사)?\s*(?:이|가|은|는)?\s*$/.test(tail)) return "interview";
  }
  // "휴대전화 100%에서 무작위로 추출"(2026-11-22 올리서치)
  if (/휴대\s*전화\s*$/.test(tail) && /^\s*(?:에서\s*)?(?:무작위|자동\s*응답|ARS)/i.test(after)) return "wireless";
  const keywords = [["응답률", "response_rate"], ["접촉률", "contact_rate"], ["무선", "wireless"], ["유선", "wired"]];
  let best = null;
  for (const [word, field] of keywords) {
    const at = tail.lastIndexOf(word);
    if (at >= 0 && (!best || at > best.at)) best = { at, field };
  }
  if (!best) return null;
  // "'없다'는 응답률은 41%에 달했다"(2026-12-09 미디어스 갤럽 17392): 응답 이름 바로 뒤의 '응답률'은 그 응답을 고른 비율이지
  // 조사 응답률이 아니다. "장관직에 '적합하다'고 했던 응답률 16%"(2026-12-13 연합뉴스·MBC 17400)도 같다.
  // "적합 응답률은 각각 22%, 13%"·"부적합 응답률은 43%"(2026-12-13 전자신문·헤럴드경제 17400): 응답 이름 바로 뒤의 '응답률'도 같다.
  // "18~29세의 탄핵 기각 응답률이 65%"(2026-12-24 JIBS NBS 17424, 담당자 의견 — 조사 응답률 15.7%와 비교한 거짓 빨강),
  // "가장 높은 응답률", "30대의 반대 응답률": 응답 이름·높고 낮음·집단 이름 뒤의 '응답률'은 그 응답을 고른 비율이다.
  if (best.field === "response_rate" && (/(?:적합|부적합|찬성|반대|긍정|부정|지지|동의|비동의|유보|기각|인용|파면|탄핵|유지|선호|호감|비호감|신뢰|불신|만족|불만족|공감|비공감|높은|낮은)\s*$/.test(tail.slice(0, best.at))
    || /(?:\d+\s*[~∼〜\-–]\s*\d+\s*세|\d+\s*대|세\s*이상|지지층|지지자|[가-힣]층)(?:의|에서|은|는)?\s*[가-힣\s]{0,12}$/.test(tail.slice(0, best.at)))) return null;
  if (best.field === "response_rate" && /(?:['"‘’“”]\s*(?:이?라?는|은|의)?|[가-힣](?:다|라)는|[가-힣](?:다|라)['"‘’“”]?\s*고\s*(?:했던|한|답한|응답한|본|밝힌)|(?:없음|모름|무응답|유보)(?:이라는|의)?)\s*$/.test(tail.slice(0, best.at))) return null;
  // "1002명(무선 ARS)에게 물었더니 민주당 35.3%"처럼 그 말과 숫자 사이에 다른 내용이 끼면 조사방법 수치가 아니다.
  const word = keywords.find(([, f]) => f === best.field)[0];
  const between = tail.slice(best.at + word.length).replace(/전화|휴대|번호|비율|비중|방식|조사|자동응답|면접|가상|ARS|RDD|응답|[은는이가의로으로에서도율률]|[\s\d.,%()~:·\-]/gi, "");
  return between.length > 2 ? null : best.field;
}

// 한 기사가 두 조사(예: 국정수행 지지도 조사·정당 지지도 조사)의 조사방법을 함께 적은 경우(2026-12-03 매일신문):
// "국정수행 지지도 조사의 표본오차는 ±2.0%포인트, 정당 지지도 조사의 표본오차는 ±3.1%포인트다. 응답률은 각각 2.6%, 2.9%였다."
// 숫자가 어느 조사의 것인지 문장 속 조사 이름으로 정한다. 등록현황 조사 이름(선거명·여론조사 명칭)과 맞는 이름이 하나는
// 있어야 쓴다. 반환: "own" | "other" | null(모름).
// "대통령 국정 수행 평가 조사 표본오차는"처럼 '조사' 바로 뒤에 다른 낱말이 와도 조사 이름으로 읽는다(2026-12-03 17383).
// "대통령 국정수행 평가의 응답률은 2.5%"(2026-12-07 한국경제 17393)처럼 '조사' 없이 주제 이름 뒤에 바로 응답률·표본오차가 와도 같다.
const SURVEY_TOPIC = /([가-힣A-Za-z·]+(?:\s+[가-힣A-Za-z·]+){0,3}?)\s*(?:조사(?:의|는|에서|에선|에서는|결과|\s)|의\s*(?=응답률|표본\s*오차))/g;
const TOPIC_END = /(?:지지도|지지율|평가|적합도|선호도|호감도|신뢰도)$/;
function surveyOfMethodNumber(articleText, sentences, sentenceIndex, number, registration) {
  const sentence = sentences[sentenceIndex];
  if (!sentence) return null;
  const name = squeeze((registration.match(/선거명[\s\S]{0,160}?조사의뢰자/) || [""])[0]);
  if (!name) return null;
  const from = sentenceIndex > 0 && sentences[sentenceIndex - 1].paragraph === sentence.paragraph ? sentences[sentenceIndex - 1].start : sentence.start;
  const topicsIn = (start, end) => {
    const list = [];
    for (const m of articleText.slice(start, end).matchAll(SURVEY_TOPIC)) {
      // "대통령 국정수행 지지도" → 끝이 '지지도'처럼 조사 주제로 끝나는 가장 짧은 꼬리 이름
      const words = m[1].trim().split(/\s+/);
      let topic = null;
      for (let k = words.length - 1; k >= 0 && !topic; k--) { const t = squeeze(words.slice(k).join("")); if (TOPIC_END.test(t) && t.length >= 4) topic = t; }
      // 같은 문장 안에서 같은 이름이 거듭 나온 것만 하나로 본다(다른 문장에 다시 나온 이름은 따로 센다).
      const prev = list.at(-1), at = start + m.index;
      if (topic && !(prev?.topic === topic && !/[.!?](?:\s|$)/.test(articleText.slice(prev.at, at)))) list.push({ topic, at, own: name.includes(topic) });
    }
    return list;
  };
  // 이번 조사 이름과 다른 조사 이름이 기사 어딘가에 둘 다 나와야 나눈다(2026-12-03: 같은 문단에 둘 다 있어야 하던 것을 기사 전체로).
  const all = topicsIn(0, articleText.length);
  if (!all.some(t => t.own) || !all.some(t => !t.own)) return null;
  const topics = topicsIn(from, sentence.end);
  const before = articleText.slice(sentence.start, number.index);
  const each = before.lastIndexOf("각각");
  if (each >= 0 && !/[.!?]/.test(before.slice(each))) {
    // "각각 2.6%, 2.9%": 몇 번째 숫자인지 세어 조사 이름 순서와 짝짓는다(개수가 같을 때만).
    const listed = [...articleText.slice(sentence.start + each, sentence.end).matchAll(/\d+(?:\.\d+)?\s*%/g)];
    const k = listed.findIndex(m => sentence.start + each + m.index === number.index);
    const named = topics.filter(t => t.at < sentence.start + each);
    if (k < 0 || listed.length !== named.length) return null;
    return named[k].own ? "own" : "other";
  }
  // 같은 문장 안에서 숫자 바로 앞의 조사 이름
  const last = topics.filter(t => t.at >= sentence.start && t.at < number.index).at(-1);
  return last ? (last.own ? "own" : "other") : null;
}

// "무당층은 26%였다"의 '층은'처럼, 비교하는 칸(열) 이름 자체가 하위집단 표현으로 잡히지 않게 그 이름을 지운다.
function withoutLabels(text, labels) {
  let out = text;
  for (const label of labels) {
    const name = String(label || "").replace(/\s+/g, "").replace(/[\u4e00-\u9fff]+$/, "");
    if (name.length >= 2) out = out.split(name).join(" ");
  }
  return out;
}

function tolerance(number) {
  if (number.unit === "명") return 0;
  const decimals = (number.raw.match(/\.(\d+)/)?.[1] || "").length;
  return 0.5 * 10 ** (-decimals) + 1e-9;
}

// ---------------------------------------------------------------- 대조

const OTHER_POLL_CUE = /지난\s*(?:대선|총선|지방선거|지선|선거|조사|주|달|번|해)|직전\s*조사|이전\s*조사|대비|전주|전월|득표|당시/;
// "3개월 전과 비교하면 … 각각 1%p, 3%p, 2%p 상승"(2026-12-05 갤럽 17392)의 '○개월 전·○주 전'도 지난 시점이다.
// "지난해 12월 4주 차 조사와 비교하면 부동산·주거 안정 응답이 6%p 늘었다"(2026-12-24 불교21 NBS 17424): 지난해·작년·전년, 또는
// '○○ 조사와 비교하면'도 지난 조사와 견준 증감이다(앞 문장 두 수치 14%·8%의 차이로 잘못 맞춰 거짓 초록). %p 숫자에만 쓴다.
const PRIOR_PERIOD_CUE = /(?:지난|직전|이전)\s*(?:조사|주|달|번)|전주|전월|\d+\s*(?:개월|주|달|년)\s*전(?:과|보다|에|대비|의|\s)|(?:지난해|작년|전년)[^.!?]{0,20}?(?:조사|대비|보다|비교|와|과)|조사\s*(?:\([^)]*\))?\s*(?:와|과)\s*비교/;
// "국정운영을 부정적으로 평가한 응답자 가운데 85.9%는 …", "탄핵에 반대하는 응답자의 95.0%가 …", "긍정 평가한 응답자는 '공소 취소' 60.4%"
// (2026-12-16 담당자 17408 더퍼블릭·펜앤마이크·위키트리): 다른 문항의 응답으로 나눈 집단(교차 집계)이다. 전체 행과 비교해 빨강으로 단정하지 않는다.
const SUBGROUP_CUE = /지지층|지지자|응답자\s*(?:중|가운데)|(?:답한|응답한|평가한|반대하는|찬성하는|반대한|찬성한|고른|선택한|꼽은)\s*(?:응답자|사람|이들|집단|층)|응답한\s*집단|평가층|층에서|층은|층의|세대|연령|지역|성별|남성|여성|\d{2}\s*대|권에서|권은/;
// "부정평가가 70%를 웃돈"·"40대마저 부정평가 70% 선을 넘겼다"(2026-12-22 담당자 17412 중앙신문·위키트리: 40대 71.5%와 비교해 거짓 빨강)도 기준선이다.
// "'기대한다'가 30%에도 미치지 못했다"·"40%를 넘지 못했다"·"과반에 미달"처럼 기준선과 견준 숫자도 칸 값이 아니다(2026-12-03 굿모닝충청).
const APPROX_AFTER = /^\s*(?:를|을|이|가|에|에도|도|은|는|에는|을\s*채)?\s*(?:웃[돌돈도]|넘|상회|밑[돌돈도]|하회|육박|이상|이하|미만|초과|안팎|가량|정도|내외|가까이|근접|달하|달했|미치|못\s*미|미달|돌파|안\s*되|되지|못\s*넘|선\s*(?:을|를|이|에|도|은|마저|까지)?\s*(?:위|아래|넘|웃|밑|돌파|무너|붕괴|깨|회복|진입|근접|육박|상회|하회))/;
// "4050 지지 40% 붕괴"(2026-12-22 실제 검토 17411 제목): 10 단위 숫자 바로 뒤 붕괴·무너·깨져도 기준선이다.
const ROUND_EDGE_AFTER = /^\s*(?:붕괴|무너|깨[졌져지]|아래로|밑으로|위로|이하로|이상으로|선\s*아래|대\s*아래|까지\s*(?:오르|오른|올라|올랐|치솟|떨어|내려|내린|하락|상승|추락|급락|급등|밀려))/;
const NO_ANSWER_AFTER = /^\s*(?:는|은|가|이)?\s*(?:답하지|응답하지|답을\s*하지|대답하지|무응답이었|모른다고|잘\s*모르겠다고)/;
const TOTAL_AVERAGE_BEFORE = /(?:전국|전체)\s*평균\s*(?:은|는|이|인|치)?\s*\(?\s*$/;
const APPROX_BEFORE = /(?:약|대략|거의)\s*$/;
// 갤럽 '1월(2~5주) 통합', 여론조사꽃 '11월(11/06~11/28) 통합'·'ARS 11월 통합 정당지지도' 같은 월별 통합 쪽(2026-12-01)
const MONTHLY_PAGE = /\d{1,2}\s*월\s*(?:\([^()]*\)\s*)?통합/;
const MONTHLY_CUE = /통합|월간|월별|월\s*평균/;                              // 기사가 통합 값을 말하는 문장
const RANGE_AFTER = /^\s*(?:[초중후]\s*반|[~～∼〜–]\s*\d)/;              // "40% 초반대", "39%~41%"의 앞 값
const RANGE_BEFORE = /\d\s*(?:%\s*[~～∼〜–\-]|[~～∼〜–])\s*$/;          // "39%~41%"·"39~41%"의 뒤 값
const AUX_TIGHT = /^(?:은|는|이|가|도)?(?:전주|지난주|직전조사|직전|전월|지난달|전주보다|지난주보다|전주대비|지난주대비)?\d+(?:\.\d+)?%?p(?:포인트)?(?:내린|오른|하락한|상승한|떨어진|낮아진|높아진|빠진|반등한|급락한|급등한|증가한|감소한|줄어든|늘어난|만회한|이탈한|이탈해|내려|올라|하락해|상승해|떨어져|빠져|줄어|늘어)$/;
// 2026-12-23 QA: "무당층은 1.6%p 늘어난 9.8%"·"0.4%p 줄어 2.2%"·"3.0%포인트 낮아졌다"·"9.5%p 이탈한"·"5.1%p 꺾인"도 증감이다.
// (격차가 '벌어졌다·좁혀졌다'는 이번 조사 격차일 수 있어 넣지 않는다.)
const CHANGE_CUE = /하락|상승|증가|감소|올랐|내렸|떨어|늘었|줄었|오른|내린|반등|급등|급락|늘어|줄어|높아졌|낮아졌|높아진|낮아진|내려갔|올라갔|뛰었|뛴|이탈|빠졌|빠진|꺾/;

const REASON_CONTINUE = /뒤를\s*이|뒤따|이어|순으로|순이었|순이다|다음으로/;
// 평가 이유 목록의 긍정/부정 방향(2026-11-27). 숫자 앞(같은 문장)의 가장 가까운 표현, 없으면 같은 문단 앞 문장의
// 마지막 표현으로 정한다. 따옴표 안의 항목 이름('전반적으로 잘한다')은 방향 표현으로 보지 않는다. 모르면 null.
const POLARITY_CUE = /긍정|잘하고\s*있|잘한다고|잘하는\s*이유|부정|잘못하고\s*있|잘못한다고|잘못하는\s*이유/g;
const withoutQuotes = text => text.replace(/[‘'“"][^‘’'“”"\n]{0,30}[’'”"]/g, m => " ".repeat(m.length));
const cuePolarity = text => { const last = [...withoutQuotes(text).matchAll(POLARITY_CUE)].at(-1)?.[0]; return last ? (/긍정|잘하/.test(last) ? "긍정" : "부정") : null; };
export const titlePolarity = title => /긍정/.test(title || "") ? "긍정" : /부정/.test(title || "") ? "부정" : null;
export function reasonPolarity(articleText, sentences, index) {
  const at = sentences.findIndex(s => index >= s.start && index < s.end);
  if (at < 0) return null;
  const own = cuePolarity(articleText.slice(sentences[at].start, index));
  if (own) return own;
  const previous = sentences[at - 1];
  return previous && previous.paragraph === sentences[at].paragraph ? cuePolarity(articleText.slice(previous.start, previous.end)) : null;
}

function cellLabel(table, cell) {
  return `${table.title || "표"} / ${cell.row_label || cell.row} / ${cell.column_label || cell.column}, ${cell.page}쪽`;
}

const cellEvidence = cell => ({ role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text",
  table: cell.title, tableId: cell.tableId, row: cell.row_label || cell.row, column: cell.column_label || cell.column,
  ...(cell.source === "ai_page" ? { aiPage: true } : {}) });

function evidenceCandidates(cells) {
  const pointers = new Map();
  for (const cell of cells) {
    if (!cell.title || !cell.rect || (cell.source && cell.source !== "detected_table")) continue;
    pointers.set(`${cell.page}/${cell.rect.join(",")}`, cellEvidence(cell));
    if (pointers.size > 12) return {};
  }
  return pointers.size > 1 ? { comparisonCandidates: [...pointers.values()] } : {};
}

// 지난 조사와의 비교 값인지: %p 증감, "→" 앞의 지난 값, ↑↓ 표시, +/− 부호, "(27.8%→43.5%)"의 앞 값.
function isChangeValue(text, n) {
  if (n.unit === "%p") return true;
  const after = text.slice(n.index + n.raw.length, n.index + n.raw.length + 16), before = text.slice(Math.max(0, n.index - 2), n.index);
  // "▲조국혁신당 8.5% ▲개혁신당 2.5%"(2026-12-03 민주신문)의 ▲는 다음 항목의 나열 기호다(뒤에 이름이 오면 증감 아님).
  return /^\s*(?:→|->|⇒|➝|➡|[↑↓]|[▲▼](?!\s*[가-힣A-Za-z]))/.test(after) || /[+＋−]\s*$/.test(before) || PRIOR_FROM.test(after)
    || (n.unit === "%" && PERCENT_AS_CHANGE.test(text.slice(n.index + n.raw.length, n.index + n.raw.length + 40)));
}
// "민주당 지지율이 13.0% 급락해 37.4%에 그쳤다"(2026-12-13 QA, 아시아경제 17393): %p를 %로 적은 증감 폭이다. 숫자 바로 뒤에
// 오르내림 말이 오고 곧이어 이번 값(% 숫자)이 나올 때만 그렇게 본다("50%로 하락"처럼 '로'가 붙은 값은 이번 값이라 해당 없음).
// "국민의힘은 2% 오른 28%로"(2026-12-30 매일경제 17424): 꾸미는 말(오른·내린·떨어진…)로 이어도 같다.
const PERCENT_AS_CHANGE = /^\s*(?:(?:급락|하락|상승|급등|증가|감소|폭락|폭등|반등)(?:해|하여|하며|하면서|한|했고|해서)|(?:올라|내려|떨어져|빠져|뛰어|줄어|늘어)(?:서)?|오른|내린|떨어진|빠진|뛴|줄어든|늘어난|높아진|낮아진)\s*[^%.!?\n]{0,14}?\d+(?:\.\d+)?\s*%(?!\s*p|\s*포인트)/;
// "긍정 평가는 36.5%에서 37.5%로"의 앞 값(36.5%)은 지난 조사 결과다(2026-11-22 뉴스토마토 17322).
// 사이에 날짜 같은 말이 끼어도 같다: "지난 8월 10~11일 79.8%에서 지난 23~24일 60.2%로"(2026-12-03 17378). 사이 말은 % 숫자·문장 끝 없이 30자까지.
// "3개월 전 조사와 비교하면 한동훈은 9%에서 10%, 오세훈은 5%에서 8%"(2026-12-05 톱스타뉴스 17392)처럼 '로' 없이 쉼표로 이어도 앞 값은 지난 값.
const PRIOR_FROM = /^\s*에서\s*[^%.!?\n]{0,30}?\d+(?:\.\d+)?\s*%\s*(?:로|으로|,)/;
// "부정평가는 61.4%에서 6.9%p 상승했다"(2026-12-17 17409): '○%에서 ○%p 올랐다·떨어졌다'의 앞 값도 지난 조사 값이다.
const PRIOR_FROM_DELTA = /^\s*에서\s*\d+(?:\.\d+)?\s*%\s*(?:p|P|포인트)\s*(?:\(p\))?\s*(?:상승|하락|올|늘|줄|떨어|내렸|내려|내린|빠|급등|급락|증가|감소|높아|낮아|뛰|확대|축소|오른|커|좁)/;

// 본문 뒤(또는 중간)에 붙은 '관련기사'·'이 기자의 최신글' 같은 다른 기사 제목 목록. 이 줄들의 숫자는 이 기사의
// 수치가 아니므로 대조하지 않는다(2026-11-22 뉴스토마토 17322 — "(정기여론조사)③…"반대" 43.8%"가 빨강 오판).
// 머리말 줄 뒤로 이어지는 짧은 제목 줄만 빼고, 본문 문장("…했습니다.")이 다시 나오면 거기서 멈춘다.
const RELATED_HEADING = /^(?:관련\s*기사|관련\s*뉴스|이\s*기자의\s*(?:최신글|다른\s*기사)|기자의\s*다른\s*기사|많이\s*본\s*(?:뉴스|기사)|인기\s*(?:뉴스|기사)|함께\s*볼만한\s*뉴스|추천\s*기사|주요\s*뉴스|이\s*시간\s*주요\s*뉴스|최신\s*뉴스|댓글\s*\d*|출처|참고\s*기사)\s*$/;
// "출처" 아래 "1." "尹 지지율 … 국힘 32% [한국갤럽]"처럼 번호 붙은 다른 기사 제목 목록(2026-12-02 회귀 점검, 갤럽 17380 AI 요약 기사).
function relatedRanges(text) {
  const ranges = [];
  let open = null;
  for (const line of text.matchAll(/[^\n]*/g)) {
    const s = line[0].trim();
    if (RELATED_HEADING.test(s)) { if (!open) open = line.index; continue; }
    if (open === null || !s) continue;
    if (s.length >= 40 && /[다요]\s*[.!?]["”’']?\s*$/.test(s)) { ranges.push([open, line.index]); open = null; }
  }
  if (open !== null) ranges.push([open, text.length]);
  return ranges;
}

// 집단 종류: 성별·연령·그 밖(지역·지지층 등). 성별이나 연령이 다른 종류와 붙으면 교차 집단이다.
const groupKind = key => /^(?:남|여)(?:성|자)?$/.test(key) ? "gender" : /\d+\s*(?:대|세)|이상|이하/.test(key) ? "age" : "other";
const AGE_BEFORE = /(?:\d{2}대(?:이하|이상)?|\d{2}[~∼\-]\d{2}세|\d{2}세이상)$/, GENDER_BEFORE = /(?:남성|여성|남자|여자)$/;
function crossGroup(a, b) {
  const ka = groupKind(a), kb = groupKind(b);
  return ka !== kb && (ka !== "other" || kb !== "other");
}

// 전체 표 제목과 문항을 구별할 수 있는 주제 표현으로 문단의 문항을 찾는다.
function questionContexts(tables, compact, map, sentences, reassignedTitles) {
  const topicExpressions = ["국정운영", "직무수행", "정당지지도", "대척점", "검찰개혁"];
  const anchors = [];
  for (const table of tables) {
    if (!table.key) continue;
    const forms = [table.key, table.key.replace(/(?:찬반|여부)$/, "")];
    for (const phrase of topicExpressions) if (table.key.includes(phrase)) forms.push(phrase);
    if (table.key.includes("정당지지도")) forms.push("정당지지율");
    for (const form of new Set(forms.filter(s => s.length >= 3))) {
      // 다른 표 이름에 들어 있는 말은 이 표를 가리키지 않는다. 단 이 표 이름 전체와 정확히 같으면 이 표다
      // (2026-12-02 리서치뷰: 8쪽 '정당지지도' ↔ 10쪽 '정당지지도 추이'. 기사의 "정당지지도 추이"는 긴 쪽이 이긴다).
      if (tables.some(other => other !== table && other.key.includes(form) && !(form === table.key && other.key !== form))) continue;
      for (const at of findAll(compact, form)) anchors.push({ start: at, end: at + form.length, key: table.key, table });
    }
  }
  const distinct = dropContained([...anchors.filter(anchor => !reassignedTitles.some(title => title.from === anchor.table && title.start <= anchor.start && anchor.end <= title.end)), ...reassignedTitles]);
  let active = null;
  return sentences.map(sentence => {
    const start = toCompact(map, sentence.start), end = toCompact(map, sentence.end);
    const direct = new Set(distinct.filter(a => a.start >= start && a.end <= end).map(a => a.table));
    if (direct.size > 1) { active = null; return null; }
    if (direct.size === 1) {
      const [table] = direct;
      active = { table, sentence };
      return { table, explicit: true };
    }
    if (active && sentence.paragraph - active.sentence.paragraph <= 3 && sentence.start - active.sentence.end <= 600) {
      return { table: active.table, explicit: false };
    }
    return null;
  });
}

// 이 발언이 어느 문항인지 확인된 경우에만 축약된 응답을 사용한다.
function questionResponseForms(table) {
  const byForm = new Map();
  const add = (form, key) => {
    if (!byForm.has(form)) byForm.set(form, new Set());
    byForm.get(form).add(key);
  };
  for (const { form, key } of table.columnForms) add(form, key);
  for (const key of new Set(table.cells.map(cell => cell.column))) {
    const direction = key.match(/^([가-힣]{3})(대통령|작가|대표|의원)(.*)방향에동의$/);
    if (!direction) continue;
    const [, name, role, description] = direction;
    for (const who of [name, name + role, name[0] + role]) {
      add(who, key);
      for (const particle of ["", "의"]) add(`${who}${description}${particle}방향에동의`, key);
    }
  }
  const existing = new Set(table.columnForms.map(f => f.form));
  return [...byForm].flatMap(([form, keys]) => keys.size === 1 && !existing.has(form) ? [{ form, key: [...keys][0] }] : []);
}

const RESPONSE_GAP = /^[\s'"‘’“”()\[\]]*(?:(?:은|는|이|가|의|도|지지율(?:은|이)?|응답(?:은|이)?)[\s'"‘’“”()\[\]]*)?$/;
const PERSON_ROLE_GAP = /^(?:전|현)?(?:(?:더불어)?민주당|국민의힘|조국혁신당|무소속|경기|서울|부산)?(?:대표|전대표|의원|전의원|시장|지사|작가|원장|교수|위원장|장관|총리|후보)(?:는|은|이|가)?$/;

function contextualResponse(compact, columns, start, end, numberStart, numberEnd, numberPositions) {
  const before = columns.filter(c => c.start >= start && c.end <= numberStart && numberStart - c.end <= 20
    && (RESPONSE_GAP.test(compact.slice(c.end, numberStart)) || (/^[가-힣]{3}$/.test(c.key) && !NOT_PERSON.test(c.key) && PERSON_ROLE_GAP.test(compact.slice(c.end, numberStart)))));
  const leading = before.sort((a, b) => b.end - a.end || a.start - b.start)[0];
  const after = columns.find(c => c.start >= numberEnd && c.end <= end && c.start - numberEnd <= 4
    && /^(?:는|은|이|가)['"‘’“”]?$/.test(compact.slice(numberEnd, c.start))
    && !numberPositions.some(p => p >= c.end && p <= c.end + 3 && RESPONSE_GAP.test(compact.slice(c.end, p))));
  const nearest = leading || after;
  return nearest && !columns.some(c => c.start === nearest.start && c.end === nearest.end && c.key !== nearest.key) ? nearest : null;
}

// "한동훈 선호 기반은 중도층(13%)-약보수자(18%)-극보수자(10%)까지 …, 오세훈(8%-13%-16%)은 …, 장동혁(1%-9%-16%)은"
// (2026-12-05 같은 줄 회색 점검, 갤럽 17392): 응답 이름 뒤 괄호 '(a%-b%-c%)'는 같은 문장 앞쪽에 '집단(n%)-집단(n%)-집단(n%)'으로
// 적은 집단 순서대로 짝짓는다. 집단 수와 숫자 수가 같고 집단이 서로 달라야 한다. 응답 이름은 괄호 바로 앞에 있어야 한다.
function dashRows(text, compact, map, sentence, numbers, tableMentions, number) {
  if (number.unit !== "%") return null;
  const sStart = toCompact(map, sentence.start), sEnd = toCompact(map, sentence.end), nPos = toCompact(map, number.index);
  const open = compact.lastIndexOf("(", nPos);
  if (open < sStart) return null;
  const close = compact.indexOf(")", nPos);
  const inside = close > 0 ? compact.slice(open + 1, close) : "";
  if (!/^\d+(?:\.\d+)?%(?:[-–~]\d+(?:\.\d+)?%){1,5}$/.test(inside)) return null;
  const parts = inside.split(/[-–~]/);
  const position = parts.findIndex((p, i) => open + 1 + parts.slice(0, i).reduce((n, q) => n + q.length + 1, 0) === nPos);
  if (position < 0) return null;
  const column = tableMentions.columns.find(c => c.end === open);
  if (!column) return null;
  const head = compact.slice(sStart, open);
  // 기사 글의 '-'는 압축 글에서 '~'로 바뀌어 있다.
  for (const m of head.matchAll(/((?:[^()\-–~\d%]{1,12}\(\d+(?:\.\d+)?%\)[-–~]){1,5}[^()\-–~\d%]{1,12}\(\d+(?:\.\d+)?%\))/g)) {
    const groups = [...m[1].matchAll(/([^()\-–~\d%]{1,12})\(\d+(?:\.\d+)?%\)/g)].map(g => sStart + m.index + g.index);
    if (groups.length !== parts.length) continue;
    const rows = groups.map(at => tableMentions.rows.find(r => r.start >= at && compact[r.end] === "(" && r.end <= at + 13));
    if (rows.every(Boolean) && new Set(rows.map(r => r.key)).size === rows.length) return { row: rows[position], column, ambiguous: false };
  }
  return null;
}

function respectiveRows(text, compact, map, sentence, numbers, tableMentions, number) {
  // 숫자 앞의 마지막 '각각'(한 문장에 "오세훈은 각각 …였으며 장동혁은 각각 …"처럼 두 번 올 수 있다, 2026-12-05).
  const marker = [...text.slice(sentence.start, Math.max(sentence.start, number.index)).matchAll(/각각/g)].at(-1);
  if (!marker || number.unit !== "%") return null;
  const markerStart = sentence.start + marker.index, markerEnd = markerStart + marker[0].length;
  if (number.index < markerEnd) return null;
  const listedNumbers = [];
  let lastEnd = markerEnd;
  for (const value of numbers) {
    if (value.index < markerEnd || value.index >= sentence.end) continue;
    if (value.unit !== "%" || !/^[\s,·/와과및대]*$/.test(text.slice(lastEnd, value.index))) break;
    listedNumbers.push(value);
    lastEnd = value.index + value.raw.length;
  }
  const position = listedNumbers.indexOf(number);
  if (position < 0) return null;
  const markerPos = toCompact(map, markerStart), sentenceStart = toCompact(map, sentence.start);
  const rows = tableMentions.rows.filter(row => row.start >= sentenceStart && row.end <= markerPos);
  const last = rows.at(-1);
  // "18~29세와 30대에서는 오 시장이 각각 9%였고, 의견 유보 비율은 각각 68%, 70%에 달했다"(2026-12-05 같은 줄 회색 점검):
  // 집단 나열 뒤에 조사가 붙고, 그 뒤에 앞의 '각각' 목록과 응답 이름 하나만 있다가 다시 '각각'이 오면 같은 집단 순서로 짝짓는다.
  // 응답 이름은 앞 숫자 뒤~이 '각각' 사이에 하나뿐이어야 하고, 집단 수와 숫자 수가 같아야 한다.
  if (last && !/^(?:에서|에서는|에선|은|는|이|가|의)?$/.test(compact.slice(last.end, markerPos)) && /^(?:에서|에서는|에선|은|는|이|가)/.test(compact.slice(last.end, markerPos))) {
    const firstMarker = toCompact(map, sentence.start + text.slice(sentence.start, markerStart).indexOf("각각"));
    const between = numbers.filter(n => n.index >= sentence.start && n.index < markerStart && toCompact(map, n.index) > last.end);
    const lastNumberEnd = between.length ? toCompact(map, between.at(-1).index + between.at(-1).raw.length) : last.end;
    const named = tableMentions.columns.filter(c => c.start >= lastNumberEnd && c.end <= markerPos);
    const group = [last];
    for (let i = rows.length - 2; i >= 0 && /^(?:와|과|,|및|,와|,과)$/.test(compact.slice(rows[i].end, group[0].start)); i--) group.unshift(rows[i]);
    if (between.length && firstMarker > last.end && between.every(n => toCompact(map, n.index) > firstMarker)
      && new Set(named.map(c => c.key)).size === 1 && group.length === listedNumbers.length && new Set(group.map(r => r.key)).size === group.length)
      return { row: group[position], column: named.at(-1), ambiguous: false };
  }
  // "조국혁신당은 4%를 기록했고, 개혁신당과 진보당은 각각 2%, 1%를 기록했다"(2026-12-13 뉴시스 17400): '각각' 바로 앞에
  // 응답(칸) 이름을 '과/와/,'로 나란히 적었으면 숫자를 그 순서대로 짝짓는다(가장 가까운 '진보당'에 2%를 붙여 거짓 빨강이었음).
  // 이름 수와 숫자 수가 같고 이름이 모두 다를 때만 쓴다. 줄(집단)은 그대로 둔다.
  if (listedNumbers.length >= 2) {
    const cols = dropContained(tableMentions.columns.filter(c => c.start >= sentenceStart && c.end <= markerPos)).sort((a, b) => a.start - b.start);
    const tail = cols.at(-1);
    // "적합과 부적합 응답이 각각 37%, 35%"·"적합하다는 견해와 부적합하다는 견해는 각각 37%와 35%"(2026-12-14 뉴스1·JTBC 17400):
    // 이름 뒤의 '응답·견해·의견·비율'도 같은 나열이다.
    const NOUN = "(?:(?:하다는|하다고|한다는|하는|다는|이라는|라는|는)?(?:응답|견해|의견|비율|답변))?";
    if (tail && new RegExp(`^${NOUN}(?:은|는|이|가|도|의)?$`).test(compact.slice(tail.end, markerPos))) {
      const group = [tail];
      for (let i = cols.length - 2; i >= 0 && new RegExp(`^${NOUN}(?:와|과|,|및|,와|,과|·)$`).test(compact.slice(cols[i].end, group[0].start)); i--) group.unshift(cols[i]);
      if (group.length === listedNumbers.length && new Set(group.map(c => c.key)).size === group.length)
        return { row: null, keepRow: true, column: group[position], ambiguous: false };
    }
  }
  if (!last || !/^(?:에서|에서는|에선|은|는|이|가|의)?$/.test(compact.slice(last.end, markerPos))) {
    if (rows.length || listedNumbers.length < 2) return null;
    // "한동훈은 중도층에서 13%, 약간 보수적인 응답자에서 18%, 매우 보수적인 응답자에서 10%를 기록했다. 오세훈은 각각 8%, 13%, 16%"
    // (2026-12-05 톱스타뉴스 17392): 이 문장에 집단이 없으면 같은 문단 바로 앞 문장에서 '집단 … 숫자'로 나열한 집단을 순서대로 쓴다.
    // 맞출 수 없으면 '어느 집단인지 모름'(회색)으로 둔다 — 전체 줄과 비교해 빨강을 내지 않는다.
    const spans = segments(text);
    const at = spans.findIndex(s => s.start === sentence.start);
    // 문장마다 줄을 바꿔 쓰는 기사가 많아 문단이 달라도 바로 앞 문장을 본다.
    const prev = at > 0 ? spans[at - 1] : null;
    const pStart = prev ? toCompact(map, prev.start) : -1, pEnd = prev ? toCompact(map, prev.end) : -1;
    const numberStarts = prev ? numbers.filter(n => n.index >= prev.start && n.index < prev.end && n.unit === "%").map(n => toCompact(map, n.index)) : [];
    const inPrev = dropContained(tableMentions.rows.filter(r => r.start >= pStart && r.end <= pEnd));
    const prevRows = inPrev.filter(r => numberStarts.some(n => n > r.end && n - r.end <= 14 && !inPrev.some(o => o !== r && o.start >= r.end && o.start < n)));
    // 열 이름은 '각각' 앞, 그 앞 숫자 뒤에서만 찾는다("오세훈은 각각 8%, …였으며 장동혁은 각각 1%, …"의 둘째는 장동혁만).
    const lastNumberEnd = Math.max(sentenceStart, ...numbers.filter(n => n.index >= sentence.start && n.index < markerStart).map(n => toCompact(map, n.index + n.raw.length)));
    const named = tableMentions.columns.filter(c => c.start >= lastNumberEnd && c.end <= markerPos);
    const column = named.at(-1);
    const columnCount = new Set(named.map(c => c.key)).size;
    if (column && columnCount === 1 && prevRows.length === listedNumbers.length && new Set(prevRows.map(r => r.key)).size === prevRows.length)
      return { row: prevRows[position], column, ambiguous: false };
    return columnCount >= 1 && columnCount < listedNumbers.length ? { ambiguous: true } : null;
  }
  const listedRows = [last];
  for (let i = rows.length - 2; i >= 0; i--) {
    const previous = rows[i];
    if (!/^(?:와|과|,|및|,와|,과)$/.test(compact.slice(previous.end, listedRows[0].start))) break;
    listedRows.unshift(previous);
  }
  // "민주당과 국민의힘 지지도는 18∼29세에서 각각 18%, 29%"(2026-12-14 파이낸셜투데이 17400): 집단은 하나이고 그 앞에 응답(칸)
  // 이름을 '과/와/,'로 나란히 적었으면 숫자를 그 이름 순서대로 짝짓는다(가장 가까운 '국민의힘'에 18%를 붙여 거짓 빨강이었음).
  // 이름 수와 숫자 수가 같고 이름이 모두 다를 때만 쓴다.
  if (listedRows.length === 1 && listedNumbers.length >= 2) {
    const cols = dropContained(tableMentions.columns.filter(c => c.start >= sentenceStart && c.end <= last.start)).sort((a, b) => a.start - b.start);
    const tail = cols.at(-1);
    if (tail && /^(?:지지도|지지율|비율|응답률?|평가)?(?:은|는|이|가|의)?$/.test(compact.slice(tail.end, last.start))) {
      const group = [tail];
      for (let i = cols.length - 2; i >= 0 && /^(?:와|과|,|및|,와|,과|·)$/.test(compact.slice(cols[i].end, group[0].start)); i--) group.unshift(cols[i]);
      if (group.length === listedNumbers.length && new Set(group.map(c => c.key)).size === group.length)
        return { row: last, column: group[position], ambiguous: false };
    }
  }
  if (listedRows.length < 2 || new Set(listedRows.map(row => row.key)).size !== listedRows.length) return null;
  const first = listedRows[0];
  const column = tableMentions.columns.findLast(c => c.start >= sentenceStart && c.end <= first.start
    && /^(?:지지율|비율|응답률|응답|평가|선택)?(?:은|는|이|가)?$/.test(compact.slice(c.end, first.start)));
  if (!column) return null;
  return { row: listedRows[position], column, ambiguous: listedRows.length !== listedNumbers.length };
}

// "권역별 긍정·부정평가는 서울 31.6%·67.9%, 인천·경기 36.5%·62.9%"(2026-12-02 여론조사꽃 17385): 앞에 응답 이름 두 개를 붙여 쓰고,
// 집단마다 숫자 두 개를 '·'(또는 '/')로 이어 쓰면 숫자 순서대로 응답 이름과 짝짓는다. 집단 이름은 숫자 바로 앞에 있어야 한다.
function pairedColumns(text, compact, map, sentence, numbers, tableMentions, number, table) {
  if (number.unit !== "%") return null;
  const joined = (a, b) => a && b && a.unit === "%" && b.unit === "%" && /^\s*[·ㆍ/]\s*$/.test(text.slice(a.index + a.raw.length, b.index));
  const i = numbers.indexOf(number);
  const position = joined(numbers[i - 1], number) ? 1 : joined(number, numbers[i + 1]) ? 0 : -1;
  if (position < 0 || (position === 1 && joined(numbers[i - 2], numbers[i - 1])) || (position === 0 && joined(numbers[i + 1], numbers[i + 2]))) return null;
  const first = numbers[i - position];
  const firstPos = toCompact(map, first.index), sentenceStart = toCompact(map, sentence.start);
  const row = tableMentions.rows.findLast(r => r.end === firstPos && r.start >= sentenceStart);
  if (!row) return null;
  // 한 단어 '긍정'처럼 뒤에 숫자가 바로 붙지 않아 평소엔 쓰지 않는 같은 뜻 이름도, 짝 나열 머리에서는 쓴다.
  const said = (table.meaningForms || []).flatMap(({ form, key }) => findAll(compact, form).map(start => ({ start, end: start + form.length, key, form })));
  const columns = dropContained([...tableMentions.columns, ...said].filter(c => c.start >= sentenceStart && c.end <= row.start)).sort((a, b) => a.start - b.start);
  for (let k = columns.length - 1; k >= 1; k--) {
    const [a, b] = [columns[k - 1], columns[k]];
    if (a.key === b.key || !/^(?:과|와|및|,)?$/.test(compact.slice(a.end, b.start))) continue;
    // 값이 맞을 때만 초록으로 쓴다(compareNumbers에서 rowSource "listed").
    return { row, column: position === 0 ? a : b, paired: true };
  }
  return null;
}

/** 숫자 대조 ① 준비: 결과표 읽기·표 이름 찾기·문장 나누기·기사 숫자 뽑기·다른 조사 문장 찾기. 결과표를 전혀 못 읽었으면 { early }. */
function prepareNumberCheck(articleText, pdfs, locate, surveys) {
  const statistics = pdfs.statistics;
  const ownDates = registeredDates(pdfs);
  const tables = buildTables(statistics, ownDates);
  // 결과표 % 칸이 모두 정수로 적힌 조사(한국갤럽 등). 기사도 정수로 쓰므로 '○%에 달했다'를 어림으로 보지 않는다.
  const percentCells = (statistics?.table_values || []).filter(c => c.unit === "%");
  const integerStats = percentCells.length >= 20 && percentCells.filter(c => /\.\d/.test(String(c.raw))).length <= percentCells.length * 0.02;
  if (!tables.length && statistics?.pages?.length && statistics.pages.every(page => page.method !== "text")) {
    return { early: [{ id: "number-extraction", item: "기사·통계표 수치", status: "추출 실패", article: null, pdf: null,
      detail: "결과통계표에서 검증 가능한 텍스트를 추출하지 못했습니다. 스캔 PDF의 OCR 상태를 확인하세요." }] };
  }
  const { str: compact, map } = compactMap(articleText);
  const sentences = segments(articleText);
  tables.forEach(t => addTitleForms(t, compact));
  // 2026-11-29 중앙이코노미뉴스(17380): "의견 유보는 9%였다"가 10쪽 이번 주 표(의견유보 9%)와 20~25쪽 '1월(2~5주) 통합' 같은
  // 월별 통합 표(지난 달들을 합친 값)의 '의견유보' 칸 사이에서 표를 정하지 못해 회색이었다(갤럽 기사 6건에 25개).
  // 월별 통합 쪽의 표는 기사 문장에 '통합'·'월간'·'월별' 같은 말이 있을 때만 비교 후보로 쓴다.
  const monthlyPages = new Set((statistics?.pages || []).filter(p => MONTHLY_PAGE.test(p.text || "")).map(p => p.number));
  for (const t of tables) t.monthly = t.cells.length > 0 && t.cells.every(c => monthlyPages.has(c.page));
  const labelForms = new Set(tables.flatMap(t => [...t.columnForms.map(f => f.form), ...t.rowForms.map(f => f.form), ...t.cells.map(c => c.column), ...t.cells.map(c => c.row)]));
  const mentions = new Map(tables.map(t => [t, tableMentions(t, compact, labelForms)]));
  const questionColumns = new Map(tables.map(table => [table, dropContained([
    ...mentions.get(table).columns,
    ...questionResponseForms(table).flatMap(({ key, form }) => findAll(compact, form).map(start => ({ key, form, start, end: start + form.length }))),
  ]).sort((a, b) => a.start - b.start)]));
  // 다른 표 제목에는 없는 이 표만의 단어(3글자 이상, "이용철 법무부 장관 후보자 임명 찬반"의 "이용철"·"법무부")도
  // 표를 가리키는 말로 본다(2026-11-22 디지털타임스 — 제목 단어가 모두 4글자 미만이라 다른 표와 비교).
  // "주요 정책 과제 평가 - 물가 안정 … 등 경제 정책"(2026-12-15 JIBS 17399): '경제'는 다른 표 제목('국가경제 상황')에도 있어 빠지지만
  // 이웃한 두 낱말 묶음 '경제정책'은 이 표에만 있다. 기사 "경제 정책을 잘못하고 있다는 응답이 67%, 부동산 정책은 72%"에서 67%를
  // 뒤의 '부동산 정책' 표와 비교해 거짓 빨강이던 것을, 숫자 앞에 나온 '경제 정책' 표로 정한다. 두 낱말이 모두 흔한 말인 묶음('정당 지지도')은 쓰지 않는다.
  const titleBigrams = t => { const w = String(t.title).split(/[\s·,()\-]+/).map(squeeze).filter(Boolean);
    return w.slice(1).map((x, i) => [w[i], x]).filter(([p, q]) => !(GENERIC_TITLE_WORDS.has(p) && GENERIC_TITLE_WORDS.has(q))).map(([p, q]) => p + q).filter(b => /^[가-힣]{4,10}$/.test(b) && !labelForms.has(b)); };
  const titleWords = new Map(tables.map(t => [t, new Set([...String(t.title).split(/[\s·,()]+/).map(squeeze).filter(w => w.length >= 2 && !labelForms.has(w) && !GENERIC_TITLE_WORDS.has(w)), ...titleBigrams(t)])]));
  for (const t of tables) {
    const m = mentions.get(t);
    for (const w of titleWords.get(t)) {
      if (tables.some(o => o !== t && o.title !== t.title && (titleWords.get(o).has(w) || squeeze(o.title).includes(w)))) continue;
      for (const at of findAll(compact, w)) if (!m.titles.includes(at)) m.titles.push(at);
    }
    m.titles.sort((a, b) => a - b);
  }
  // "범야권 대선후보 적합도"라고 제목 전체가 나온 자리 안의 "대선후보"는 다른 표("차기 대선후보 적합도")의
  // 제목 단어로 치지 않는다(2026-11-21, 천지일보 3449927에서 세 표가 동률이 되어 회색).
  const fullSpans = tables.filter(t => squeeze(t.title).length >= 2)
    .flatMap(t => findAll(compact, squeeze(t.title)).map(at => ({ table: t, at, end: at + squeeze(t.title).length })));
  for (const [t, m] of mentions) {
    const own = new Set(fullSpans.filter(sp => sp.table === t).map(sp => sp.at));
    m.titles = m.titles.filter(at => own.has(at) || !fullSpans.some(sp => sp.table !== t && sp.table.title !== t.title && at >= sp.at && at < sp.end));
  }
  // "범여권 성향 차기 대선후보 적합도"처럼 다른 표에만 있는 말(범여권)이 바로 앞에 붙으면, 끝말(적합도)이 같은
  // 그 표(범여권 대선후보 적합도)를 가리킨다(2026-11-21, 천지일보 3449766).
  const tokensOf = t => String(t.title).split(/\s+/).map(squeeze).filter(Boolean);
  const reassignedTitles = [];
  for (const sp of fullSpans) {
    const last = tokensOf(sp.table).at(-1);
    for (const other of tables) {
      if (other === sp.table || tokensOf(other).at(-1) !== last) continue;
      const distinct = tokensOf(other).filter(w => w.length >= 2 && !tables.some(x => x !== other && tokensOf(x).includes(w)));
      const before = compact.slice(Math.max(0, sp.at - 12), sp.at);
      if (distinct.some(w => before.includes(w))) {
        const m = mentions.get(sp.table);
        m.titles = m.titles.filter(at => at < sp.at || at >= sp.end);
        mentions.get(other).titles = [...mentions.get(other).titles, sp.at].sort((a, b) => a - b);
        reassignedTitles.push({ from: sp.table, table: other, start: sp.at, end: sp.end });
      }
    }
  }
  const contexts = questionContexts(tables, compact, map, sentences, reassignedTitles);
  const approvalContexts = sentences.map(sentence => {
    const topic = articleText.slice(Math.max(0, sentence.start - 900), sentence.end);
    const lastApproval = [...topic.matchAll(APPROVAL_TOPIC)].at(-1)?.index ?? -1;
    const lastOtherSupport = [...topic.matchAll(OTHER_SUPPORT_TOPIC)].at(-1)?.index ?? -1;
    return lastApproval > lastOtherSupport && articleText.slice(sentence.start, sentence.end).search(OTHER_SUPPORT_TOPIC) < 0;
  });
  const registration = registrationText(pdfs);
  const numbers = extractNumbersFromText(articleText).map(number => {
    const suffix = number.unit === "%" && articleText.slice(number.index + number.raw.length).match(/^\s*포인트(?:\s*\([pP]\))?/);
    if (suffix) return { ...number, raw: number.raw + suffix[0], unit: "%p" };
    // "1천14명"은 1014명(2026-11-22 뷰스앤뉴스 — 14명으로 읽어 빨강 오판)
    const big = number.unit === "명" && articleText.slice(Math.max(0, number.index - 8), number.index).match(/(\d+)\s*([천만])\s*$/);
    if (big) return { ...number, raw: big[0] + number.raw, index: number.index - big[0].length, value: Number(big[1]) * (big[2] === "천" ? 1000 : 10000) + number.value };
    return number;
  });
  // 표본오차를 '%' 없이 "±3.1p", "±3.1포인트"로 적은 기사(2026-12-05 QA 노컷뉴스): ± 바로 뒤 값만 %p로 읽는다.
  for (const m of articleText.matchAll(/±\s*(\d{1,2}(?:\.\d+)?)\s*(?:[pP](?![A-Za-z])|포인트)/g)) {
    const index = m.index + m[0].indexOf(m[1]);
    if (numbers.some(n => n.index === index)) continue;
    numbers.push({ raw: m[0].slice(m[0].indexOf(m[1])), value: Number(m[1]), unit: "%p", index });
  }
  numbers.sort((a, b) => a.index - b.index);
  // 조사일과 다른 날짜가 적힌 문장("8월 10-11일 조사에선 민주당 40.9%", "9월 30일에서 10월 1일까지 … 1,051명")은 다른 조사다.
  const otherDateSentences = new Set(), disjointDateSentences = new Set();
  const ownNames = ownPollNames(pdfs);
  sentences.forEach((s, k) => {
    const text = articleText.slice(s.start, s.end);
    for (const m of text.matchAll(/(?:\d{1,2}\s*월\s*)?\d{1,2}\s*(?:일?\s*[~～∼〜\-–]|일\s*(?:부터|에서))\s*(?:\d{1,2}\s*월\s*)?\d{1,2}\s*일|\d{1,2}\s*월\s*\d{1,2}\s*일/g)) {
      const around = text.slice(m.index + m[0].length, m.index + m[0].length + 60);
      // "조사기간: 2026년 12월 1~3일"(2026-12-14 YTN 17400 — 기사 끝에 붙은 지난주 조사 설명 상자)처럼 날짜 앞에 '조사 기간'이 오는 줄도 본다.
      const labelled = /조사\s*(?:기간|일시|일자)\s*[:：]?\s*(?:\d{4}\s*년\s*)?$/.test(text.slice(Math.max(0, m.index - 24), m.index));
      if ((!labelled && !/조사|실시|진행|물었|물은|대상/.test(around)) || /발표|공표|보도|공개/.test(around.slice(0, 12))) continue;
      const check = compareSurveyDate(m[0].replace(/일\s*에서/, "일부터"), pdfs);
      if (!check || check.ok) continue;
      // 이 조사 이름(조사기관·의뢰자)이 함께 나오면 날짜를 잘못 쓴 것일 수 있다. 월이 다르거나 날짜가 많이
      // 떨어진 경우(직전 조사 설명)만 다른 조사로 본다. 하루 이틀 틀린 날짜는 그대로 조사일 불일치로 잡는다.
      const gap = Math.min(...check.article.map(a => Math.min(...check.registered.map(r => Math.abs(a - r)))));
      const own = ownNames.some(name => squeeze(text).includes(name));
      // 등록 기간 밖의 날이 2일 이상이면(주간 집계 "23~27일" ↔ 이번 조사 26~27일) 다른 조사다(2026-12-03 17383 2504명).
      // 하루만 다른 "26~28일"은 날짜를 잘못 쓴 것으로 보고 그대로 조사일 불일치로 잡는다.
      const extra = check.article.filter(a => !check.registered.includes(a)).length;
      if (!own || check.reasons.includes("월") || check.reasons.includes("연도") || gap > 3 || extra >= 2) {
        otherDateSentences.add(k);
        // 등록 조사일과 하루도 겹치지 않는 기간(공동조사 전체 기간처럼 이번 조사일을 품은 기간은 아님)
        if (check.reasons.includes("월") || check.reasons.includes("연도") || !check.article.some(day => check.registered.includes(day))) disjointDateSentences.add(k);
        break;
      }
    }
  });
  // 기사에 이번 조사와 기간이 다른 조사가 자기 표본 크기와 함께 나오면(2026-12-03 17383: 국정수행 "23~27일 … 2504명" + 정당 "1003명"),
  // 어느 조사 것인지 문장에 없는 표본오차·응답률은 다른 조사 값일 수 있어 빨강으로 단정하지 않는다.
  const registeredSample = registrationValue(registration, "sample")?.value;
  const sentenceAt = index => sentences.findIndex(s => index >= s.start && index < s.end);
  // 조사 설명 상자(2026-12-14 YTN 17400): "조사기간: 2026년 12월 1~3일" 줄이 다른 조사면, 빈 줄 없이 이어지는 다음 줄들(표본추출·조사대상
  // 1,000명·응답률 10.3% …)도 그 조사의 설명이다. 다른 날짜가 다시 나오는 줄 앞까지, 최대 10줄.
  const otherBoxSentences = new Set();
  for (const k of disjointDateSentences) {
    if (!/조사\s*(?:기간|일시|일자)|조사\s*개요/.test(articleText.slice(sentences[k].start, sentences[k].end))) continue;
    for (let j = k + 1; j < sentences.length && j <= k + 10; j++) {
      if (/\n[ \t]*\n/.test(articleText.slice(sentences[j - 1].end, sentences[j].start))) break;
      const t = articleText.slice(sentences[j].start, sentences[j].end);
      if (/\d{1,2}\s*월\s*\d{1,2}\s*일|조사\s*(?:기간|일시|일자)/.test(t)) break;
      otherBoxSentences.add(j);
    }
  }
  const otherSurveyCited = registeredSample != null && numbers.some(n => n.unit === "명" && n.value !== registeredSample && n.value >= 100
    && otherDateSentences.has(sentenceAt(n.index)));
  // 기사 끝 조사 설명에 두 조사가 표본 수와 함께 나란히 나오면(2026-12-07 조선비즈 17393: "대통령 국정 수행 평가는 … 2510명 대상 …
  // 응답률 2.5%, 표본 오차 ±2.0%p다. 정당 지지도 조사는 … 1007명 … 응답률은 2.7% …"), 표본 수가 등록값과 다른 덩어리의
  // 표본 수·응답률·표본오차는 다른 조사 것이다. 두 덩어리 모두 응답률이나 표본오차를 담고, 하나는 표본 수가 등록값과 같을 때만 나눈다.
  const COMMON_SURVEYS = /(?:두|세|양|모든)\s*조사\s*(?:모두|다|는|의|에서|공통)|모두\s*(?:같|동일)|공통/;
  const otherSampleBlocks = (() => {
    if (registeredSample == null) return [];
    const samples = numbers.filter(n => {
      if (n.unit !== "명" || n.value < 100) return false;
      const k = sentenceAt(n.index);
      return k >= 0 && methodologyField(articleText, sentences[k], n, numbers, Boolean(surveys?.active)) === "sample";
    });
    const blocks = samples.map((s, i) => {
      const k = sentenceAt(s.index), paragraphEnd = sentences.filter(x => x.paragraph === sentences[k].paragraph).at(-1).end;
      const end = Math.min(paragraphEnd, samples[i + 1]?.index ?? Infinity);
      // '오차범위 ±3.1%p'도 표본오차다(2026-12-15 디지털타임스 17402).
      return { sample: s, sentence: k, start: s.index, end, method: /응답률|표본\s*오차|오차\s*범위/.test(articleText.slice(s.index, end)) };
    }).filter(b => b.method);
    const own = blocks.filter(b => b.sample.value === registeredSample), other = blocks.filter(b => b.sample.value !== registeredSample);
    // 두 덩어리가 한 문장이면 나누지 않았는데, "국정수행 평가(7~11일·2515명·…·응답률 3.1%)와 정당지지도 주간집계(10~11일·1012명·
    // 오차범위 ±3.1%p…)"(2026-12-15 17402)처럼 한 문장 안에 괄호로 나란히 적기도 한다. 다른 덩어리가 이번 덩어리보다 앞에 있고 둘 다
    // 응답률·표본오차를 담으면 표본 수 위치로 나눈다(다른 덩어리는 다음 표본 수 앞에서 끝남).
    if (!own.length || !other.length || other.some(b => own.some(o => o.sentence === b.sentence && b.start > o.start))) return [];
    return other;
  })();
  const resolved = []; // %p(격차) 확인용: 표 칸과 연결된 % 수치들
  const confirmLater = []; // 이웃 수치로 표·행이 확인되면 빨강으로 바꿀 후보(아래 '우연한 같은 값' 참고)
  const aiPageLater = []; // AI가 그림에서 구조를 읽은 표의 불일치: 같은 표·같은 열 다른 줄 2개 이상이 정확히 맞아야 빨강(아래 참고)
  const results = [];
  const related = relatedRanges(articleText);
  return { articleText, pdfs, locate, surveys, statistics, ownDates, tables, percentCells, integerStats, compact, map, sentences, monthlyPages, labelForms, mentions, questionColumns, titleBigrams, titleWords, fullSpans, tokensOf, reassignedTitles, contexts, approvalContexts, registration, numbers, otherDateSentences, disjointDateSentences, ownNames, registeredSample, sentenceAt, otherBoxSentences, otherSurveyCited, COMMON_SURVEYS, otherSampleBlocks, resolved, confirmLater, aiPageLater, results, related };
}

/** 숫자 대조 ② 기사 숫자 하나를 결과표·등록현황과 대조해 판정을 env.results에 넣는다(준비 결과 env를 함께 씀). */
function compareOneNumber(number, i, env) {
  const { articleText, locate, surveys, ownDates, tables, integerStats, compact, map, sentences, mentions, questionColumns, contexts, approvalContexts, registration, numbers, otherDateSentences, disjointDateSentences, ownNames, registeredSample, sentenceAt, otherBoxSentences, otherSurveyCited, COMMON_SURVEYS, otherSampleBlocks, resolved, confirmLater, aiPageLater, results, related } = env;
    if (related.some(([a, b]) => number.index >= a && number.index < b)) return;
    const anchor = { start: number.index, end: number.index + number.raw.length, quote: number.raw };
    const base = { id: `number-${i}`, item: "기사 수치", article: anchor, pdf: null, status: "추가 확인 필요",
      detail: "대응하는 결과통계표 칸을 확정하지 못했습니다. 직접 대조하세요." };
    let sumCue = false, sumGreen = null; // "합계는 41.1%"처럼 칸 여러 개를 더한 숫자: 빨강 금지(아래 4-합계)
    const push = finding => {
      let result = { ...base, ...finding };
      if (sumGreen && result.status !== "충족·일치" && result.status !== NOT_COMPARABLE && result.scope !== "other") result = { ...base, ...sumGreen };
      if (sumCue && result.status === "수치 불일치") Object.assign(result, { status: "추가 확인 필요", comparisonReason: "sum_unverified",
        detail: `${result.detail} 기사에서 여러 응답을 더한 값('합계·합친')으로 적어 칸 하나와 비교할 수 없어 오류로 단정하지 않았습니다.` });
      if (result.status === "추가 확인 필요") result.comparisonReason ??= "unresolved_cell";
      results.push(result);
    };
    const sentenceIndex = sentences.findIndex(s => number.index >= s.start && number.index < s.end);
    const sentence = sentences[sentenceIndex] || { start: 0, end: articleText.length, paragraph: 0 };
    const sentenceText = articleText.slice(sentence.start, sentence.end);
    const tol = tolerance(number);
    const decimals = number.unit === "명" ? null : displayedDecimals(number.raw);
    const matches = value => matchesDisplayedValue(value, number.value, decimals);
    // "국민의힘은 55.9%에 달했다"(2026-12-03 시사위크): 소수점까지 적은 값에 붙은 '달했다'는 어림이 아니라 강조다.
    // 갤럽처럼 결과표가 정수로만 적힌 조사의 "54%에 달했다"(2026-12-05 톱스타뉴스)도 같다.
    const reached = ((decimals ?? 0) >= 1 || integerStats) && /^\s*(?:를|을|이|가|에)?\s*달(?:하|했|한)/.test(articleText.slice(anchor.end, anchor.end + 10));
    const approximate = (!reached && APPROX_AFTER.test(articleText.slice(anchor.end, anchor.end + 10))) ||
      APPROX_BEFORE.test(articleText.slice(Math.max(sentence.start, anchor.start - 6), anchor.start)) ||
      // "30% 아래로 떨어졌다"·"40% 위로"·"50%까지 오른"(2026-12-22 '다'): 소수점 없는 10 단위 숫자 뒤의 아래로·위로·까지 + 오르내림은 기준선이다.
      // "29.6%까지 떨어졌다"처럼 소수점 있는 값은 이번 값일 수 있어 보지 않는다.
      (!reached && number.unit === "%" && /^\d+0$/.test(String(number.raw).replace(/%$/, "")) && ROUND_EDGE_AFTER.test(articleText.slice(anchor.end, anchor.end + 14)));

    // 1) 조사방법 수치 → 등록현황
    // "국민 10명 중 6명"은 비율을 풀어 쓴 표현이라 결과표 칸과 대조할 수치가 아니다(표시하지 않음).
    if (number.unit === "명" && (/^\s*(?:중|가운데)/.test(articleText.slice(number.index + number.raw.length, number.index + number.raw.length + 4))
      || /\d\s*명\s*(?:중|가운데)\s*$/.test(articleText.slice(Math.max(0, number.index - 12), number.index)))) return;
    // "원외 당협위원장 81명도 … 기자회견을 열고"(2026-12-21 한국경제): 직함 바로 뒤 사람 수는 여론조사 응답자가 아니다.
    // 조사 대상일 수 있는 낱말(당원·주민·학생 등)은 넣지 않고, 문장에 조사·응답·대상 이야기가 있으면 그대로 둔다.
    if (number.unit === "명" && /(?:위원장|위원|의원|장관|단체장|교수|변호사|기자|관계자|선수|직원)들?\s*(?:등\s*)?$/.test(articleText.slice(sentence.start, number.index))
      && !/조사|응답|대상|표본|설문/.test(articleText.slice(sentence.start, sentence.end))) return;
    const surveyScope = surveys?.at(number.index) || "own";
    if (surveyScope === "other") return push({}); // 조사 범위에 따라 비해당으로 표시되며 대조 근거로도 쓰지 않는다.
    let field = methodologyField(articleText, sentence, number, numbers, Boolean(surveys?.active));
    if (field && field !== "confidence" && (otherBoxSentences.has(sentenceIndex) || (disjointDateSentences.has(sentenceIndex) && /조사\s*(?:기간|일시|일자)/.test(articleText.slice(sentence.start, number.index))))) {
      return push({ item: `기사 수치(${REGISTRATION_FIELDS[field].label})`, registrationField: field, comparisonReason: "other_survey",
        detail: `조사 기간이 다른 조사의 설명 상자에 있는 ${REGISTRATION_FIELDS[field].label}입니다. 이번 조사 PDF에는 원래 없는 값이라 대조하지 않았습니다.` });
    }
    // "접촉률과 응답률은 각각 42.8%, 10.7%다"(2026-12-14 월간조선 17400): 두 이름을 나열하고 '각각'이면 숫자를 그 순서대로 짝짓는다.
    if (number.unit === "%") {
      const before = articleText.slice(sentence.start, number.index);
      const pair = /(응답률|접촉률)\s*(?:과|와|,|및|·)\s*(응답률|접촉률)\s*(?:은|는|이|가)?\s*(?:각각|모두)?\s*((?:\d+(?:\.\d+)?\s*%\s*(?:,|·|와|과)?\s*)*)$/.exec(before);
      if (pair && pair[1] !== pair[2]) {
        const position = [...pair[3].matchAll(/\d+(?:\.\d+)?\s*%/g)].length;
        if (position <= 1) field = (position ? pair[2] : pair[1]) === "응답률" ? "response_rate" : "contact_rate";
      }
    }
    // "응답률은 각각 2.6%, 2.9%"의 두 번째 숫자도 응답률이다.
    if (!field && number.unit === "%") {
      const before = articleText.slice(sentence.start, number.index), each = before.lastIndexOf("각각");
      const word = each >= 0 && /(응답률|접촉률)[^.]{0,6}$/.exec(before.slice(0, each));
      // "적합 응답률은 각각 22%, 13%"(2026-12-13 전자신문 17400)는 응답 비율이다.
      if (word && /(?:적합|부적합|찬성|반대|긍정|부정|지지|동의|비동의|유보)\s*$/.test(before.slice(0, each).slice(0, word.index))) { /* 응답 비율 */ }
      else if (word && /^\s*\d+(?:\.\d+)?\s*%(?:\s*[,·]\s*\d+(?:\.\d+)?\s*%)*\s*[,·]\s*$/.test(before.slice(each + 2))) field = word[1] === "응답률" ? "response_rate" : "contact_rate";
    }
    // (2026-12-09 뉴스핌 갤럽 17392) "민주당 지지층에서는 … 해당 지지층 조사 응답자는 371명이며 표본오차는 ±5%포인트다": 집단의 사람 수와
    // 그 집단의 표본오차다. 전체 표본(1,000명)·전체 표본오차와 비교하지 않는다(거짓 빨강이었음). 사람 수는 결과통계표 집단 줄의
    // 가중값 적용 사례수와 따로 대조한다(groupcounts.mjs, 같을 때만 초록).
    if (field === "sample" || field === "margin") {
      const lead = articleText.slice(sentence.start, number.index);
      const SUBGROUP_COUNT = /(?:지지층|지지자|[가-힣]{1,6}층)\s*(?:의\s*)?(?:조사\s*)?(?:응답자|표본|사례\s*수?)/;
      // "이 대통령을 긍정적으로 평가한 응답자 345명에게 이유를 물은 결과"(2026-12-29 담당자 의견 17427 위키트리): 앞 질문에 어떻게 답한 사람만
      // 따로 물은 질문의 응답자 수다. 전체 표본(1002명)과 비교하면 거짓 빨강 — 그 질문 표의 사례수와 따로 대조한다(groupcounts.mjs checkAskedCounts).
      const ASKED_SUBSET = /(?:평가|응답|답|꼽|선택|지지|찬성|반대|동의|반대|투표)(?:한|했던|하는|했다고\s*답한|한다고\s*답한)\s*(?:응답자|사람|이들|유권자|국민|층)들?\s*(?:\(\s*)?$/;
      if (field === "sample" && number.value !== registeredSample && ASKED_SUBSET.test(lead)) {
        return push({ item: "기사 수치(집단 사람 수)", comparisonReason: "asked_subset",
          detail: `앞 질문에 어떻게 답한 사람에게만 따로 물은 질문의 응답자 수로 보입니다. 전체 표본(${registeredSample ?? "?"}명)과 비교하지 않았습니다. 직접 확인하세요.` });
      }
      if (field === "sample" && number.value !== registeredSample && SUBGROUP_COUNT.test(lead)) {
        return push({ item: "기사 수치(집단 사람 수)", comparisonReason: "unresolved_cell",
          detail: `한 집단의 응답자 수로 보입니다. 전체 표본(${registeredSample ?? "?"}명)과 비교하지 않았습니다. 직접 확인하세요.` });
      }
      // "대통령 국정수행 평가는 11월 30일부터 12월 4일까지 … 2510명, 정당 지지도는 12월 3일부터 4일까지 … 1007명을 대상으로"
      // (2026-12-13 QA, 아시아경제 17393): 같은 문장에 이번 조사 표본 수(1007명)가 따로 나오면, 다른 사람 수는 함께 소개된 다른 조사 것이다.
      if (field === "sample" && registeredSample && number.value !== registeredSample
        && numbers.some(n => n !== number && n.unit === "명" && n.value === registeredSample && n.index >= sentence.start && n.index < sentence.end)) {
        return push({ item: "기사 수치(표본의 크기(전체))", registrationField: field, comparisonReason: "other_survey",
          detail: `같은 문장에 이번 조사 표본(${registeredSample}명)이 따로 나와, ${number.raw.replace(/\s+/g, "")}은 함께 소개된 다른 조사의 표본 수로 보입니다. 이번 조사 PDF에는 원래 없는 값이라 대조하지 않았습니다.` });
      }
      // "국민의힘(280→303명)"(2026-12-14 디지털타임스 17400): 화살표로 적은 집단 인원 변화는 전체 표본이 아니다.
      if (field === "sample" && number.value !== registeredSample && /\d\s*명?\s*(?:→|->|⇒|➝)\s*$/.test(lead)) {
        return push({ item: "기사 수치(집단 사람 수)", comparisonReason: "unresolved_cell",
          detail: `지난 조사와 비교한 한 집단의 응답자 수로 보입니다. 전체 표본(${registeredSample ?? "?"}명)과 비교하지 않았습니다. 직접 확인하세요.` });
      }
      // "개혁연구원이 지난 10일 … 1037명을 대상으로 긴급 여론조사를"·"한국기독교목회자협의회가 2023년 개신교인 2000명을 대상으로 한
      // 조사에서"(2026-12-14 자동 검토 17400): 같은 문장 숫자 앞에 이번 조사기관·의뢰자가 아닌 기관이 주어로 나오거나 다른 해가 적혀 있으면
      // 다른 조사의 표본이다.
      if (field === "sample" && registeredSample && number.value !== registeredSample) {
        const org = /([가-힣A-Za-z]{2,15}(?:연구원|연구소|협의회|위원회|재단|리서치|센터|미터|코리아|협회|학회|대학교|대학|일보|신문|방송))(?:이|가|은|는|의)\s/.exec(lead);
        const ownYear = String(ownDates[0]?.year || "");
        const year = [...lead.matchAll(/((?:19|20)\d{2})\s*년/g)].map(m => m[1]).find(y => ownYear && y !== ownYear);
        if ((org && !ownNames.some(name => squeeze(org[1]).includes(name) || name.includes(squeeze(org[1]))) && !ownNames.some(name => squeeze(lead).includes(name))) || year) {
          return push({ item: "기사 수치(표본의 크기(전체))", registrationField: field, comparisonReason: "other_survey",
            detail: `${org ? `'${org[1]}'` : `${year}년`}의 다른 조사 표본 수로 보입니다. 이번 조사 PDF에는 원래 없는 값이라 대조하지 않았습니다.` });
        }
      }
      const count = field === "margin" && SUBGROUP_COUNT.test(lead) && /([\d,]+)\s*명/.exec(lead);
      if (count && Number(count[1].replace(/,/g, "")) !== registeredSample) {
        return push({ item: "기사 수치(집단 표본오차)", comparisonReason: "subgroup_margin",
          detail: `${count[0].replace(/\s+/g, "")}인 집단만 따로 적은 표본오차로 보입니다. 등록현황에는 전체(${registeredSample ?? "?"}명) 표본오차만 있어 대조하지 않았습니다.` });
      }
    }
    // 신뢰수준(95%)은 두 조사가 같은 게 보통이라 나누지 않는다.
    const methodSurvey = field && field !== "sample" && field !== "confidence" ? surveyOfMethodNumber(articleText, sentences, sentenceIndex, number, registration) : null;
    // 바로 앞에 나온 표본 수가 기간이 다른 조사의 표본(2026-12-05 QA 민주신문 17383: "23~27일 … 2504명" 문단 뒤
    // "(… 95% 신뢰수준에 ±2.0%p. 응답률 2.9%.)")이면, 그 뒤 조사 설명 수치는 그 조사 것이다. 값이 우연히 같아도 초록 금지.
    // 여러 조사 공통 개요 문장("기사에서 인용한 여론조사는 … 표본오차는 모두 ±3.1%포인트", 2026-12-21)은 앞 조사 것이 아니라 모두의 것이다.
    const sharedLine = Boolean(surveys?.sharedAt?.(number.index));
    if (field && field !== "sample" && otherSurveyCited && methodSurvey !== "own" && !sharedLine) {
      const lastSample = numbers.filter(n => n.unit === "명" && n.value >= 100 && n.index < number.index).at(-1);
      // 그 사이에 이번 조사 이름이 다시 나오면("리서치뷰 조사는 … 응답률은 2.1%") 이번 조사 설명이다.
      const between = lastSample && squeeze(articleText.slice(sentences[sentenceAt(lastSample.index)].end, number.index));
      if (lastSample && lastSample.value !== registeredSample && otherDateSentences.has(sentenceAt(lastSample.index))
        && !ownNames.some(name => between.includes(name))) {
        return push({ item: `기사 수치(${REGISTRATION_FIELDS[field].label})`, comparisonReason: "other_survey",
          detail: `바로 앞에 설명된 다른 조사(${lastSample.raw.replace(/\s+/g, "")}, 조사 기간이 다름)의 ${REGISTRATION_FIELDS[field].label}로 보입니다. 이번 조사(${registeredSample}명) 값이 아니라 대조하지 않았습니다.` });
      }
    }
    // "두 조사 모두 … ±3.1%p다"(2026-12-02 17385)처럼 두 조사에 공통인 문장은 이번 조사 설명이기도 하다.
    const otherBlock = field && field !== "confidence" && !sharedLine && !(sentenceIndex >= 0 && COMMON_SURVEYS.test(sentenceText))
      && otherSampleBlocks.find(b => number.index >= b.start && number.index < b.end);
    if (otherBlock) {
      return push({ item: `기사 수치(${REGISTRATION_FIELDS[field].label})`, registrationField: field, comparisonReason: "other_survey",
        detail: `표본 ${otherBlock.sample.raw.replace(/\s+/g, "")}인 다른 조사의 설명에 나온 ${REGISTRATION_FIELDS[field].label}입니다(이번 조사는 ${registeredSample}명). 이번 조사 PDF에는 원래 없는 값이라 대조하지 않았습니다.` });
    }
    if (field && methodSurvey === "other" && !sharedLine) {
      return push({ item: `기사 수치(${REGISTRATION_FIELDS[field].label})`, comparisonReason: "other_survey",
        detail: `기사에 함께 나온 다른 조사의 ${REGISTRATION_FIELDS[field].label}입니다(문장 속 조사 이름으로 판단). 이번 조사 PDF에는 원래 없는 값이라 대조하지 않았습니다.` });
    }
    // "민주당 지지층(371명, ±5%포인트)"(2026-12-04 폴리뉴스·뷰스앤뉴스): 괄호 안 사람 수가 전체 표본 수와 다르면 그 집단만의
    // 표본오차다. 등록현황에는 전체 표본오차만 있으므로 비교하지 않는다(거짓 빨강이었음).
    if (field === "margin") {
      const open = articleText.lastIndexOf("(", number.index);
      const inside = open >= sentence.start ? articleText.slice(open + 1, number.index) : "";
      // "전남광주/전북 100명(조사완료 사례수) 기준 표본오차는 최대 ±10%포인트"(2026-12-13 갤럽 17400)처럼 '○명 … 기준'으로 적은 집단도 같다.
      const based = [...articleText.slice(sentence.start, number.index).matchAll(/([\d,]+)\s*명[^.。]{0,25}?기준/g)].at(-1);
      const count = (!inside.includes(")") && /([\d,]+)\s*명/.exec(inside)) || based;
      const total = registrationValue(registration, "sample")?.value;
      if (count && Number(count[1].replace(/,/g, "")) !== total) {
        return push({ item: "기사 수치(집단 표본오차)", comparisonReason: "subgroup_margin",
          detail: `괄호 안 ${count[0].replace(/\s+/g, "")}의 집단만 따로 적은 표본오차로 보입니다. 등록현황에는 전체(${total ?? "?"}명) 표본오차만 있어 대조하지 않았습니다.` });
      }
    }
    // "유효표본 약 1,000명"(2026-12-13 갤럽 17400): '약'을 붙인 표본 수는 어림값이라 등록값과 같은지 단정하지 않는다.
    if (field === "sample" && APPROX_BEFORE.test(articleText.slice(Math.max(sentence.start, number.index - 6), number.index))) {
      const found = registrationValue(registration, field);
      if (!found || Math.abs(number.value - found.value) > tol) return push({ item: `기사 수치(${REGISTRATION_FIELDS[field].label})`, registrationField: field, comparisonReason: "approximate_expression",
        detail: `기사 ${number.raw}는 '약'을 붙인 어림값입니다(등록현황 ${found ? found.value + "명" : "값 없음"}). 단일 값과 같은지 단정하지 않습니다.` });
    }
    if (field) {
      const label = REGISTRATION_FIELDS[field].label;
      const found = registrationValue(registration, field);
      if (!found) return push({ comparisonReason: "registration_value_unavailable", detail: `조사방법 수치(${label})입니다. 등록현황에서 값을 찾지 못해 직접 확인이 필요합니다.` });
      const diff = Math.abs(number.value - found.value);
      const pdf = locate(found.raw, "registration");
      const unit = field === "sample" ? "명" : "%";
      // 조사방법별 비율은 값이 다르면 단정하지 않는다(방법이 여럿인 조사·다른 조사 설명일 수 있음). 같을 때만 초록.
      if (diff > tol && (field === "ars" || field === "interview")) {
        return push({ item: `기사 수치(${label})`, registrationField: field, pdf, expected: `${found.value}${unit}`, difference: diff,
          detail: `기사 ${number.raw} ↔ 등록현황 ${label} ${found.value}${unit} — 값이 다릅니다. 조사방법이 여럿이거나 다른 조사 설명일 수 있어 단정하지 않습니다.` });
      }
      if (diff > tol && sharedLine) {
        return push({ item: `기사 수치(${label})`, registrationField: field, pdf, expected: `${found.value}${unit}`, difference: diff,
          detail: `기사가 여러 조사를 함께 '${number.raw.replace(/\s+/g, "")}'로 적었지만 이번 조사 등록현황 ${label}은 ${found.value}${unit}입니다. 기사가 조사마다 다른 값을 하나로 적은 것인지 직접 확인하세요.` });
      }
      // "지난 조사는 … 500명을 대상으로"처럼 다른 조사의 방법을 설명한 문장이면 빨강 금지(2026-11-21).
      if (diff > tol && field !== "sample" && otherSurveyCited && methodSurvey !== "own") {
        return push({ item: `기사 수치(${label})`, registrationField: field, pdf, expected: `${found.value}${unit}`, difference: diff,
          detail: `기사 ${number.raw} ↔ 등록현황 ${label} ${found.value}${unit} — 값이 다르지만, 이 기사에는 기간·표본이 다른 조사도 함께 나오고 이 문장에는 어느 조사 값인지 적혀 있지 않아 단정하지 않습니다.` });
      }
      if (diff > tol && (OTHER_POLL_CUE.test(sentenceText) || otherDateSentences.has(sentenceIndex))) {
        return push({ item: `기사 수치(${label})`, registrationField: field, pdf, expected: `${found.value}${unit}`, difference: diff,
          detail: `기사 ${number.raw} ↔ 등록현황 ${label} ${found.value}${unit} — 값이 다르지만 다른 조사를 설명하는 문장일 수 있어 단정하지 않습니다.` });
      }
      return push({
        item: `기사 수치(${label})`, registrationField: field, pdf, expected: `${found.value}${unit}`, difference: diff,
        status: diff <= tol ? "충족·일치" : "수치 불일치",
        detail: `기사 ${number.raw} ↔ 등록현황 ${label} ${found.value}${unit}` + (diff <= tol ? "" : ` — 등록된 값과 다릅니다(차이 ${Number(diff.toFixed(3))}).`),
      });
    }
    if (number.unit === "%대") return push({ comparisonReason: "approximate_expression", detail: "\"%대\"처럼 범위로 뭉뚱그린 표현은 단일 값과 비교하지 않습니다." });
    // 2026-11-29 아이뉴스24(17380): "지지율이 7주째 40% 초반대를 횡보"의 40%를 '초반대' 속 '반대'를 찬반 응답으로 읽어
    // 다른 문항(탄핵 찬반)의 '반대 42%'와 비교해 거짓 빨강이 났다. "N% 초반·중반·후반(대)"와 "39%~41%"처럼 물결표로
    // 이은 범위의 두 숫자는 범위 표현이라 단일 값과 비교하지 않는다(회색).
    // 단 "오세훈(8%-13%-16%)"처럼 괄호 안에 셋 이상 이은 것은 범위가 아니라 집단별 나열이다(2026-12-05).
    const dashList = /\(\s*\d+(?:\.\d+)?%(?:\s*[-–~]\s*\d+(?:\.\d+)?%){2,}\s*\)/;
    const listAround = [...articleText.slice(Math.max(sentence.start, anchor.start - 30), Math.min(sentence.end, anchor.end + 30)).matchAll(new RegExp(dashList, "g"))]
      .some(m => { const from = Math.max(sentence.start, anchor.start - 30) + m.index; return from < anchor.start && from + m[0].length > anchor.end; });
    if (!listAround && (RANGE_AFTER.test(articleText.slice(anchor.end, anchor.end + 8)))
      || !listAround && RANGE_BEFORE.test(articleText.slice(Math.max(sentence.start, anchor.start - 10), anchor.start))) {
      return push({ comparisonReason: "approximate_expression", detail: "\"40% 초반대\"·\"39%~41%\"처럼 범위로 쓴 표현은 단일 값과 비교하지 않습니다." });
    }

    // 지난 조사와의 비교 표시: "96.3%→78.2%"의 앞 값, "15.7%↑"·"(+10.4%p)"·"(1.4%p↑)" 같은 증감 값(2026-11-22 올리서치·디지털타임스).
    const afterRaw = articleText.slice(anchor.end, anchor.end + 4), beforeRaw = articleText.slice(Math.max(0, anchor.start - 2), anchor.start);
    if (/^\s*(?:→|->|⇒|➝|➡)/.test(afterRaw)) return push({ status: NOT_COMPARABLE, detail: "화살표(→) 앞의 값은 지난 조사 결과로 보입니다. 이번 결과표에 없는 값이라 대조 대상이 아닙니다.", changeKind: "prior" });
    if (number.unit === "%" && (PRIOR_FROM.test(articleText.slice(anchor.end, anchor.end + 50)) || PRIOR_FROM_DELTA.test(articleText.slice(anchor.end, anchor.end + 30)))) return push({ status: NOT_COMPARABLE, detail: "'○%에서 ○%로'의 앞 값은 지난 조사 결과로 보입니다. 이번 결과표에 없는 값이라 대조 대상이 아닙니다.", changeKind: "prior" });
    if (/^\s*(?:[↑↓]|[▲▼](?!\s*[가-힣A-Za-z]))/.test(afterRaw) || /[+＋−]\s*$/.test(beforeRaw) || (number.unit === "%p" && /-\s*$/.test(beforeRaw) && /\(\s*-\s*$/.test(articleText.slice(Math.max(0, anchor.start - 3), anchor.start)))) {
      return push({ status: NOT_COMPARABLE, detail: "지난 조사 대비 증감 표시(↑↓·+/−)입니다. 이번 결과표에 없는 값이라 대조 대상이 아닙니다.", changeKind: "change" });
    }
    if (number.unit === "%" && PERCENT_AS_CHANGE.test(articleText.slice(anchor.end, anchor.end + 40))) {
      return push({ status: NOT_COMPARABLE, changeKind: "change",
        detail: "바로 뒤에 오르내림 말과 이번 값이 이어 나와 지난 조사 대비 증감 폭(%p를 %로 적은 것)으로 보입니다. 이번 결과표 값과 비교하지 않았습니다. 단위 표기(%p)는 직접 확인하세요." });
    }

    // "낮다(40.6%)도 40% 상회"처럼 바로 앞에서 확인한 값의 경계를 다시 설명한 경우.
    const previous = resolved.at(-1);
    const bound = number.unit === "%" && articleText.slice(anchor.end, sentence.end).match(/^\s*(?:를|을)?\s*(상회|웃돌|초과|밑돌|하회|미만)/);
    if (bound && previous?.sentence === sentenceIndex && /^\s*[)”’'"]*\s*(?:도|은|는)\s*$/.test(articleText.slice(previous.end, anchor.start))) {
      const { cell } = previous;
      const above = /상회|웃돌|초과/.test(bound[1]);
      const matches = above ? cell.value > number.value : cell.value < number.value;
      if (matches) return push({ status: "충족·일치", expected: cell.raw,
        pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.title },
        detail: `${cellLabel({ title: cell.title }, cell)}의 ${cell.value}%는 기사에서 말한 ${number.raw} ${above ? "초과" : "미만"}에 해당합니다.` });
    }

    // "국민의힘과 민주당의 지지율 격차는 37.4%였다"(2026-12-04 리얼미터 17383): %p를 %로 적은 두 값의 차이다. 칸 값과 비교하지 않는다.
    if (number.unit === "%" && /(?:격차|차이)\s*(?:는|가|은|도)?\s*$/.test(articleText.slice(Math.max(sentence.start, number.index - 12), number.index)))
      return push({ comparisonReason: "gap_as_percent", detail: "두 수치의 격차(차이)를 %로 적은 것으로 보여 표 칸과 비교하지 않았습니다. 두 값의 차이를 직접 확인하세요." });

    // 2) %p — 같은 문장(없으면 같은 문단의 앞 문장)의 두 수치 차이(격차)인지 확인
    if (number.unit === "%p") {
      // "10%p 넘게 벌어졌다"·"10%p 이상 앞선"·"15%p 안팎의 차이"(2026-12-23 QA): %와 같이 기준값·어림 표현이다. 단일 격차와 비교하지 않는다.
      // 증감을 말하는 문장("10%p 이상 하락")은 아래의 증감폭(비해당) 판단을 그대로 따른다.
      if (approximate && !CHANGE_CUE.test(sentenceText) && !OTHER_POLL_CUE.test(sentenceText)) return push({ comparisonReason: "approximate_expression", detail: "기사의 어림값·기준값 표현입니다(예: 10%p 이상). 결과표의 두 값 차이와 직접 비교하지 않습니다." });
      // 증감 단서가 있어도 먼저 이번 조사 두 수치의 격차인지 확인한다("'부정평가'가 '긍정평가' 대비 26.9%p 앞서",
      // 2026-11-21 에브리뉴스 48877). 격차와 같지 않을 때만 증감폭으로 본다.
      const changeCue = CHANGE_CUE.test(sentenceText) || OTHER_POLL_CUE.test(sentenceText);
      const changeNote = "이전 조사 대비 증감폭으로 보입니다. 이번 결과표에 없는 값이라 대조 대상이 아닙니다.";
      // "격차는 5.0%포인트에서 3.7%포인트로"의 뒤 값은 이번 조사 격차이므로 지난 시점 표현이 있어도 빼지 않는다(2026-12-05).
      const currentOfFromTo = /(?:%|퍼센트)\s*(?:포인트|p)\s*에서\s*$/i.test(articleText.slice(Math.max(sentence.start, number.index - 15), number.index));
      if (PRIOR_PERIOD_CUE.test(sentenceText) && !currentOfFromTo) return push({ status: NOT_COMPARABLE, detail: changeNote, changeKind: "change" });
      // "44.9%에서 42.4%로 2.5%포인트 빠졌다": 바로 앞 '지난 값 → 이번 값'의 차이(2026-11-22 뉴스토마토 17322)
      const fromTo = articleText.slice(Math.max(sentence.start, number.index - 40), number.index).match(/(\d+(?:\.\d+)?)\s*%\s*에서\s*(\d+(?:\.\d+)?)\s*%\s*(?:로|으로)\s*,?\s*$/);
      if (fromTo && Math.abs(Math.abs(Number(fromTo[1]) - Number(fromTo[2])) - number.value) <= 0.1 + 1e-9) {
        return push({ status: NOT_COMPARABLE, detail: `지난 조사 값(${fromTo[1]}%)과 이번 값(${fromTo[2]}%)의 차이입니다. 이번 결과표에 없는 값이라 대조 대상이 아닙니다.`, changeKind: "change" });
      }
      const context = contexts[sentenceIndex];
      const before = resolved.filter(r => r.index < number.index && (!surveys?.active || !context?.explicit || r.cell.tableId === context.table.id));
      let pair = before.filter(r => r.sentence === sentenceIndex).slice(-2);
      if (pair.length < 2) {
        const current = before.filter(r => r.sentence === sentenceIndex);
        // "… 더불어민주당 32.2%, 국민의힘은 42.7%을 기록했다.(문단 끝) 양당 간 격차는 10.5%p로"(2026-12-07 TV조선 17393):
        // '격차·차이'라고 밝힌 문장이면 바로 앞 문단의 마지막 문장 숫자와도 짝짓는다(값이 같을 때만 초록, 빨강 없음).
        const gapWord = /격차|차이/.test(articleText.slice(sentence.start, number.index));
        const previous = before.filter(r => r.sentence === sentenceIndex - 1 && (r.paragraph === sentence.paragraph || (gapWord && r.paragraph === sentence.paragraph - 1)));
        // "부정평가가 68.3%로 가장 높았다. 긍정평가는 31.0%로 두 응답의 격차는 37.3%p" (2026-11-21)
        pair = current.length === 1 && previous.length ? [previous.at(-1), current[0]] : previous.slice(-2);
      }
      // "김 대표와 조 원장의 격차는 21.7%p"처럼 문장에 두 이름이 있으면 같은 문단 앞쪽에서 그 두 칸(같은 행)을 찾는다(2026-11-21)
      const pStart = toCompact(map, sentence.start), here = toCompact(map, number.index);
      // 직전 수치들 뒤에 두 응답명을 명시한 격차는 같은 표·집단에서 그 두 열을 고른다.
      const last = before.at(-1);
      if (last && last.sentence === sentenceIndex) {
        const table = tables.find(t => t.id === last.cell.tableId);
        const afterLast = toCompact(map, last.end);
        const labels = [...new Set((mentions.get(table)?.columns || []).filter(c => c.start >= afterLast && c.end <= here).map(c => c.key))];
        if (labels.length === 2) {
          const namedPair = labels.map(key => before.findLast(r => r.cell.tableId === last.cell.tableId && r.cell.row === last.cell.row
            && r.paragraph >= sentence.paragraph - 1 && r.cell.column === key));
          if (namedPair.every(Boolean)) pair = namedPair;
        }
      }
      const named = [...new Set(tables.flatMap(t => mentions.get(t).columns.filter(c => c.start >= pStart && c.end <= here).map(c => c.key)))];
      if (named.length === 2 && !before.some(r => r.sentence === sentenceIndex)) {
        const found = named.map(k => before.filter(r => r.paragraph === sentence.paragraph && r.cell.column === k).at(-1));
        if (found.every(Boolean) && found[0].cell.row === found[1].cell.row) pair = found;
      }
      // "국민의힘은 … 42.7%, 민주당은 0.4%p 오른 32.2%로 집계됐다. (각각 전주보다 0.4%p, 0.1%p 상승했다.) 양당 격차는 10.5%p"
      // (2026-12-09 리얼미터 17393 데일리안·파이낸셜·중앙이뉴스·톱스타): '격차·차이·앞섰다'라고 밝힌 숫자는 같은 문단(또는 바로 앞 문단)
      // 앞 3문장 안의 같은 표·같은 집단 두 응답 중 차이가 정확히 같은 짝이 있으면 초록이다. 못 찾으면 예전처럼 회색(빨강 없음).
      if (pair.length < 2 && /격차|차이|앞섰|앞서|앞선|뒤졌|뒤진|벌어/.test(articleText.slice(sentence.start, number.index))) {
        // "긍정·부정 평가 간 격차는 24.8%p"(2026-12-13 QA 이데일리 17385: 긍정 37.4%는 앞 문단, 3문장보다 앞)처럼 두 응답 이름을
        // 직접 밝혔으면, 앞 두 문단까지의 그 두 칸 값도 짝 후보다(정확히 같을 때만 초록인 것은 그대로).
        const gapLead = articleText.slice(sentence.start, number.index);
        const sides = /긍정/.test(gapLead) && /부정/.test(gapLead) ? [/^(?:잘하고있|잘함|잘한다|긍정)/, /^(?:잘못하고있|잘못함|잘못한다|부정)/] : [];
        const near = before.filter(r => (r.sentence >= sentenceIndex - 3 && r.paragraph >= sentence.paragraph - 1)
          || (r.paragraph >= sentence.paragraph - 2 && ((named.length === 2 && named.includes(r.cell.column))
            || sides.some(re => re.test(squeeze(r.cell.column_label || r.cell.column))))));
        let hit = null;
        for (const [k, a] of near.entries()) for (const b of near.slice(k + 1)) {
          if (a.cell.tableId !== b.cell.tableId || a.cell.row !== b.cell.row || a.cell.column === b.cell.column) continue;
          // 같은 결과표에 적힌 두 값의 차이라 반올림 오차가 없다: 정확히 같을 때만(기사 숫자는 완벽 일치 원칙).
          if (Math.abs(Math.abs(a.cell.value - b.cell.value) - number.value) <= 1e-9) hit = [a, b];
        }
        if (hit) {
          const gap = Math.abs(hit[0].cell.value - hit[1].cell.value);
          return push({ status: "충족·일치", expected: `${Number(gap.toFixed(3))}%p`, difference: Math.abs(number.value - gap),
            pdf: { role: "statistics", page: hit[0].cell.page, rect: hit[0].cell.rect, quote: hit[0].cell.raw, method: "text" },
            detail: `앞 문장의 두 수치 ${hit[0].cell.raw}·${hit[1].cell.raw}의 차이는 ${Number(gap.toFixed(3))}%p — 기사와 같습니다.` });
        }
      }
      if (pair.length < 2) return push(changeCue ? { status: NOT_COMPARABLE, detail: changeNote, changeKind: "change" } : { detail: "격차·증감폭(%p)으로 보이나 어떤 두 수치의 차이인지 확정하지 못했습니다." });
      if (pair[0].cell.tableId !== pair[1].cell.tableId || pair[0].cell.row !== pair[1].cell.row || pair[0].cell.column === pair[1].cell.column) {
        // "40대 역시 4.5%p 떨어졌고"처럼 변화폭 단서가 있으면 앞 문장의 다른 집단 숫자와 짝짓지 않고 지난 조사 대비 증감으로 본다.
        return push(changeCue ? { status: NOT_COMPARABLE, detail: changeNote, changeKind: "change" } : { detail: "같은 표·집단의 두 응답을 확인할 수 없어 격차를 직접 대조해야 합니다." });
      }
      const gap = Math.abs(pair[0].cell.value - pair[1].cell.value);
      const diff = Math.abs(number.value - gap);
      const ok = diff <= 0.1 + 1e-9; // 두 값을 각각 반올림한 오차까지 허용
      if (!ok && changeCue) return push({ status: NOT_COMPARABLE, detail: changeNote, changeKind: "change" });
      return push({
        status: ok ? "충족·일치" : "추가 확인 필요", expected: `${Number(gap.toFixed(3))}%p`, difference: diff,
        pdf: { role: "statistics", page: pair[0].cell.page, rect: pair[0].cell.rect, quote: pair[0].cell.raw, method: "text" },
        detail: `두 수치 ${pair[0].cell.raw}·${pair[1].cell.raw}의 차이는 ${Number(gap.toFixed(3))}%p` +
          (ok ? " — 기사와 같습니다." : `로 기사 ${number.raw}와 다릅니다. 어떤 두 수치의 차이인지 직접 확인하세요.`),
      });
    }

    // 3) 결과표 수치 → 행·열 연결
    const nPos = toCompact(map, number.index);
    const sStart = toCompact(map, sentence.start), sEnd = toCompact(map, sentence.end);
    const numberPositions = numbers.filter(n => n.index >= sentence.start && n.index < sentence.end && n !== number).map(n => toCompact(map, n.index));
    // 증감·지난 값("1.4%p 하락한", "(27.8%→", "8.6%(1.4%p↑)")은 이번 조사의 다른 응답이 아니므로, 열 이름과 숫자
    // 사이에 끼어 있어도 연결을 끊지 않는다(2026-11-22 올리서치 — "오세훈 시장은 직전 조사 대비 0.3%p 하락한 18.1%").
    // "긍정평가는 11월 초 34.7%, 11월 말 34.0%"처럼 다른 시점 이름이 붙은 숫자도 이번 조사의 다른 응답이 아니다(2026-12-02 리서치뷰).
    const periodLed = n => { const p = articlePeriod(articleText.slice(Math.max(sentence.start, n.index - 20), n.index), ownDates); return Boolean(p && !p.current); };
    const realBetween = numbers.filter(n => n.index >= sentence.start && n.index < sentence.end && n !== number && !isChangeValue(articleText, n) && !periodLed(n)).map(n => toCompact(map, n.index));
    const nEnd = toCompact(map, anchor.end);
    const numberEnds = numbers.filter(n => n.index >= sentence.start && n.index < sentence.end && n !== number).map(n => toCompact(map, n.index + n.raw.length));
    // 숫자 바로 뒤에 따옴표로 붙은 응답 이름(어느 표든). 비교한 칸과 다르면 연결을 확신할 수 없다.
    const labeledAfter = [...new Set(tables.flatMap(t => mentions.get(t).columns.filter(c => c.start >= nEnd && c.start - nEnd <= 2
      && /^[가이은는]?['"‘’“”]$/.test(compact.slice(nEnd, c.start))).map(c => c.key)))];
    const candidates = [];
    const context = contexts[sentenceIndex];
    const isApproval = approvalContexts[sentenceIndex];
    let ambiguousList = false;
    let cellsWithoutResponse = [];
    // 평가 이유 목록 표(갤럽 '긍정/부정 평가 이유', 2026-11-27)는 문장에 이유를 말하는 표현이 있을 때만 후보로 본다.
    // 없으면 "'잘못한다'는 국민의힘 지지층(87%)"이 이유 항목 '전반적으로 잘못한다'에 끌려간다(17369 회귀 점검).
    // "‘경제·민생’(10%), ‘전반적으로 잘한다’(7%)가 뒤를 이었다"처럼 앞 문장의 이유 목록을 이어 가는 문장도 이유 문장이다(연합뉴스).
    const previousSentence = sentences[sentenceIndex - 1]?.paragraph === sentence.paragraph ? sentences[sentenceIndex - 1] : null;
    const nearStart = toCompact(map, previousSentence ? previousSentence.start : sentence.start);
    const reasonSentence = /이유|꼽|선택|들었/.test(sentenceText)
      || (previousSentence && /이유/.test(articleText.slice(previousSentence.start, previousSentence.end)) && REASON_CONTINUE.test(sentenceText));
    // 이유 목록은 긍정·부정 두 표에 같은 항목 이름이 있으므로, 숫자 값이 아니라 문맥의 긍정/부정 방향으로 표를 정한다.
    const polarity = reasonSentence ? reasonPolarity(articleText, sentences, number.index) : null;
    const monthlySentence = MONTHLY_CUE.test(sentenceText);
    // 숫자 바로 앞의 시점("8월 36.2%", "2016년 10월 말(30.3%)", "지난달 초 34.7%"). 이번 조사와 다르면 그 시점의 월별 줄과만 비교한다.
    let period = number.unit === "%" ? articlePeriod(articleText.slice(sentence.start, number.index), ownDates) : null;
    // "직전 조사 결과(심판론 57.7%, 지원론 34.0%)"·"직전 조사에서 긍정 34.7%, 부정 62.8%였던"(2026-12-05 같은 줄 회색 점검):
    // 바로 앞 숫자들과 짧은 이름만 끼고 나열된 숫자는 맨 앞 숫자의 시점을 이어받는다('이번'·'현재' 등이 끼면 끊는다).
    if (!period && number.unit === "%") {
      let at = numbers.indexOf(number), end = number.index;
      for (let k = 0; k < 5 && at > 0; k++) {
        const prev = numbers[at - 1];
        if (prev.index < sentence.start || prev.unit !== "%") break;
        const gap = articleText.slice(prev.index + prev.raw.length, end);
        // 쉼표·가운뎃점·vs로 나열한 경우만("34.4%에서 20.7%로"의 뒤 값은 이번 값).
        if (!/^[^.%\d]{0,14}$/.test(gap) || !/^\s*(?:,|·|ㆍ|vs\.?|대\s)/.test(gap) || /이번|현재|최근|올해|반면|하지만|그러나/.test(gap) || /주|월|차/.test(gap)) break;
        const p = articlePeriod(articleText.slice(sentence.start, prev.index), ownDates);
        if (p) { period = p.current ? null : p; break; }
        at--; end = prev.index;
      }
    }
    const pastPeriod = period && !period.current ? period : null;
    // 4-합계(2026-12-02 리서치뷰 17388 "민주당·조국혁신당·진보당의 지지율 합계는 41.1%", 꽃 17386 "'적합한 후보가 없다'와 '잘 모르겠다'를 합친 응답은 12.0%").
    // 숫자 앞 같은 문장에 합계 낱말이 있으면, 문장에 이름이 나온 전체 줄 칸 2~5개를 더해 정확히 같을 때만 초록. 아니면 빨강 금지.
    const sumBefore = number.unit === "%" ? articleText.slice(Math.max(sentence.start, number.index - 40), number.index) : "";
    if (SUM_CUE.test(sumBefore) && !pastPeriod) {
      sumCue = true;
      const found = sumOfMentioned(tables, articleText.slice(sentence.start, number.index), number.value, decimals);
      // 칸 하나와 정확히 같으면 그 판정이 먼저다(예: 표에 '낮다(계)' 칸이 따로 있음). 아니면 이 합계 판정으로 바꾼다(push 참고).
      if (found) {
        const first = found.cells[0], raw = found.cells.map(c => c.raw.replace(/%$/, "")).join("+");
        sumGreen = { status: "충족·일치", expected: raw, difference: 0, comparisonReason: "sum",
          pdf: { role: "statistics", page: first.page, rect: first.rect, extraRects: found.cells.slice(1).filter(c => c.page === first.page && c.rect).map(c => c.rect), quote: raw, method: "text", table: found.table.title,
            row: first.row_label || first.row, column: found.cells.map(c => c.column_label || c.column).join("+") },
          detail: `기사 ${number.raw} ↔ 통계표 ${raw} = ${found.sum.toFixed(decimals ?? 1)} (${found.table.title || "표"} / ${first.row_label || first.row}, ${first.page}쪽) — 일치. 기사가 여러 응답을 더한 값으로 적어 문장에 나온 칸들을 더해 비교했습니다.` };
      }
    }
    // 4-동률(2026-12-05 담당자 시험, 알파경제 17392 "부산·울산·경남에서는 두 정당이 31%로 동률을 이뤘다"):
    // '두 정당·양당·두 후보'가 숫자 앞에, '동률·같은·동일'이 숫자 뒤에 오면, 문장에 나온 집단 줄에서 그 값과 정확히 같은
    // 칸이 딱 두 개인 표·줄이 하나뿐일 때만 초록. 못 찾으면 원래 판정 그대로(빨강을 만들지 않음).
    if (number.unit === "%" && !pastPeriod && !sumGreen
      && /(?:두|양)\s*(?:정당|당|후보|사람|인물)|양당|양측|양자/.test(articleText.slice(Math.max(sentence.start, number.index - 20), number.index))
      && /^%?\s*(?:로|으로|씩|의)?\s*(?:동률|같|동일|똑같|나란히)/.test(articleText.slice(number.index + number.raw.length - 1, number.index + number.raw.length + 12))) {
      const found = tiedCells(tables, articleText.slice(sentence.start, number.index), number.value);
      if (found) {
        const [a, b] = found.cells, raw = `${a.raw}·${b.raw}`;
        sumGreen = { status: "충족·일치", expected: a.raw, difference: 0, comparisonReason: "tie",
          pdf: { role: "statistics", page: a.page, rect: a.rect, quote: a.raw, method: "text", table: found.table.title,
            row: a.row_label || a.row, column: `${a.column_label || a.column}·${b.column_label || b.column}` },
          detail: `기사 ${number.raw} ↔ 통계표 ${raw} (${found.table.title || "표"} / ${a.row_label || a.row} / ${a.column_label || a.column}·${b.column_label || b.column}, ${a.page}쪽) — 일치. 기사가 두 응답이 같은 값(동률)이라고 적어 그 줄에서 값이 같은 두 칸을 확인했습니다.` };
      }
    }
    for (const table of tables) {
      if (table.monthly && !monthlySentence) continue;
      if (/이유/.test(table.title || "") && !reasonSentence) continue;
      if (polarity && /이유/.test(table.title || "") && titlePolarity(table.title) && titlePolarity(table.title) !== polarity) continue;
      // "%" 칸이라도 100을 넘는 값(예: 표본설계 표의 232,283)은 비율이 아니므로 비교하지 않는다(2026-11-21).
      const cells = table.cells.filter(c => c.unit === number.unit && !(c.unit === "%" && c.value > 100));
      if (!cells.length) continue;
      const { rows, columns, titles } = mentions.get(table);
      const rowsBefore = rows.filter(r => r.start >= sStart && r.end <= nPos);
      let row = rowsBefore.at(-1);
      let ordered = dashRows(articleText, compact, map, sentence, numbers, mentions.get(table), number)
        || respectiveRows(articleText, compact, map, sentence, numbers, mentions.get(table), number)
        || pairedColumns(articleText, compact, map, sentence, numbers, mentions.get(table), number, table);
      // "뉴스토마토·천지일보 의뢰 여론조사에서 국민의힘 지지율은 각각 44.1%, 50.1%"(2026-12-21 아시아경제): '각각'이 조사를 나눈 것이면
      // (조사 구간이 이미 숫자마다 조사를 정함) 집단 수와 맞출 필요가 없다.
      if (ordered?.ambiguous && surveys?.respectiveAt?.(number.index)) ordered = null;
      if (ordered?.ambiguous) { ambiguousList = true; continue; }
      if (ordered && !ordered.keepRow) row = ordered.row;
      // "서울에서 민주당 지지율이 전국 평균(34%)보다 8%포인트 낮았다"(2026-12-13 시사위크 17400): '전국 평균' 바로 뒤 숫자는 앞에
      // 나온 집단(서울)이 아니라 전체 줄 값이다.
      if (TOTAL_AVERAGE_BEFORE.test(articleText.slice(Math.max(sentence.start, number.index - 12), number.index))) row = null;
      // 다른 시점의 숫자: 월별 줄이 있는 표에서 그 시점 줄과만 비교한다. 집단(행)을 함께 말하면 월별 줄(전체)과 비교할 수 없다.
      const periodKey = pastPeriod && !row ? periodRowFor(table, pastPeriod, ownDates) : null;
      if (pastPeriod && !periodKey && !pastPeriod.sameAsNow) continue;
      const inContext = context?.table === table && !otherDateSentences.has(sentenceIndex);
      let response = inContext && contextualResponse(compact, questionColumns.get(table), sStart, sEnd, nPos, nEnd, numberPositions);
      if (inContext && !response && /국정운영|직무수행/.test(table.key)) {
        const group = mentions.get(table).looseRows.findLast(r => r.start >= sStart && r.end <= nPos && /^지지율(?:은|이)?$/.test(compact.slice(r.end, nPos)));
        const approval = table.columnForms.find(c => c.form === "긍정평가");
        if (group && approval) { row = group; response = { ...approval, start: group.end, end: nPos }; }
      }
      // 열: 숫자 바로 앞(같은 문장, 40자 이내)의 열 이름. 그 사이에 다른 숫자가 있으면, 그 숫자들이
      // 행 이름으로 나열된 경우("조국혁신당 지지율이 40대(12.0%), 50대(17.5%)")에만 인정한다.
      let column = null, columnVia = "before";
      const columnsBefore = columns.filter(c => c.start >= sStart && c.end <= nPos);
      let nearest = columnsBefore.at(-1);
      // "전체의 37.6%가 찬성, 50.5% 반대했다"의 '찬성'은 앞 숫자(37.6%)의 응답이다. 바로 뒤에 붙은 응답 이름이
      // 있으면 그것을 이 숫자의 열로 쓴다(2026-11-22 뉴스핌).
      // "43.1%가 '잘 모르겠다'고 했고 30.1%는 '큰 차이가 없다'고"처럼 따옴표가 끼어도 앞 숫자의 응답이다. 그 이름은
      // 이 숫자의 열로 쓰지 않는다(2026-11-22 뉴스토마토 17322 — 30.1%를 '잘 모름'과 비교해 빨강 오판).
      // "잘모르겠다"는 겹치는 두 표현("잘모르겠"·"모르겠다")으로 잡히므로 같은 응답 이름의 맨 앞 위치를 쓴다.
      const labelStart = nearest ? Math.min(nearest.start, ...columnsBefore.filter(c => c.key === nearest.key && c.start < nearest.start && c.end > nearest.start).map(c => c.start)) : 0;
      // 단 "한동훈 16% 오세훈 14% 장동혁 11%"처럼 앞 숫자가 이미 자기 이름을 바로 앞에 달고 있으면, 그 뒤 이름은 다음 숫자의 것이다
      // (2026-12-04 폴리뉴스 — '오세훈'을 16%의 말로 보고 14%를 장동혁 칸과 비교했다).
      const ownName = k => { const st = numberPositions[k]; return columns.some(c => c.end <= st && st - c.end <= 1 && c.start >= sStart); };
      const ownedByPrevious = nearest && numberEnds.some((e, k) => e <= labelStart && /^(?:[가이은는의도]|으로|로)?['"‘’“”]?$/.test(compact.slice(e, labelStart)) && !ownName(k));
      // "57%가 '내란이다', 31%는 '내란이 아니다'"처럼 조사 뒤에 따옴표가 끼어도 바로 뒤 이름이다(2026-11-27 갤럽 17380 매경).
      // "5%만 적합하다고 응답"(2026-12-13 한겨레 17400)처럼 '만'이 붙어도 같다.
      const rightAfter = columns.find(c => c.start >= nEnd && c.start - nEnd <= 2 && /^(?:[가이은는의만]|만이)?['"‘’“”]?$/.test(compact.slice(nEnd, c.start)));
      // "37%가 한 후보자가 장관직에 적합하다는 의견을 냈고, 35%가 부적합하다고 응답"(2026-12-13 연합뉴스 17400): 앞 이름이 앞 숫자 뒤에
      // 있고(그 숫자의 말) 이 숫자 바로 뒤에 조사를 달고 다른 이름이 오면 그 이름이 이 숫자의 응답이다. 맞을 때만 초록(columnVia "after").
      const afterPrevious = nearest && rightAfter && /^(?:가|는|은|만|만이)/.test(compact.slice(nEnd, rightAfter.start))
        && numberEnds.some(e => e >= sStart && e <= labelStart);
      // "청년 고용과 정년 연장 중 무엇을 … 묻자 유권자의 73%가 청년 고용"(2026-12-13 연합인포맥스 17400): '○○ 중'·'○○ 가운데'의
      // 이름은 질문의 보기 나열이라 이 숫자의 응답이 아니다. 바로 뒤 이름이 있으면 그것을, 없으면 열을 정하지 않는다.
      const choiceList = nearest && /^(?:중|가운데)/.test(compact.slice(nearest.end, nearest.end + 3));
      if (choiceList && !(rightAfter && /^(?:가|는|은|만|만이|이)/.test(compact.slice(nEnd, rightAfter.start)))) nearest = null;
      else if ((ownedByPrevious || afterPrevious || choiceList) && rightAfter && rightAfter.key !== nearest.key) { nearest = null; column = rightAfter; columnVia = "after"; }
      // 단, "'긍정' 35.0% '부정' 61.9%"·"'매우 찬성한다'(23.4%)"·"'높다'(매우 13.2%)"처럼 이름 바로 뒤에 이 숫자가 오면 이 숫자의 응답이다.
      else if (ownedByPrevious && /['"‘’“”]$/.test(compact.slice(0, labelStart))
        && /[가-힣]/.test(compact.slice(nearest.end, nPos).replace(/매우|대체로|다소|약간|전혀|별로|아주/g, ""))) nearest = null;
      // "9%는 답하지 않았다"(2026-12-13 한국경제 17400): 모름·응답거절 칸의 값이다. 그 칸이 있으면 그것과 비교한다(맞을 때만 초록), 없으면 열을 정하지 않는다.
      if (NO_ANSWER_AFTER.test(articleText.slice(number.index + number.raw.length, number.index + number.raw.length + 16))) {
        const unknown = table.columnForms.find(f => /모름|무응답|응답거절|모르겠/.test(f.key));
        nearest = null;
        if (unknown) { column = { start: nEnd, end: nEnd, key: unknown.key, form: unknown.form }; columnVia = "after"; }
      }
      if (nearest && nPos - nearest.end <= 160) {
        // 공백을 뺀 위치라 "긍정평가35.0%"처럼 이름 끝과 숫자 시작이 같은 위치일 수 있다(>= 로 비교, 2026-11-21 에브리뉴스 48877).
        const between = numberPositions.filter(p => p >= nearest.end && p < nPos);
        const real = realBetween.filter(p => p >= nearest.end && p < nPos);
        // "「반대한다」는 국민의힘 지지층(49.6%) 보수 응답층(49.4%) … 대구.경북 (38.4%)"처럼 집단(값)이 이어지는 나열은
        // 열 이름에서 멀어도 같은 열이다. 사이의 숫자가 모두 바로 앞에 집단 이름을 달고 있을 때만 인정한다.
        const rowLed = p => rows.some(r => r.end <= p && p - r.end <= 2);
        const listed = row && row.start > Math.max(...real) && nPos - row.end <= 2 && real.every(rowLed);
        if (nPos - nearest.end <= 40 && !between.length) column = nearest;
        else if (nPos - nearest.end <= 40 && !real.length) {
          column = nearest;
          // "국민의힘은 1.3%p 내린 25.8%"(2026-12-08 디지털타임스 — 실제 27.1): 이름과 숫자 사이가 '증감 값 + 오르내림 말'뿐이면
          // 확실한 연결이다(틀리면 빨강). 그 밖의 증감 값 끼임은 지금처럼 맞을 때만 초록.
          columnVia = AUX_TIGHT.test(compact.slice(nearest.end, nPos)) ? "before" : "aux";
        }
        else if (nPos - nearest.end <= 40 && row && row.start > Math.max(...between)) { column = nearest; columnVia = "list"; }
        else if (real.length && listed) { column = nearest; columnVia = "list"; }
      }
      // "민주당 지지층선 58.0% '높다'"처럼 숫자 바로 뒤 따옴표 속 응답 이름이 그 숫자의 열이다. 숫자 바로 앞에 붙은
      // 이름이 없을 때만 쓰고, 이렇게 연결한 값은 맞을 때만 초록으로 쓴다(2026-11-22 올리서치·디지털타임스).
      const tight = columns.find(c => c.start >= nEnd && c.start - nEnd <= 2 && /^[가이은는]?['"‘’“”]$/.test(compact.slice(nEnd, c.start)));
      if (tight && (!column || nPos - column.end > 2) && tight.key !== column?.key) { column = tight; columnVia = "tight"; }
      // "'청년 고용'과 '정년 연장' 중 … 물은 결과에서는 73%가 청년 고용을, 18%는 정년 연장을 택했고 9%는 의견을 유보했다"
      // (2026-12-14 부산일보 17400): 숫자에 조사로 바로 붙은 뒤 이름이 그 숫자의 응답이다. 앞 이름이 숫자에 바로 붙어 있지 않을 때만
      // 바꾸고, 맞을 때만 초록(columnVia "after"). '의견을 유보'·'모르겠다'는 그 표의 모름·유보 칸이다.
      if (column && columnVia === "before" && nPos - column.end > 2) {
        const glued = columns.find(c => c.start >= nEnd && c.start - nEnd <= 2 && c.key !== column.key && /^(?:가|는|은|이|만)['"‘’“”]?$/.test(compact.slice(nEnd, c.start))
          && !numberPositions.some(p => p >= c.end && p - c.end <= 3 && !/^(?:을|를|으로|로|에)/.test(compact.slice(c.end, p))));
        const unsure = /^(?:가|는|은|이)?['"‘’“”]?(?:의견을?유보|판단을?유보|답을?유보|잘모르겠|모르겠다|무응답|응답하지않)/.test(compact.slice(nEnd, nEnd + 12))
          && table.columnForms.find(f => /모름|유보|무응답/.test(f.key));
        if (glued) { column = glued; columnVia = "after"; }
        else if (unsure && unsure.key !== column.key) { column = { start: nEnd, end: nEnd, key: unsure.key, form: unsure.form }; columnVia = "after"; }
      }
      if (!column && !columnsBefore.length) {
        const after = columns.find(c => c.start >= nPos && c.start < sEnd && c.start - nPos <= 14);
        // "'매우 잘함' 23.3%, '잘하는 편' 13.3%"처럼 뒤 이름 바로 뒤에 자기 숫자가 있으면 그 이름은
        // 다음 숫자의 것이다(2026-11-21, 천지일보 3449949).
        // 단 "73%가 청년 고용, 18%가 정년 연장"(2026-12-13 한국경제)처럼 숫자에 조사로 바로 붙은 이름은 이 숫자의 것이다.
        const glued = after && /^(?:가|는|은|이|만)['"‘’“”]?$/.test(compact.slice(nEnd, after.start));
        const ownsNext = after && !glued && numberPositions.some(p => p >= after.end && p - after.end <= 6);
        // 숫자 뒤에서 가져온 이름은 확실한 연결이 아니다(맞을 때만 초록). "…"·쉼표 같은 구절 구분을 넘은 이름은 쓰지 않는다
        // (2026-12-03 리서치뷰 제목 "수도권 '여당 심판론' 60%…민주당, 차기 총선"의 60%를 민주당 지지율과 비교해 거짓 빨강).
        const crossesClause = after && /[…,;·|]|\.{2,}/.test(compact.slice(nEnd, after.start));
        if (after && !ownsNext && !crossesClause && !numberPositions.some(p => p > nPos && p < after.start)) { column = after; columnVia = "after"; }
      }
      // "국민의힘 지지층 93.0%, 개혁신당 지지층 71.7%, 조국혁신당 지지층에서 59.4%로 각 정당의 '부정평가'가"처럼
      // 집단(값) 나열 뒤에 응답 이름이 한 번 나오면 나열된 값은 모두 그 응답이다. 사이의 숫자가 모두 집단 이름을 바로
      // 앞에 달고 있을 때만 인정하고, 맞을 때만 초록으로 쓴다(2026-11-22 에브리뉴스 48877).
      if (!column && row && nPos - row.end <= 2) {
        const later = columns.find(c => c.start >= nEnd && c.start < sEnd && c.start - nEnd <= 80);
        const laterOwnsNext = later && numberPositions.some(p => p >= later.end && p - later.end <= 6);
        const between = later ? realBetween.filter(p => p > nPos && p < later.start) : [];
        const led = p => rows.some(r => r.end <= p && p - r.end <= 2);
        if (later && !laterOwnsNext && between.length && between.every(led)) { column = later; columnVia = "list"; }
      }
      // "진보당은 0.8%, 무당층은 4.3%"처럼 앞 숫자들이 정당(열) 이름을 달고 나열되다가 별칭(무당층)이 숫자 바로 앞에 오면,
      // 그 별칭은 '진보당 열의 무당층 행'이 아니라 무당층 열이다(2026-12-02 여론조사꽃 17385).
      if (column && columnVia === "list" && row?.type === "alias" && nPos - row.end <= 4 && !numberPositions.some(p => p >= row.end && p < nPos)
        && table.columnForms.some(f => f.form === row.form)
        && numberPositions.filter(p => p >= column.end && p < row.start).every(p => columns.some(c => c.end <= p && p - c.end <= 3))) column = null;
      // "무당층은 8.0%"처럼 별칭 행 뒤에 다른 열 이름이 없으면 그 표현은 열('없음')이다.
      if (!column && row?.type === "alias" && nPos - row.end <= 40 && !numberPositions.some(p => p >= row.end && p < nPos)) {
        const asColumn = table.columnForms.find(f => f.form === row.form);
        if (asColumn) { column = { start: row.start, end: row.end, key: asColumn.key, form: row.form }; row = rowsBefore.at(-2) || null; }
      }
      // "국민의힘 지지층의 92.9%가 자당 후보에게"는 그 정당 열(2026-11-21, 천지일보 3449773)
      if (!column && row && /자당/.test(compact.slice(sStart, sEnd))) {
        const own = table.columnForms.find(f => f.key === row.key);
        if (own && !numberPositions.some(p => p >= row.end && p < nPos)) column = { start: row.start, end: row.end, key: own.key, form: own.form };
      }
      // "18~29세(민주 24%·국힘 30%)와 30대(21%·30%)"(2026-12-13 QA 노컷뉴스 17392): 집단 바로 뒤 괄호 '(a%·b%)'는 같은 문장 앞
      // 괄호 '(A a%·B b%)'의 칸 이름(정당 이름 등)을 같은 자리 순서로 이어받는다. 칸 이름이 없거나 숫자 뒤 이름으로만 약하게
      // 이어진 경우(숫자 뒤 이름 'after', 앞 괄호 마지막 이름을 이어받은 'list')에만 쓴다(같은 뜻 단어는 아래 carriedVs가 맡는다).
      if ((!column || columnVia === "after" || columnVia === "list") && row) {
        // 비교용 글자열(compact)에서는 가운뎃점이 지워져 "(민주24%국힘30%)"처럼 붙어 있다: 구분 기호가 없어도 된다.
        const SEP = "(?:vs\\.?|대|·|ㆍ|,)?";
        const near = p => p - row.end >= 0 && p - row.end <= 2 && /^\(?(?:은|는|이|가|도|에서|에선|에서는|의)?\($/.test(compact.slice(row.end, p));
        const prev = compact.slice(Math.max(sStart, nPos - 14), nPos).match(new RegExp(`\\((\\d+(?:\\.\\d+)?)%${SEP}$`));
        const slot = near(nPos) && new RegExp(`^${SEP}\\d`).test(compact.slice(nEnd)) ? 0 : prev && near(nPos - prev[0].length + 1) ? 1 : -1;
        if (slot >= 0) {
          const opened = nPos - (slot ? prev[0].length : 1);
          const refs = [...compact.slice(sStart, opened).matchAll(new RegExp(`\\(([^()\\d%]{1,8}?)(\\d+(?:\\.\\d+)?)%(${SEP})([^()\\d%]{1,8}?)(\\d+(?:\\.\\d+)?)%\\)`, "g"))];
          const ref = refs.at(-1);
          if (ref) {
            const at = sStart + ref.index + 1 + (slot ? ref[1].length + ref[2].length + 1 + ref[3].length : 0);
            const named = columns.find(c => c.start === at && c.end === at + (slot ? ref[4] : ref[1]).length);
            if (named) { column = named; columnVia = "carried"; }
          }
        }
      }
      if (ordered || response) {
        column = ordered?.column || response;
        columnVia = ordered ? "ordered" : "context";
      }
      // 표의 칸 이름을 하나도 못 찾았을 때만 같은 뜻 단어장을 본다. 단어와 숫자 사이에 다른 숫자가 없어야 한다.
      // 단, "긍정 평가는 전주 대비 1%p 상승한 40%"처럼 사이에 낀 것이 지난 조사 대비 증감 값뿐이면 연결한다
      // (칸 이름의 'aux' 연결과 같은 규칙, 2026-11-24 17369 연합뉴스 등 7개 기사).
      if (!column && !/^\s*동률/.test(articleText.slice(number.index + number.raw.length, sentence.end))
        && !/각각\s*$/.test(articleText.slice(sentence.start, number.index))) {
        const meanings = mentions.get(table).meanings.filter(m => !GENERIC_SUPPORT.test(m.form) || isApproval);
        let said = meanings.filter(m => m.start >= sStart && m.end <= nPos && nPos - m.end <= 30
          && !realBetween.some(p => p >= m.end && p < nPos)).at(-1);
        // "응답자의 40%가 긍정, 50%가 부정 평가였다"(2026-12-05): 앞의 '긍정'은 40%의 말이다(숫자+조사 바로 뒤에 붙음).
        // 이 숫자 바로 뒤에도 조사만 끼고 뜻 단어가 붙어 있으면 그쪽을 쓴다.
        const ownedByPrev = said && /\d%(?:가|는|은|이)$/.test(compact.slice(Math.max(sStart, said.start - 4), said.start));
        // 앞에 없으면 숫자 '바로 뒤'에 조사만 끼고 붙은 뜻 단어("66%의 지지도", "40%가 긍정적으로 평가", "10%는 의견을 유보")
        // — 2026-11-25 경기일보·공공뉴스. 숫자와 단어 사이에 다른 숫자가 끼면 위 정규식에서 걸러진다. 같은 'meaning' 연결이라
        // 값이 똑같을 때만 초록, 다르면 회색이다(빨강 금지).
        const saidAfter = (!said || ownedByPrev) && meanings.find(m => {
          if (m.start < nEnd || m.end > sEnd) return false;
          const between = compact.slice(nEnd, m.start);
          if (/^[)\]'"’”]*(?:의|가|는|은|이|로|으로|를|을)?$/.test(between)) return true;
          return GENERIC_SUPPORT.test(m.form) && row && nPos - row.end === 1 && compact[row.end] === "("
            && GROUP_LIST_AFTER.test(between)
            && realBetween.filter(at => at > nPos && at < m.start).every(at => rows.some(r => r.end === at - 1 && compact[r.end] === "("));
        });
        // "권역별 긍정평가는 전남광주·전북 70%, 대전·세종·충청 42%, 인천·경기 40%"(2026-12-05 담당자: 한 줄에서 첫 숫자만 읽음):
        // 뜻 단어 뒤에 '집단 이름 + 숫자'가 줄지어 나오면, 사이 숫자마다 바로 앞에 집단 이름이 붙어 있을 때만 그 뜻 단어를 이어받는다.
        // 같은 'meaning' 연결이라 값이 똑같을 때만 초록(빨강 금지).
        // "진보층에서 65%"·"중도층은 46%"처럼 집단 이름과 숫자 사이에 조사만 있어도 된다.
        const groupLed = p => rows.some(r => r.end <= p && p - r.end <= 4 && /^\(?(?:은|는|이|가|도|에서|에선|에서는|의)?\(?$/.test(compact.slice(r.end, p)));
        const cleanSpan = (a, b, m) => !meanings.some(o => o !== m && o.start >= a && o.end <= b) && !columns.some(c => c.start >= a && c.end <= b);
        // (2026-12-08 위키트리 "서울은 부정 평가가 63.5%, 인천·경기는 55.1%, …, 부산·울산·경남은 61.0%") 나열 첫 숫자는 집단 이름 대신
        // 뜻 단어에 조사만 끼고 바로 붙어 있어도 된다(그 뜻 단어의 바로 앞에 집단 이름이 있을 때).
        const headOf = (m, p) => /^(?:은|는|이|가|도|에서|에선|에서는|의)?$/.test(compact.slice(m.end, p)) && rows.some(r => r.end <= m.start && m.start - r.end <= 4);
        const carriedBefore = !said && !saidAfter && row && groupLed(nPos) && meanings.filter(m => m.start >= sStart && m.end <= nPos && nPos - m.end <= 160
          && realBetween.some(p => p >= m.end && p < nPos)
          && realBetween.filter(p => p >= m.end && p < nPos).every(p => groupLed(p) || headOf(m, p)) && cleanSpan(m.end, nPos, m)).at(-1);
        // 뜻 단어가 나열 끝에 오는 경우("70대 이상(38%)과 60대(36%), 30대(33%)는 30%대 지지율", "중도층은 46%, 보수층은 16%의 지지도").
        // 뒤쪽 숫자들도 모두 집단 이름이 앞에 붙어 있어야 하고, 마지막 숫자는 조사만 끼고 그 단어에 붙어 있어야 한다.
        const carriedAfter = !said && !saidAfter && !carriedBefore && row && groupLed(nPos) && meanings.find(m => {
          if (m.start < nEnd || m.end > sEnd || m.start - nEnd > 160 || !cleanSpan(nEnd, m.start, m)) return false;
          const endOf = p => { const n = numbers.find(x => toCompact(map, x.index) === p); return n ? toCompact(map, n.index + n.raw.length) : -1; };
          // '30%대' 같은 어림 표현은 나열 숫자가 아니다.
          const later = realBetween.filter(p => p > nPos && p < m.start && compact[endOf(p)] !== "대" && compact[endOf(p) - 1] !== "대");
          if (!later.every(groupLed)) return false;
          // 나열의 마지막 숫자 자신이면 앞에 집단 이름이 붙은 숫자가 하나 이상 있어야 나열이다.
          if (!later.length && !realBetween.some(p => p >= sStart && p < nPos && groupLed(p))) return false;
          const lastEnd = later.length ? endOf(later.at(-1)) : nEnd;
          return lastEnd > 0 && /^[)\]'"’”]*(?:의|가|는|은|이|로|으로|를|을)?(?:\d+%대)?$/.test(compact.slice(lastEnd, m.start));
        });
        // "서울(긍정 32.7% vs 부정 65.7%)과 경기·인천(30.7% vs 65.9%)"·"△20대 이하(긍정 20.7% vs 부정 74.2%) △30대(21.9% vs 76.9%)"
        // (2026-12-05 같은 줄 회색 점검): 집단 바로 뒤 괄호 '(A% vs B%)'는 앞 괄호에 적은 응답 이름을 같은 자리 순서로 이어받는다.
        let carriedVs = null;
        if (!said && !saidAfter && !carriedBefore && !carriedAfter && row) {
          const VS = "(?:vs\\.?|대)";
          const here = compact.slice(Math.max(0, nPos - 1), Math.min(compact.length, nEnd + 4));
          const prevNumber = compact.slice(Math.max(0, nPos - 14), nPos).match(new RegExp(`\\((\\d+(?:\\.\\d+)?)%${VS}$`));
          const slot = here.startsWith("(") && groupLed(nPos) && new RegExp(`^${VS}`).test(compact.slice(nEnd)) ? 0 : prevNumber && groupLed(nPos - prevNumber[0].length + 1) ? 1 : -1;
          if (slot >= 0) {
            const from = Math.max(0, nPos - 220);
            const refs = [...compact.slice(from, nPos - (slot ? prevNumber[0].length : 1)).matchAll(new RegExp(`\\(([^()\\d%]{1,8}?)(\\d+(?:\\.\\d+)?)%${VS}([^()\\d%]{1,8}?)(\\d+(?:\\.\\d+)?)%\\)`, "g"))];
            const ref = refs.at(-1);
            if (ref) {
              const at = from + ref.index + 1 + (slot ? ref[1].length + ref[2].length + 1 + ref[0].slice(1 + ref[1].length + ref[2].length + 1).match(new RegExp(`^${VS}`))[0].length : 0);
              const form = slot ? ref[3] : ref[1];
              carriedVs = meanings.find(m => m.start === at && m.form === form) || null;
            }
          }
        }
        const carried = carriedBefore || carriedAfter || carriedVs;
        if (ownedByPrev && saidAfter) said = null;
        if (said || saidAfter || carried) { column = said || saidAfter || carried; columnVia = "meaning"; }
      }
      // "60.6%는 '낮다'(매우 44.9%)"의 44.9%는 '매우 낮다' 칸이다. 표에 그 칸이 없으면 이 표와 비교하지 않는다(2026-11-22).
      const intensity = compact.slice(Math.max(0, nPos - 6), nPos).match(/(매우|대체로|다소|약간|전혀|별로|아주)$/)?.[1];
      if (column && intensity && !column.key.startsWith(intensity)) {
        const strong = [...new Set(cells.map(c => c.column))].find(k => k.startsWith(intensity) && (k.includes(column.key.replace(/(?:한다|하다|다)$/, "")) || k.slice(intensity.length).startsWith(column.key.slice(0, 2))));
        if (!strong) continue;
        column = { ...column, key: strong }; columnVia = "intensity";
      }
      const afterNumber = articleText.slice(number.index + number.raw.length, sentence.end);
      const tie = row && (/^\s*동률/.test(afterNumber) || /각각\s*$/.test(articleText.slice(sentence.start, number.index)))
        && cells.some(c => c.row === row.key && c.column === "높다") && cells.some(c => c.row === row.key && c.column === "낮다")
        && (!column || ["높다", "낮다"].includes(column.key));
      // "▲국민의힘(398명)"·"중도층(410명)"처럼 집단 이름 바로 뒤의 인원수는 그 행의 사례수(조사완료·가중값 기준 중 하나)다.
      // 어느 기준인지 기사가 밝히지 않는 경우가 많아, 맞을 때만 초록으로 쓴다(2026-11-22 뉴스핌).
      // "대구·경북의 실제 응답자는 88명"(2026-12-07 경북매일 17393)처럼 집단 이름과 인원수 사이에 '응답자는'이 끼어도 같다.
      if (!column && number.unit === "명" && row && (nPos - row.end <= 2 || SUBGROUP_SIZE_GAP.test(compact.slice(row.end, nPos)))) {
        const size = cells.find(c => c.row === row.key && /사례수/.test(c.column) && Math.abs(c.value - number.value) <= tol);
        if (size) { column = { start: row.start, end: row.end, key: size.column, form: size.column }; columnVia = "size"; }
      }
      // 추이 서술(2026-12-02 리서치뷰 17388 "7월 긍정평가는 44.6%로 소폭 반등했다. 그러나 8월 36.2%로 다시 주저앉았다."):
      // 월별 줄과 비교하는 숫자는 같은 문단 앞 두 문장 안의 마지막 응답 이름(이 표의 열)을 이어받는다. 맞을 때만 초록(빨강 없음).
      if (!column && !tie && periodKey) {
        const back = sentences[Math.max(0, sentenceIndex - 2)];
        const from = back && back.paragraph === sentence.paragraph ? toCompact(map, back.start) : sStart;
        const said = [...columns, ...mentions.get(table).meanings.filter(m => !BARE_MEANING.has(m.form) || /^(?:은|는|이|가|도)\d/.test(compact.slice(m.end, m.end + 6)))]
          .filter(c => c.start >= from && c.end <= sStart).sort((a, b) => a.start - b.start).at(-1);
        if (said) { column = said; columnVia = "context"; }
      }
      if (!column && !tie) {
        if (inContext && number.unit === "%" && (row || !SUBGROUP_CUE.test(sentenceText))) {
          cellsWithoutResponse = cells.filter(c => row ? c.row === row.key : TOTAL_ROW_LABELS.includes(c.row));
        }
        continue;
      }
      // 한자 성 약칭("張 85.2%")은 그 사람 칸일 수도, 그 사람 지지층(행)일 수도 있다 — 맞을 때만 초록.
      if (column && /^[一-鿿]$/.test(column.form)) columnVia = "hanja";
      // 긴 응답 이름을 줄여 쓴 표현('유시민 등 강경파' ↔ '유시민 작가 등 강경파 방향에 동의')은 맞을 때만 초록.
      if (column?.phrase && columnVia === "before") columnVia = "phrase";
      let rowKey = null, rowSource = "default", crossLabel = null;
      if (row) {
        rowKey = row.key; rowSource = ordered?.paired ? "listed" : "explicit";
        // "▲20대 이하 장동혁 21.7% … ▲30대 오세훈 20.1%"처럼 나열 기호가 행 이름과 숫자 사이에 끼면, 그 사이의
        // 집단 이름을 못 읽었을 수 있다. 이 행은 값이 맞을 때만 쓰고 틀려도 빨강으로 단정하지 않는다(2026-11-22).
        const rowEndOriginal = map[row.end - 1] + 1;
        if (/[▲△■□◆◇●○•▶▷]|\s[-·]\s/.test(articleText.slice(rowEndOriginal, number.index))) rowSource = "listed";
        // "부동층"은 이념성향 '모름' 행일 수도, 다른 문항('잘 모르겠다' 응답자)의 집단일 수도 있다("'잘 모르겠다'는
        // 부동층(138명)", 2026-11-22 뉴스핌). 값이 맞을 때만 초록으로 쓰고 틀려도 빨강으로 단정하지 않는다.
        if (row.type === "alias" && row.form === "부동층") rowSource = "listed";
        if (row.affiliation) rowSource = "listed";
        // "경기·인천 역시 심판론 59.4%, 지원론 29.3%"(2026-12-02 17388): '역시·또한'으로 이어진 집단은 맞을 때만 초록(틀려도 빨강 아님).
        if (/^(?:역시|또한)/.test(compact.slice(row.end, row.end + 2))) rowSource = "listed";
        // "30대 남성", "남성 30대"처럼 종류가 다른 두 집단(연령·성별)이 붙어 있으면 교차 집단이다. 결과표에 그 행이
        // 따로 없으면(있으면 더 긴 행 이름으로 잡힌다) 한쪽 행 값과 같거나 달라도 판정하지 않는다(2026-11-22 QA:
        // "30대 남성 44.6%"가 '남성' 행과 같아 초록, "20대 여성"은 '여성' 행과 비교돼 빨강 위험).
        // 앞 집단은 조사 없이 붙는 경우가 많아("30대 남성") 조사 없는 이름·연령·성별 표현까지 본다(결과표에 없는 "20대"도).
        const partner = [rowsBefore.at(-2), ...mentions.get(table).looseRows]
          .find(r => r && r.end === row.start && r.key !== row.key && crossGroup(r.key, row.key));
        const head = compact.slice(Math.max(0, row.start - 10), row.start);
        const kind = groupKind(row.key);
        const loose = partner ? null : (kind !== "age" && head.match(AGE_BEFORE)) || (kind !== "gender" && head.match(GENDER_BEFORE));
        const partnerStart = partner ? partner.start : loose ? row.start - loose[0].length : null;
        if (partnerStart !== null) crossLabel = articleText.slice(map[partnerStart], map[row.end - 1] + 1);
      }
      else {
        // 앞 문장(같은 문단)의 행을 이어받는다. 바로 앞 문장에 없으면 같은 문단에서 3문장까지 거슬러
        // 올라가되(far), 이때는 값이 맞을 때만 초록으로 쓰고 틀려도 빨강으로 단정하지 않는다.
        for (let back = 1; back <= 3; back++) {
          const prev = sentences[sentenceIndex - back];
          if (!prev || prev.paragraph !== sentence.paragraph) break;
          const pStart = toCompact(map, prev.start), pEnd = toCompact(map, prev.end);
          // "무당층 18.3%"처럼 숫자가 바로 붙은 별칭은 그 숫자의 응답(열)이었으므로 다음 문장이 집단(행)으로 이어받지 않는다(2026-12-02).
          // "민주당 정청래 의원과 … 1%로 집계됐다. 그 외 인물을 꼽은 응답은 10%"(2026-12-09 뉴스앤조이 갤럽 17392): 사람 이름 앞
          // 소속 정당(affiliation)은 지지층 집단이 아니므로 다음 문장이 이어받지 않는다.
          const candidates = rows.filter(r => r.start >= pStart && r.end <= pEnd && !r.affiliation && !(r.type === "alias" && /^\D{0,2}\d/.test(compact.slice(r.end, r.end + 3))));
          const inherited = candidates.at(-1);
          // "18~29세에서는 국민의힘이 29% … 30대에서도 국민의힘이 28%로 … 높았다. 조국혁신당은 4%"(2026-12-14 경북매일 17400): 앞 문장에
          // 집단이 둘 이상 나오면 어느 집단을 이어받는지(또는 전체인지) 알 수 없다. 맞을 때만 초록(far), 틀려도 빨강으로 단정하지 않는다.
          const several = new Set(candidates.map(r => r.key)).size >= 2;
          if (inherited) { rowKey = inherited.key; rowSource = back === 1 && !several ? "inherited" : "far"; break; }
        }
        // 안전장치(2026-12-02 17388 "경기·인천 역시 … 29.3%"가 앞 문장 '서울'로 빨강): 이어받았는데 이 문장(숫자 앞)에
        // 다른 지역·연령 낱말이 있으면 그 집단일 수 있으므로 맞을 때만 초록으로 쓴다.
        if (rowSource === "inherited") {
          const here = compact.slice(sStart, nPos);
          const keyText = squeeze(rowKey);
          if (/\d{2}대/.test(here.replace(keyText, "")) || REGION_NAMES.some(r => r.length >= 2 && here.includes(r) && !keyText.includes(r))) rowSource = "far";
        }
      }
      // 행 이름(또는 이어받은 행)과 숫자 사이에 다른 행 이름이 조사 없이 끼어 있으면 행 연결을 확신할 수 없다.
      const { looseRows } = mentions.get(table);
      const fromPos = rowSource === "explicit" || rowSource === "listed" ? row.end : sStart;
      // 숫자에서 8글자 안쪽에 붙은 이름만 본다("장동혁 체제 국민의힘 총선 승리 가능성 낮다 60.6%"의 국민의힘은 집단이 아님).
      const otherLoose = looseRows.filter(r => r.start >= fromPos && r.end <= nPos && nPos - r.end <= 8 && r.key !== rowKey && !(row && r.start >= row.start && r.end <= row.end));
      // "30대의 부정평가는 73.5% … 18~20대 역시 부정평가가 71.3%"처럼 이 문장에 붙은 집단 이름은 앞 문장에서 이어받은 행보다
      // 우선한다. 숫자 값과 상관없이 정한다(2026-11-27 숫자 바꿔 보기 점검: 숫자를 바꾸면 근거가 '30대'로 넘어갔다). 맞을 때만 초록.
      const inheritedRow = rowSource === "inherited" || rowSource === "far";
      const hereLoose = inheritedRow && !tie && !ordered && !response && otherLoose.length
        && cells.some(c => c.column === column.key && c.row === otherLoose.at(-1).key) ? otherLoose.at(-1) : null;
      if (hereLoose) { rowKey = hereLoose.key; rowSource = "loose"; }
      else if (otherLoose.length && !ordered && !response && rowSource !== "listed") rowSource = rowSource === "explicit" ? "listed" : rowSource === "default" ? "default-doubt" : "far";
      // (2026-12-08 디지털타임스·뉴스1 거짓 빨강) 문장 앞에서 말한 집단과 숫자 사이에서 집단이 바뀌었을 수 있으면 그 집단으로 단정하지 않는다.
      // ① "민주당 지지층에선 김민석 18.3% … 순, 혁신당 조국 46.9%"·"민주당(8.0%)·혁신당(5.6%)": 사이에 다른 정당 이름이 나오면 그
      //    정당 줄 값과 정확히 같을 때만 그 줄로 초록(switched), 아니면 맞을 때만 초록(listed).
      // ② "호남 -11%p·TK -6.4%p…국힘 42.7%": 제목의 말줄임표(…)는 토막을 끊는다. 앞 토막의 집단은 맞을 때만 초록.
      let switched = null;
      if (rowSource === "explicit" && row && !ordered && !response) {
        const sw = mentions.get(table).partyRows.filter(p => p.start >= row.end && p.end <= nPos && p.key !== row.key).at(-1);
        if (sw) {
          rowSource = "listed";
          const alt = cells.filter(c => c.column === column?.key && c.row === sw.key);
          if (column && alt.some(c => Math.abs(c.value - number.value) <= tol)) switched = { key: sw.key, cells: alt };
        }
        else if (/…|\.{3}/.test(articleText.slice(map[row.end - 1] + 1, number.index))) rowSource = "listed";
      }
      if (periodKey) { rowKey = periodKey; rowSource = "period"; }
      if (switched && !periodKey) { rowKey = switched.key; rowSource = "loose"; }
      let matched = switched && !periodKey ? switched.cells : cells.filter(c => (tie ? ["높다", "낮다"].includes(c.column) : c.column === column.key)
        && (rowKey ? c.row === rowKey : TOTAL_ROW_LABELS.includes(c.row)));
      // 값이 안 맞으면 숫자에 가장 가까운 그 이름의 행을 시도한다(맞을 때만 초록).
      // 기사의 "무당층"은 표의 '★무당층'(없음+모름)일 수도, '지지정당없음'일 수도 있다. 맞는 쪽을 쓰고, 둘 다 달라도 빨강으로 단정하지 않는다.
      if (column?.form === "무당층" && column.key.startsWith("★")) {
        const plain = cells.filter(c => /^지지정당없/.test(c.column) && (rowKey ? c.row === rowKey : TOTAL_ROW_LABELS.includes(c.row)));
        if (plain.some(c => Math.abs(c.value - number.value) <= tol) && !matched.some(c => Math.abs(c.value - number.value) <= tol)) matched = plain;
      }
      // 결과표에 '무당층'이라는 칸이 따로 있으면(갤럽) 그 칸이 정의이므로 보통 규칙대로 비교한다(17369 실제 오류 26%↔28%).
      // "지지정당이 없거나 모름/무응답은 33%"(2026-12-15 오마이뉴스 17399): 숫자 바로 앞 칸 이름이 '모름'이어도, 그 앞에 '지지정당이 없'이
      // '거나·또는·과·및' 등으로 이어 붙어 있으면 두 칸(없음 32 + 모름 1)을 합친 무당층 값이다. 합이 같을 때만 초록, 다르면 빨강 금지.
      const joinedPartyless = !tie && column && /모름|무응답/.test(column.key) && !/없/.test(column.key) && column.start != null
        && new RegExp(`(?:${PARTYLESS_FORMS.join("|")})[가-힣]{0,3}?(?:거나|또는|이나|과|와|및|·|,|/)$`).test(compact.slice(Math.max(0, column.start - 24), column.start));
      if (joinedPartyless) {
        const rowCells = cells.filter(c => rowKey ? c.row === rowKey : TOTAL_ROW_LABELS.includes(c.row));
        const none = rowCells.filter(c => /없/.test(c.column) && !/모름|무응답/.test(c.column));
        const unknown = rowCells.filter(c => c.column === column.key);
        if (none.length === 1 && unknown.length === 1) {
          const [a, b] = [none[0], unknown[0]];
          const places = Math.max(...[a.raw, b.raw].map(r => (String(r).replace(/%$/, "").split(".")[1] || "").length));
          matched = [{ ...a, value: Number((a.value + b.value).toFixed(places)), raw: `${String(a.raw).replace(/%$/, "")}+${String(b.raw).replace(/%$/, "")}`,
            column_label: `${a.column_label || a.column}+${b.column_label || b.column}`, partylessSum: true }];
        }
      }
      const partyless = joinedPartyless || (!tie && PARTYLESS_FORMS.includes(column?.form) && !/무당/.test(column.key));
      if (partyless && !joinedPartyless) {
        const hit = partylessOptions(cells.filter(c => rowKey ? c.row === rowKey : TOTAL_ROW_LABELS.includes(c.row))).find(c => matches(c.value));
        if (hit) matched = [hit];
      }
      if (!periodKey && !hereLoose && !tie && !ordered && !response && otherLoose.length && !matched.some(c => Math.abs(c.value - number.value) <= tol)) {
        for (const r of [...otherLoose].reverse()) {
          const alt = cells.filter(c => c.column === column.key && c.row === r.key);
          if (alt.some(c => Math.abs(c.value - number.value) <= tol)) { matched = alt; rowKey = r.key; rowSource = "loose"; break; }
        }
      }
      if (!ordered && !response && (rowSource === "far" || rowSource === "listed") && !matched.some(c => Math.abs(c.value - number.value) <= tol)) {
        // 멀리서 이어받은 행이 안 맞고 전체 행이 맞으면 전체 행으로
        const total = cells.filter(c => c.column === column.key && TOTAL_ROW_LABELS.includes(c.row));
        if (total.some(c => Math.abs(c.value - number.value) <= tol)) { matched = total; rowKey = null; rowSource = "default"; }
      }
      if (crossLabel) rowSource = "cross"; // 다른 행 보정(loose·전체 행)보다 우선
      if (!matched.length) continue;
      // 숫자 바로 앞의 집단 이름이 나이·성별·지역이면("▲50대 긍정 37.4%") 그 집단의 숫자다. 그 집단 칸과 값이 달라
      // 결국 전체 행과 비교하게 된 경우에는 전체 행 값과 우연히 같아도 초록으로 보지 않는다(아래 groupBefore).
      const doubtGroup = !rowKey && !hereLoose ? otherLoose.at(-1) : null;
      const groupBefore = doubtGroup && (groupKind(doubtGroup.key) !== "other"
        || cells.some(c => c.row === doubtGroup.key && regionForms(c.row_label || c.row))) ? doubtGroup : null;
      candidates.push({
        table, rowSource, crossLabel, tie, columnVia, partyless, switched: Boolean(switched && rowSource === "loose"), periodTotal: matched.some(c => c.periodTotal), saidAs: column?.form, saidEnd: column?.end, rowKey, groupBefore, cells: matched, values: new Set(matched.map(c => c.value)),
        columnGap: column ? (column.start >= nPos ? column.start - nEnd : nPos - column.end) : 99,
        unsureFallback: Boolean(column?.fallback), titledNear: titles.some(t => t >= nearStart && t < nPos),
        inSentence: titles.some(t => t >= sStart && t < sEnd), lastBefore: Math.max(-1, ...titles.filter(t => t < nPos)),
      });
    }
    // "'잘하고 있다'고 평가한 이유로는 외교(25%), 경제·민생(13%)"·"지지 이유로는 외교(29%)"(2026-12-05 같은 줄 회색 점검):
    // 긍정·부정 이유 표 둘 다 같은 항목 이름이 있어 부정 쪽과 비교하던 것을, 숫자 앞에 가장 가까이 적힌 쪽의 이유 표로 정한다.
    {
      const head = articleText.slice(sentence.start, number.index);
      const lastAt = re => Math.max(-1, ...[...head.matchAll(re)].map(m => m.index));
      const good = lastAt(/(?:잘하고\s*있다|잘한다|긍정|지지)[^.,%]{0,25}?이유/g), bad = lastAt(/(?:잘못하고\s*있다|잘못한다|부정|비판)[^.,%]{0,25}?이유/g);
      const side = good > bad ? /긍정/ : bad > good ? /부정/ : null;
      const sideTable = c => /이유/.test(c.table.title || "") && side.test(c.table.title || "");
      if (side && candidates.some(sideTable)) for (let i = candidates.length - 1; i >= 0; i--) if (!sideTable(candidates[i])) candidates.splice(i, 1);
    }
    if (ambiguousList && !candidates.some(c => c.columnVia === "ordered")) return push({ comparisonReason: "ambiguous_group_list", detail: "‘각각’ 앞의 집단 수와 뒤의 수치 수가 달라 PDF 행을 확정하지 못했습니다." });
    // '의견 유보' → '모름/응답거절' 연결은 같은 문장이나 바로 앞 문장에 그 문항 제목이 나온 표에서만 쓴다(직전 문항).
    for (let i = candidates.length - 1; i >= 0; i--) if (candidates[i].unsureFallback && !candidates[i].titledNear) candidates.splice(i, 1);
    // 칸 이름이 그대로 나온 표가 하나라도 있으면 단어장으로 찾은 표는 쓰지 않는다.
    // 단 "무당층(긍정 26%·부정 52%)"(2026-12-05)처럼 뜻 단어가 숫자에 바로 붙어 있고 칸 이름은 떨어져 있으면 뜻 단어 쪽을 쓴다
    // (뜻 단어 연결이라 값이 같을 때만 초록, 빨강 없음).
    // '지지율·지지도'는 정당 지지율일 수도 있어 쓰지 않는다("민주당 지지율 30.6%").
    const glued = candidates.filter(c => c.columnVia === "meaning" && c.columnGap <= 1 && c.saidEnd <= nPos && !GENERIC_SUPPORT.test(c.saidAs || ""));
    if (glued.length && candidates.every(c => c.columnVia === "meaning" || c.columnGap >= 3)) {
      for (let i = candidates.length - 1; i >= 0; i--) if (candidates[i].columnVia !== "meaning") candidates.splice(i, 1);
    } else if (candidates.some(c => c.columnVia !== "meaning")) for (let i = candidates.length - 1; i >= 0; i--) if (candidates[i].columnVia === "meaning") candidates.splice(i, 1);
    // 월별 줄을 전체로 쓴 표(periodTotal)는, 진짜 '전체' 줄이 있는 다른 표와 칸 이름이 겹치면 그 표를 가리키는 말(제목·문맥)이
    // 있을 때만 쓴다(리서치뷰 8쪽 정당지지도와 12쪽 '절대 찍고 싶지 않은 정당'이 같은 정당 칸을 가짐).
    if (candidates.some(c => !c.periodTotal)) for (let i = candidates.length - 1; i >= 0; i--) {
      const c = candidates[i];
      if (c.periodTotal && !c.titledNear && !c.inSentence && c.table !== context?.table) candidates.splice(i, 1);
    }
    let chosen = candidates;
    // 바뀐 정당 집단 줄에서 값이 정확히 맞은 표가 하나뿐이면 그 표다(2026-12-08, 위 switched).
    if (chosen.filter(c => c.switched).length === 1 && chosen.length > 1) chosen = chosen.filter(c => c.switched);
    // 갤럽 분야별 평가 표(제목 속 분야 이름)는 문장·앞 문장에 그 분야 이름이 없으면 이 숫자의 표가 아니다(2026-12-04).
    const areaOf = c => String(c.table.title || "").match(/^분야별\s*평가\s*\[\s*\d+\s*\/\s*\d+\s*\]\s*(.+)$/)?.[1];
    const areaText = squeeze(articleText.slice(previousSentence ? previousSentence.start : sentence.start, sentence.end));
    const unnamedArea = c => { const a = areaOf(c); if (!a) return false; const name = squeeze(a).replace(/정책$/, ""); return !areaText.includes(name) && !joinForms(name).some(form => areaText.includes(form)) && !(/인사$/.test(name) && areaText.includes("인사")); };
    // "직전 조사와 같은 34.0%": 월별 줄이 있는 표(지난 줄과 비교)가 있으면 그것을 쓴다(2026-12-03 리서치뷰 17388 초록 유지).
    if (pastPeriod?.sameAsNow && chosen.some(c => c.rowSource === "period")) chosen = chosen.filter(c => c.rowSource === "period");
    const orderedCandidates = chosen.filter(c => c.columnVia === "ordered");
    if (orderedCandidates.length) chosen = orderedCandidates;
    const contextMatch = chosen.find(c => c.table === context?.table && c.columnVia === "context");
    if (contextMatch) chosen = [contextMatch];
    if (!orderedCandidates.length && context?.explicit && number.unit === "%" && !otherDateSentences.has(sentenceIndex)) {
      chosen = chosen.filter(c => c.table === context.table);
    }
    if (!chosen.length) {
      if (pastPeriod) return push({ comparisonReason: "other_period", changeKind: "prior",
        detail: `숫자 앞에 이번 조사와 다른 시점('${pastPeriod.label}')이 적혀 있어 그때의 결과로 보입니다. 결과표에 그 시점의 값이 없어 비교하지 않았습니다.` });
      if (approximate) return push({ comparisonReason: "approximate_expression", detail: "기사의 어림값·기준값 표현입니다. PDF의 단일 값과 비교하지 않습니다." });
      if (!tables.length) return push({ comparisonReason: "table_data_unavailable", detail: "비교 가능한 결과통계표 셀을 추출하지 못했습니다." });
      if (context?.explicit) return push({ comparisonReason: "unresolved_response", ...evidenceCandidates(cellsWithoutResponse),
        detail: `${context.table.title} 문항에서 어느 응답의 수치인지 확정하지 못했습니다. 직접 대조하세요.` });
      return push(evidenceCandidates(cellsWithoutResponse));
    }
    // "무당층 26%"는 정당 지지 문항의 응답이다. 다른 문항(장래 지도자 선호도)의 '없음' 칸도 같은 표기로 잡히므로,
    // 제목에 '정당'이 있는 표가 후보에 있으면 그 표를 쓴다(2026-12-04 갤럽 17392).
    // 다른 좁히기(숫자 앞 낱말 위치 등)보다 먼저 한다(2026-12-05: 잘못 읽힌 15쪽 추이표를 버리자 위치 비교로 장래 지도자 표가 남음).
    // 단 "무당층에서 긍정 평가는 26%"처럼 무당층이 집단(행)으로 쓰여 사이에 다른 응답 말이 있거나, "무당층(26%:52%)"처럼 긍정:부정
    // 짝으로 적힌 숫자는 정당 지지도가 아니므로 이 우선 규칙을 쓰지 않는다.
    const partylessAsGroup = c => c.saidEnd != null && /긍정|부정|평가|찬성|반대|잘하|잘못|선호|응답|지지율|비율/.test(compact.slice(c.saidEnd, nPos));
    const colonPair = /^\s*:/.test(articleText.slice(number.index + number.raw.length, number.index + number.raw.length + 3))
      || /:\s*$/.test(articleText.slice(Math.max(0, number.index - 3), number.index));
    if (chosen.length > 1 && !colonPair && chosen.some(c => PARTYLESS_FORMS.includes(c.saidAs) && /정당/.test(c.table.title || "") && !partylessAsGroup(c))) {
      chosen = chosen.filter(c => !PARTYLESS_FORMS.includes(c.saidAs) || /정당/.test(c.table.title || ""));
    }
    // 사람마다 표가 따로 있는 문항(갤럽 "강금실, 국정원장으로"·"한준호, 행정안전부 장관으로")에서 한 문장에 두 사람이 나오면
    // 숫자 앞에 마지막으로 나온 사람의 표를 쓴다(2026-12-13 갤럽 17400 — 강금실 25%를 제목 낱말 장관으로가 겹친 한준호 표와 비교해 거짓 빨강).
    if (chosen.length > 1) {
      const personOf = c => String(c.table.title || "").match(/^([가-힣]{2,4})\s*[,(]/)?.[1];
      const persons = [...new Set(chosen.map(personOf).filter(Boolean))];
      if (persons.length >= 2) {
        const before = compact.slice(sStart, nPos);
        // "한 후보자는 적합 37%"(2026-12-13 TV조선)처럼 성 + 직함으로만 부르기도 한다(성이 겹치지 않을 때만).
        const surnameAt = p => persons.filter(q => q[0] === p[0]).length > 1 ? -1
          : Math.max(-1, ...[...before.matchAll(new RegExp(`${p[0]}(?:후보자|후보|장관|원장|의원|전장관|전실장)`, "g"))].map(m => m.index));
        const last = persons.map(p => ({ p, at: Math.max(before.lastIndexOf(p), surnameAt(p)) })).filter(x => x.at >= 0).sort((x, y) => y.at - x.at)[0];
        if (last) chosen = chosen.filter(c => personOf(c) === last.p);
      }
    }
    // 열 이름이 숫자에 바로 붙은 표가 있고 다른 표는 열 이름이 멀리 떨어져 있으면 붙은 쪽을 고른다(2026-11-22 올리서치).
    if (chosen.length > 1 && !chosen.some(c => c.inSentence)) {
      const close = chosen.filter(c => c.columnGap <= 2);
      if (close.length && close.length < chosen.length && chosen.every(c => c.columnGap <= 2 || c.columnGap >= 6)) chosen = close;
    }
    if (chosen.length > 1) {
      const inSentence = chosen.filter(c => c.inSentence);
      if (inSentence.length) chosen = inSentence;
    }
    if (chosen.length > 1) {
      const best = Math.max(...chosen.map(c => c.lastBefore));
      if (best >= 0) chosen = chosen.filter(c => c.lastBefore === best);
    }
    // 갤럽 결과표는 14쪽 '장래 정치 지도자 선호도'와 15쪽 같은 문항의 추이 표에 이번 조사 값이 두 번 실린다(2026-12-04).
    // 후보 표들의 칸 값이 모두 하나로 같고 기사 값과도 정확히 같으면 어느 표든 같은 사실이라 초록으로 둔다.
    // 값이 기사와 다르면 다른 문항일 가능성을 배제할 수 없으므로 지금처럼 회색.
    // 문장이 집단(행)을 직접 말했는데("중도층에서는 … 김민석 4%") 어떤 표에는 그 행이 있고 다른 표(추이 표)에는 없어 전체 행으로
    // 대신 잡혔다면, 그 행이 있는 표의 수치다.
    // 두 규칙 모두 후보 표들이 같은 문항(괄호 속 설명만 다른 제목)일 때만 쓴다. 다른 문항이면 값이 같아도 회색(안전 규칙).
    const questionOf = c => squeeze(String(c.table.title || "").replace(/\(.*?\)/g, ""));
    const sameQuestion = chosen.length > 1 && questionOf(chosen[0]).length >= 4 && chosen.every(c => questionOf(c) === questionOf(chosen[0]));
    // 추이 표: 같은 이름 칸에 시기별 값이 여러 개(values 2개 이상). 제목까지 똑같은 두 표에 같은 값이 하나씩이면 여전히 회색이다.
    const trendLike = c => c.values.size > 1;
    if (sameQuestion && chosen.some(c => c.rowSource === "explicit" && c.rowKey)
      && chosen.filter(c => !c.rowKey && c.rowSource === "default").length && chosen.filter(c => !c.rowKey && c.rowSource === "default").every(trendLike)) {
      chosen = chosen.filter(c => c.rowKey || c.rowSource !== "default");
    }
    // 한 표의 값이 하나로 정해지고 기사 값과 정확히 같으며, 나머지 표들도 그 값을 품고 있으면(추이 표처럼 같은 이름 칸이 여러 줄)
    // 같은 사실이다. 기사 값과 다르면 다른 문항일 수 있어 회색 그대로.
    if (sameQuestion && chosen.length > 1) {
      const exact = chosen.filter(c => c.values.size === 1 && matchesDisplayedValue(number.value, [...c.values][0], null));
      if (exact.length && chosen.every(c => exact.includes(c) ? c === exact[0] || exact.length === 1 : trendLike(c))
        && chosen.every(c => [...c.values].some(v => matchesDisplayedValue(number.value, v, null)))) {
        chosen = [[...exact].sort((a, b) => (a.cells[0]?.page ?? 0) - (b.cells[0]?.page ?? 0))[0]];
      }
    }
    // 한 표가 다음 쪽으로 이어지며 머리글과 '전체' 줄을 다시 찍은 경우(2026-12-13 KSOI 17397 21·22쪽 표 4, 제목 미확인):
    // 이어진 쪽에 있고, 열 이름이 같고, '전체' 줄 값이 열 3개 이상에서 모두 똑같으면 같은 표다. 기사 값과 정확히 같을 때만 앞쪽 표를 쓴다.
    if (chosen.length > 1 && chosen.every(c => c.values.size === 1 && matchesDisplayedValue(number.value, [...c.values][0], null))
      && sameTableRepeated(chosen.map(c => c.table))) {
      chosen = [[...chosen].sort((a, b) => (a.cells[0]?.page ?? 0) - (b.cells[0]?.page ?? 0))[0]];
    }
    // 갤럽 '분야별 평가 [k/7] 복지 정책' 표들도 '잘하고 있다' 칸을 가진다. 문장(또는 앞 문장)에 그 분야 이름이 없으면
    // 대통령 직무 평가의 '잘하고 있다'다(2026-12-04 연합인포맥스 "'잘하고 있다'는 응답은 … 40%").
    if (chosen.length > 1) {
      if (chosen.some(c => !areaOf(c)) && chosen.some(unnamedArea)) chosen = chosen.filter(c => !unnamedArea(c));
    }
    // "▲부산울산경남 한동훈 14.8% 장동혁 14.2% 오세훈 12.8%"(2026-12-15 디지털타임스 17401): 장동혁은 '차기지도자_야당그룹'과
    // '국민의힘_차기 당권 주자' 두 표에 다 있지만, 같은 문장(없으면 같은 문단의 바로 앞 문장)에서 앞 숫자가 그중 한 표로 정확히
    // 확정됐으면 나열이 이어진 것이다. 그 표 칸 값이 기사 값과 정확히 같을 때만 그 표로 정한다(다르면 회색 그대로, 빨강 없음).
    if (chosen.length > 1) {
      const prior = resolved.filter(r => r.exact && r.index < number.index
        && (r.sentence === sentenceIndex || (r.sentence === sentenceIndex - 1 && r.paragraph === sentence.paragraph)));
      const lastSentence = prior.length ? prior.at(-1).sentence : null;
      const listTables = new Set(prior.filter(r => r.sentence === lastSentence).map(r => r.cell.tableId));
      const same = listTables.size === 1 ? chosen.filter(c => listTables.has(c.table.id)) : [];
      if (same.length === 1 && same[0].values.size === 1 && matchesDisplayedValue(number.value, [...same[0].values][0], null)) chosen = same;
    }
    if (chosen.length > 1) return push({ comparisonReason: "ambiguous_question", ...evidenceCandidates(chosen.flatMap(c => c.cells)),
      detail: `같은 항목이 여러 표(${chosen.map(c => c.table.label).join(", ")})에 있어 어느 표의 수치인지 확정하지 못했습니다.` });
    const pick = chosen[0];
    if (pick.rowSource === "cross") {
      return push({ comparisonReason: "cross_group_unavailable", detail: `기사의 '${pick.crossLabel}' 집단은 결과표(${pick.table.title || "표"})에 따로 없는 교차 집단입니다. 한쪽 집단 행의 값과 비교할 수 없어 직접 확인이 필요합니다.` });
    }
    if (pick.values.size > 1) {
      if (pick.tie) return push({ detail: `${pick.table.title}의 같은 집단에서 '높다'와 '낮다' 값이 달라 동률을 확인하지 못했습니다.` });
      return push({ comparisonReason: "ambiguous_cell", detail: `${pick.table.title || "표"}에 같은 행·열 이름의 칸이 여럿(${[...pick.values].join(", ")}) 있어 직접 대조가 필요합니다.` });
    }
    const cell = pick.cells.find(c => c.rect) || pick.cells[0];
    const diff = Math.abs(number.value - cell.value);
    const pdf = cellEvidence(cell);
    const rowNote = pick.rowSource === "inherited" ? ` 행은 앞 문장의 '${cell.row_label || cell.row}'에서 이어받았습니다.`
      : pick.rowSource === "far" ? ` 행은 같은 문단 앞쪽의 '${cell.row_label || cell.row}'에서 이어받았습니다.`
      : pick.rowSource === "listed" && pick.columnVia === "ordered" ? ` 행은 숫자 바로 앞의 '${cell.row_label || cell.row}', 칸은 앞에 나란히 적은 응답 이름의 순서로 보았습니다.`
      : pick.rowSource === "listed" ? ` 행은 앞쪽의 '${cell.row_label || cell.row}'로 보았지만 확실하지 않습니다.`
      : pick.rowSource === "loose" ? ` 행은 숫자 앞의 '${cell.row_label || cell.row}'로 보았습니다.`
      : pick.rowSource === "default" ? " 하위집단 언급이 없어 전체(합계) 행과 비교했습니다."
      : pick.rowSource === "period" ? ` 기사에 적힌 시점('${pastPeriod?.label}')에 맞는 '${cell.row_label || cell.row}' 줄과 비교했습니다.` : "";
    const head = `기사 ${number.raw} ↔ 통계표 ${cell.raw} (${cellLabel(pick.table, cell)})`
      + (pick.tie ? " — 같은 행에서 ‘높다’와 ‘낮다’ 두 값 확인" : "");
    // ai_page: AI가 쪽 그림을 읽고 프로그램이 글자 위치를 확인한 칸(lib/aipages.mjs). 값이 정확히 같을 때만 초록, 빨강 금지.
    const aiPage = cell.source === "ai_page";
    const comparable = (cell.source === "detected_table" || !cell.source || aiPage) && cell.rect;
    if (!comparable) return push({ pdf, comparisonReason: "cell_location_unverified", detail: `${head}. 표 구조를 확인하지 못한 값이라 직접 대조가 필요합니다.` });

    if (approximate) {
      return push({ pdf, comparisonReason: "approximate_expression", detail: `${head}. 기사에 어림값이나 범위가 쓰여 단일 값과 직접 대조하지 않았습니다.` });
    }
    // "직전 조사에서 긍정이 53.0%, 부정이 43.7%였던 호남은"(2026-12-05): 지난 시점 줄은 전체 값뿐인데 숫자 뒤에 집단 이름이
    // 오면 그 집단의 지난 값이라 이번 PDF에 없다. 값이 다르면 전체 줄과 비교하지 않고 '지난 시점 값'(연보라)으로 둔다.
    if (pick.rowSource === "period" && diff > tol) {
      const afterAt = toCompact(map, anchor.end), clauseEnd = toCompact(map, sentence.end);
      const groupAfter = mentions.get(pick.table).rows.find(r => r.start > afterAt && r.start < clauseEnd && r.start - afterAt <= 12 && !TOTAL_ROW_LABELS.includes(r.key));
      if (groupAfter) return push({ changeKind: "prior", detail: `기사에 적힌 시점('${pastPeriod?.label}')의 '${groupAfter.form}' 값으로 보입니다. 결과표의 그 시점 줄에는 집단별 값이 없어 이번 PDF로 확인할 수 없습니다.` });
    }
    const otherPeriod = pick.rowSource === "period" ? null : otherPeriodBefore(articleText.slice(sentence.start, number.index), ownDates);
    if (otherPeriod) {
      return push({ comparisonReason: "other_period", periodCellValue: cell.value, detail: `숫자 앞에 이번 조사와 다른 시점('${otherPeriod}')이 적혀 있어 그때의 결과로 보입니다. 이번 결과표 칸(${cellLabel(pick.table, cell)} ${cell.raw})과 비교하지 않았습니다. 직접 확인하세요.` });
    }
    // 시점 뒤에 나열된 숫자(2026-12-08)는 이번 칸 값과 다를 때만 그때의 값으로 본다(초록은 그대로 둔다).
    const listedPeriod = pick.rowSource === "period" || matches(cell.value) ? null : otherPeriodBefore(articleText.slice(sentence.start, number.index), ownDates, { list: true });
    if (listedPeriod) {
      return push({ comparisonReason: "other_period", periodCellValue: cell.value, detail: `앞에 적힌 다른 시점('${listedPeriod}')의 값을 나열한 숫자로 보입니다. 이번 결과표 칸(${cellLabel(pick.table, cell)} ${cell.raw})과 비교하지 않았습니다. 직접 확인하세요.` });
    }
    // 2026-11-27 매경(17380): "부정 평가자는 그 이유로 … '부동산 정책'(14%)"의 14%를 앞 문단 흐름 때문에 직무 평가
    // '잘못하고 있다 50%'와 비교해 거짓 빨강이 났다. 문장에서 숫자 앞에 '이유'가 나오면 이유 목록의 숫자이므로,
    // 이유 표가 아닌 직무 평가 칸(잘하고/잘못하고 있다·긍정/부정)과는 맞다·틀리다를 말하지 않는다.
    if (/이유/.test(articleText.slice(sentence.start, number.index)) && !/이유/.test(pick.table.title || cell.table_title || "")
      && /^(?:잘하고있다|잘못하고있다|잘한다|잘못한다|긍정(?:평가)?|부정(?:평가)?)$/.test(squeeze(cell.column_label || cell.column || ""))) {
      return push({ comparisonReason: "reason_list", detail: "평가 이유를 나열한 문장이라 직무 평가 칸과 비교하지 않았습니다. 직접 대조하세요." });
    }
    const viaMeaning = pick.columnVia === "meaning";
    // 2026-11-27 최종 검토: 이유 목록 표(갤럽 긍정·부정 평가 이유)는 좌우 두 표에 같은 항목 이름('경제/민생')이 있어
    // 문장만으로 어느 목록인지 확정하기 어렵다. AI 칸처럼 값이 정확히 같고 표가 확실할 때만 초록, 그 밖은 회색(빨강 금지).
    const reasonTable = /이유/.test(pick.table.title || cell.table_title || "");
    // 월별 줄 없이 "직전 조사와 같은 X%"를 이번 값으로 비교한 경우는 맞을 때만 초록(빨강 금지).
    // "(이하 '가중적용 사례수' 기준 352명, 자유응답)"(2026-12-13 갤럽 17400)처럼 '기준' 바로 뒤 사람 수는 앞에 말한 집단(긍정 평가자)의
    // 사례수다. 집단 이름이 표의 줄 이름과 달라 전체 줄과 비교하게 되므로 빨강으로 단정하지 않는다.
    const baseCount = number.unit === "명" && pick.rowSource === "default" && /기준\s*$/.test(articleText.slice(Math.max(sentence.start, number.index - 8), number.index));
    const guarded = aiPage || reasonTable || baseCount || Boolean(pastPeriod?.sameAsNow && pick.rowSource !== "period");
    // AI 칸은 표를 글(표 제목이 문장에 나옴)로 확정했거나 후보 표가 하나뿐일 때만 초록으로 본다. 두 표에 같은 이름의
    // 칸이 있으면(긍정 이유·부정 이유의 '경제/민생') 값이 우연히 같은 다른 표 칸에 붙을 수 있기 때문이다.
    const aiTableSure = !guarded || new Set(candidates.map(c => c.table)).size === 1
      || (pick.inSentence && !candidates.some(c => c.inSentence && c.table !== pick.table));
    // 2026-12-01 숫자 바꿔 보기 점검(여론조사꽃 179차): "▲50대 긍정 43.4%"를 37.4%로 바꾸자 50대 칸(43.4)과 달라 전체 행으로 넘어가
    // 전체 행의 37.4와 우연히 같아 초록이 됐다. 바로 앞 집단(나이·성별·지역)의 값과 다르면 회색으로 둔다(빨강도 아님).
    if (pick.groupBefore && TOTAL_ROW_LABELS.includes(cell.row)) {
      const label = pick.table.cells.find(c => c.row === pick.groupBefore.key)?.row_label || pick.groupBefore.key;
      return push({ pdf, expected: cell.raw, difference: diff, comparisonReason: "cell_connection_uncertain",
        detail: `${head}. 숫자 바로 앞에 '${label}' 집단이 있는데 그 집단의 칸 값과 달라, 전체 행과 비교한 결과로는 판단하지 않았습니다. 직접 대조하세요.` });
    }
    if ((viaMeaning || guarded || pick.partyless ? diff < 1e-9 : matches(cell.value)) && aiTableSure) {
      if (!pick.tie && surveyScope === "own") resolved.push({ index: number.index, end: anchor.end, sentence: sentenceIndex, paragraph: sentence.paragraph, cell, exact: diff < 1e-9 });
      const meaningNote = viaMeaning ? ` 기사의 '${pick.saidAs}' 표현을 같은 뜻의 '${cell.column_label || cell.column}' 칸으로 보았습니다.` : "";
      return push({ pdf, status: "충족·일치", expected: cell.raw, difference: diff, detail: `${head} — 일치.${meaningNote}${rowNote}` });
    }

    // "지난 총선에서 국민의힘은 45.1%를 얻었다"처럼 숫자 가까이에 다른 조사·선거를 가리키는 말이
    // 있으면 이번 결과표 값이 아닐 수 있다. 문장 전체가 아니라 숫자 주변만 본다(긴 문장의 다른 절에
    // 있는 "지난 지방선거"가 엉뚱한 숫자까지 막지 않도록).
    const nearText = articleText.slice(Math.max(sentence.start, number.index - 60), Math.min(sentence.end, number.index + number.raw.length + 20));
    const otherPoll = OTHER_POLL_CUE.test(nearText) || otherDateSentences.has(sentenceIndex);
    const sameColumnElsewhere = pick.table.cells.filter(c => c.column === cell.column && c !== cell && c.unit === number.unit && matches(c.value));
    // 기사 값이 같은 표의 다른 칸에 그대로 있으면 행·열 연결이 틀렸을 가능성이 크다
    // (예: '민주당 지지층은 … 매우 잘함 58.6%'를 행을 못 읽어 전체 행과 비교, 2026-11-21 천지일보 3449949).
    // 행이 확실하지 않을 때(전체 행 기본값·앞 문장 이어받기)만 본다. 같은 행의 다른 칸과 같은 경우는
    // '항목 뒤바뀜' 오류일 수 있으므로 여기서 제외한다(빨강 유지).
    const sameTableElsewhere = pick.rowSource === "explicit" ? [] : pick.table.cells.filter(c => c.row !== cell.row && c.column !== cell.column
      && c.unit === number.unit && matches(c.value));
    const duplicateRow = pick.table.cells.some(c => c.column === cell.column && c.row.startsWith(`${cell.row}#`));
    // 2026-11-22 새 기사 46건 점검에서 나온 거짓 빨강 방지:
    // - 다른 표의 같은 이름 칸이 기사 값과 같으면 표를 잘못 골랐을 수 있다("보수 대권 지지는 연령별 ▲40대 …").
    // 문장 안에 표 제목이 나와 그 표를 고른 경우는 제외한다("장동혁 체제 … 낮다 60.6%"는 김민석 체제 표 값과 같아도 빨강).
    const altTable = candidates.find(c => c !== pick && c.table !== pick.table && (!pick.inSentence || c.inSentence) && (!areaOf(c) || areaOf(pick) || !unnamedArea(c))
      && [...c.values].some(matches));
    // - 다른 표의 같은 집단·같은 응답(이름만 '후보'가 더 붙는 등) 칸이 기사 값과 정확히 같다(2026-12-30 17426: '조국혁신당 9.1%'는
    //   총선 가상 투표 표 '조국혁신당후보 9.1' 값인데 정당지지도 표 7.2와 비교해 빨강). 문장에 표 제목이 나와 고른 표는 제외.
    const nameTwin = !pick.inSentence ? nameTwinIn(tables, { ...cell, tableId: cell.tableId || pick.table.id, title: pick.table.title }, number.value, number.unit) : null;
    // - 숫자 바로 뒤 따옴표 속 응답 이름이 비교한 칸과 다르다("조국 73.8% '반대'").
    const otherLabel = labeledAfter.find(key => key !== cell.column);
    // - 기사에 이름이 나온 다른 행의 값과 같다("호남 … 국민의힘은 TK 급락(61.0→53.0%)").
    const sentenceCompact = compact.slice(sStart, sEnd);
    // 2026-12-03 MBN: "▲대전·세종·충청 민주31.3%·국힘46.4% … ▲부산·울산·경남 민주 31.3%·국힘 46.4%"는 앞 지역 숫자를 그대로
    // 베껴 쓴 기사 오류다(PDF 부울경 31.8·47.2). 숫자가 ▲ 같은 나열 항목 안에 있고 그 항목 안에 줄 이름이 직접 적혀 있으면,
    // 다른 집단 이름은 그 항목 안에 있을 때만 의심한다(다른 항목의 집단과 값이 같은 것은 '베껴 쓴 오류' 유형).
    const bulletCut = sentenceCompact.slice(0, Math.max(0, nPos - sStart)).search(/[▲▶■●◆][^▲▶■●◆]*$/);
    const itemEnd = (() => { const rest = sentenceCompact.slice(Math.max(0, nPos - sStart)); const k = rest.search(/[▲▶■●◆]/); return k < 0 ? sentenceCompact.length : nPos - sStart + k; })();
    const item = bulletCut >= 0 ? sentenceCompact.slice(bulletCut, itemEnd) : null;
    const rowInItem = item && pick.rowSource === "explicit" && pick.table.rowForms.some(f => f.key === cell.row && item.includes(f.form));
    const mentionArea = rowInItem ? item : sentenceCompact;
    const mentionedRowMatch = pick.rowSource === "explicit" && sameColumnElsewhere.find(c => pick.table.rowForms.some(f => f.key === c.row && mentionArea.includes(f.form)));
    const weakColumn = ["list", "tight", "after", "aux", "size", "hanja", "phrase", "meaning"].includes(pick.columnVia);
    // - 문장에 다른 표의 제목(문항)이 나왔는데 고른 표의 제목은 없다("누구의 검찰개혁 방향에 동의?…유시민 26.6%"를
    //   대척점 인물 표의 '유시민'과 비교, 2026-11-22 뉴스토마토 17322).
    const otherTitle = !pick.inSentence && tables.find(t => t !== pick.table && t.title !== pick.table.title && mentions.get(t).titles.some(at => at >= sStart && at < nPos));
    // - 기사 값이 다른 표에서 문장에 이름이 나온 집단·응답 칸에 그대로 있다("진보층 지지율은 60.3%"는 국정운영 표의
    //   진보 행 긍정평가 값인데 정치성향 표의 '진보' 열과 비교, 2026-11-22 뉴스토마토 17322).
    // 집단(행)을 문장에서 직접 읽은 경우는 제외한다(17361 올리서치 "진보층서도 부정(53.7%)이 긍정(44.2%)"은 실제 뒤바뀜 오류인데,
    // 53.7이 우연히 다른 문항 표의 진보 행에도 있다).
    const crossTable = pick.rowSource !== "explicit" && !pick.inSentence && tables.find(t => t !== pick.table && t.title !== pick.table.title && (() => {
      const m = mentions.get(t);
      const named = new Set([...m.rows, ...m.looseRows, ...m.columns].filter(x => x.start >= sStart && x.end <= sEnd).map(x => x.key));
      return named.size && t.cells.some(c => c.unit === number.unit && matches(c.value) && (named.has(c.row) || named.has(c.column)));
    })());
    // "범여권 차기 대통령감으로는 조국 … 8.4%"(2026-12-14 YTN 17400 — 함께 소개한 ARS 조사): 결과표가 정수로만 적힌 조사(갤럽)에서 소수점
    // 아래가 있는 기사 숫자는 이번 결과표 값일 수 없다(반올림 안의 차이는 withinPdfRounding이 따로 본다). 다른 조사 값일 수 있어 단정하지 않는다.
    const fractionalVsInteger = integerStats && number.unit === "%" && !Number.isInteger(number.value);
    const confident = !fractionalVsInteger && !guarded && !pick.partyless && !otherPoll && !duplicateRow && !sameTableElsewhere.length && !altTable && !nameTwin && !otherLabel && !mentionedRowMatch && !weakColumn && !otherTitle && !crossTable && (pick.rowSource === "explicit"
      || (pick.rowSource === "default" && !SUBGROUP_CUE.test(sentenceText) && !sameColumnElsewhere.length)
      || (pick.rowSource === "inherited" && !sameColumnElsewhere.length));
    // PDF가 기사보다 덜 자세히 적혀 있으면(기사 41.5% ↔ PDF 42%) PDF 반올림 안의 차이는 단정하지 않는다.
    const withinPdfRounding = matchesDisplayedValue(number.value, cell.value, decimals === null ? null : displayedDecimals(cell.raw));
    const sameRow = pick.table.cells.filter(c => c.row === cell.row && c.column !== cell.column && c.unit === number.unit && matches(c.value));
    const mismatch = { pdf, status: "수치 불일치", expected: cell.raw, difference: diff,
      detail: `${head} — 차이 ${Number(diff.toFixed(3))}${number.unit}.${rowNote}` +
        (sameRow.length ? ` 참고: 기사 값은 같은 행의 '${sameRow[0].column_label || sameRow[0].column}' 칸 값(${sameRow[0].raw})과 같습니다(항목이 뒤바뀌었을 수 있음).` : "") };
    // 같은 행의 다른 응답 칸 값이 기사 숫자와 같고 그 응답 이름이 숫자 앞 같은 문장에 나오면 칸을 잘못 골랐을 수 있다
    // (2026-12-16 담당자 17408 더퍼블릭: "'매우 잘못하고 있다'는 강한 부정평가는 18~29세에서 70.4%" — 프로그램은 가까운 '부정평가'(78.0)를
    // 골라 빨강, 바로 뒤 "30대에서 72.2%"는 AI가 '매우 잘못하고 있다'를 골라 초록). 빨강으로 단정하지 않고 회색으로 두어 AI 칸 고르기에 맡긴다.
    // 응답 이름이 숫자 뒤에만 있으면("부정(53.7%)이 긍정(44.2%)" 17361) 실제 뒤바뀜 오류일 수 있어 그대로 빨강.
    // 그 응답 이름 뒤에 자기 숫자가 따로 있으면("부정(53.7%)이 긍정(44.2%)") 이름과 숫자가 짝지어진 것이라 제외한다.
    const swapNamed = sameRow.length && mentions.get(pick.table).columns.some(x => x.key === sameRow[0].column && x.start >= sStart && x.end <= nPos
      && !/\d(?:\.\d+)?(?:%|％|퍼센트)/.test(sentenceCompact.slice(x.end - sStart, nPos - sStart)));
    // 줄과 열이 같은 집단인 칸(정당 지지도 표 '지지 정당 없다' 줄 × '지지정당없다' 열 = 100.0)은 기사 숫자의 칸일 수 없다
    // (2026-12-16 위키트리 17408 "무당층에서는 '즉각 재개' 47.2%" — 재판 진행 표의 무당층 줄 값). 빨강으로 단정하지 않는다.
    const selfCell = Math.abs(Number(cell.value) - 100) < 1e-9 && (() => { const r = squeeze(cell.row_label || cell.row || ""), c = squeeze(cell.column_label || cell.column || "");
      return r.length >= 2 && c.length >= 2 && (r.includes(c) || c.includes(r)); })();
    if (confident && !withinPdfRounding && selfCell) return push({ pdf, expected: cell.raw, difference: diff, comparisonReason: "cell_connection_uncertain",
      detail: `${head} — 차이 ${Number(diff.toFixed(3))}${number.unit}. 비교한 칸은 같은 집단끼리 만나는 칸(항상 100%)이라 기사 숫자의 칸이 아닐 수 있습니다. 직접 확인하세요.${rowNote}` });
    // "민주당 지지층의 67%는 파면해야 한다고 답했고, 국민의힘 지지층의 92%는 기각해야 한다고"(2026-12-24 JIBS NBS 17424): 응답 이름이
    // 숫자 바로 뒤에 조사로 붙어 있고(뒤에 다른 숫자 없이), 그 낱말이 같은 줄에서 기사 값과 같은 다른 칸 이름에는 있지만 고른 칸 이름에는
    // 없으면 앞 구절의 응답('파면')을 잘못 이어받은 것이다. 빨강으로 단정하지 않고 회색(AI 칸 고르기)으로 둔다.
    const gluedAfter = sameRow.length && (() => {
      const rest = compact.slice(nEnd, sEnd), word = /^(?:가|는|은|이)['"‘’“”]?([가-힣]{2})/.exec(rest)?.[1];
      if (!word || /\d(?:\.\d+)?(?:%|％|퍼센트)/.test(rest.slice(0, 20))) return false;
      const label = c => squeeze(c.column_label || c.column || "");
      return label(sameRow[0]).includes(word) && !label(cell).includes(word);
    })();
    if (confident && !withinPdfRounding && !swapNamed && gluedAfter) return push({ pdf, expected: cell.raw, difference: diff, comparisonReason: "cell_connection_uncertain",
      detail: `${head} — 차이 ${Number(diff.toFixed(3))}${number.unit}. 숫자 바로 뒤의 응답 이름이 같은 행의 '${sameRow[0].column_label || sameRow[0].column}' 칸을 가리키고 그 칸 값(${sameRow[0].raw})이 기사 숫자와 같습니다. 칸을 잘못 이어받았을 수 있어 직접 확인하세요.${rowNote}` });
    if (confident && !withinPdfRounding && swapNamed) return push({ pdf, expected: cell.raw, difference: diff, comparisonReason: "cell_connection_uncertain",
      detail: `${head} — 차이 ${Number(diff.toFixed(3))}${number.unit}. 문장에 같은 행의 다른 응답 이름('${sameRow[0].column_label || sameRow[0].column}')이 숫자 앞에 함께 나오고 그 칸 값(${sameRow[0].raw})이 기사 숫자와 같아, 비교한 칸이 맞는지 확실하지 않습니다.${rowNote}` });
    if (confident && !withinPdfRounding) return push(mismatch);
    // AI가 그림에서 표 구조를 읽은 칸(값 자체는 PDF 글자)은 원래 빨강 금지. 다만 줄 이름이 숫자 바로 앞에 직접 적혀 있고 다른 의심이
    // 하나도 없으며, 같은 문단에서 같은 표·같은 열의 다른 줄 수치가 2개 이상 정확히 맞았다면(표 구조가 맞다는 증거) 빨강으로 한다.
    const aiPageCandidate = aiPage && !fractionalVsInteger && !reasonTable && pick.rowSource === "explicit" && !withinPdfRounding && !pick.partyless && !otherPoll && !duplicateRow
      && !sameTableElsewhere.length && !altTable && !otherLabel && !mentionedRowMatch && !weakColumn && !otherTitle && !crossTable && !approximate;
    if (aiPageCandidate) aiPageLater.push({ at: results.length, index: number.index, paragraph: sentence.paragraph, cell, mismatch });
    // 2026-11-25 연합인포맥스(17369): "이어 개혁신당 3%, 조국혁신당 2%, 진보당 1% 순이었다. 무당층은 26%였다."
    // 갤럽처럼 정수로 적힌 표는 기사 값(26%)이 다른 줄·다른 표에도 우연히 있는 일이 흔하다. 그 '우연한 같은 값'만이
    // 의심 이유이고, 같은 문장이나 바로 앞 문장의 다른 수치가 같은 표·같은 행 칸과 정확히 일치했다면(진보당 1%)
    // 표와 행이 확인된 것으로 보고 빨강으로 한다. 다른 조사 인용·다른 응답 이름·다른 문항 제목 같은 의심은 그대로 회색.
    const coincidenceOnly = !confident && !fractionalVsInteger && !withinPdfRounding && !guarded && !pick.partyless && !otherPoll && !duplicateRow && !nameTwin && !otherLabel && !mentionedRowMatch && !weakColumn && !otherTitle
      && (pick.rowSource === "explicit" || pick.rowSource === "inherited"
        || (pick.rowSource === "default" && !SUBGROUP_CUE.test(withoutLabels(sentenceText, [cell.column, cell.column_label]))));
    // 단, 소수점까지 같은 값이 같은 열의 다른 줄에 있으면 우연이 아니라 다른 집단의 값일 가능성이 크다(2026-12-02 시민일보 제목
    // "심판론 56.4% vs 지원론 16.5%"의 16.5는 무당층 줄 값). 이때는 이웃 수치로 빨강을 확정하지 않는다.
    const decimalElsewhere = (decimals ?? 0) >= 1 && sameColumnElsewhere.length > 0;
    if (coincidenceOnly && !decimalElsewhere && !sumCue) confirmLater.push({ at: results.length, index: number.index, sentence: sentenceIndex, paragraph: sentence.paragraph, cell, mismatch });
    const why = fractionalVsInteger && !withinPdfRounding ? `이번 결과표는 정수로만 적혀 있는데 기사 숫자(${number.raw})는 소수점 아래가 있어, 함께 소개된 다른 조사 값일 수 있습니다. 직접 확인하세요.`
      : reasonTable && !aiPage ? "평가 이유 목록은 긍정·부정 두 목록에 같은 항목이 있어 어느 목록의 수치인지 확실하지 않아 오류로 단정하지 않았습니다."
      : pick.partyless ? "무당층은 결과표에 따라 '없음'만이거나 '없음'과 '모름'을 합친 값이라, 값이 같은 칸이 없으면 오류로 단정하지 않습니다."
      : viaMeaning ? `기사의 '${pick.saidAs}' 표현을 같은 뜻의 칸으로 보고 비교했지만 값이 정확히 같지 않아 판단하지 않았습니다.`
      : confident && withinPdfRounding ? `PDF 값(${cell.raw})이 기사보다 덜 자세히 적혀 있어 반올림 차이일 수 있습니다.`
      : altTable ? `다른 표(${altTable.table.title})의 같은 이름 칸 값과 같아, 표를 잘못 골랐을 수 있습니다.`
      : nameTwin ? `다른 표(${nameTwin.title || "제목 없음"})의 같은 응답 칸 값과 같아, 표를 잘못 골랐을 수 있습니다.`
      : otherLabel ? `숫자 바로 뒤에 다른 응답 이름('${otherLabel}')이 있어 비교한 칸이 맞는지 확실하지 않습니다.`
      : mentionedRowMatch ? `기사 값이 문장에 나온 다른 집단(${mentionedRowMatch.row_label || mentionedRowMatch.row}) 값과 같아, 행 연결이 틀렸을 수 있습니다.`
      : weakColumn ? "응답 이름(열)과 숫자 사이가 떨어져 있어 비교한 칸이 맞는지 확실하지 않습니다."
      : otherTitle ? `문장에 다른 문항(${otherTitle.title})이 나와 있어 비교한 표가 맞는지 확실하지 않습니다.`
      : crossTable ? `기사 값이 다른 표(${crossTable.title || "제목 없음"})에서 문장에 나온 항목의 값과 같아, 표를 잘못 골랐을 수 있습니다.`
      : duplicateRow ? `표에 '${cell.row_label || cell.row}' 행이 여러 번(다른 구분별로) 있어 어느 행인지 확실하지 않습니다.`
      : sameTableElsewhere.length && !sameColumnElsewhere.length ? `기사 값이 같은 표의 다른 칸(${sameTableElsewhere[0].row_label || sameTableElsewhere[0].row} / ${sameTableElsewhere[0].column_label || sameTableElsewhere[0].column}) 값과 같아, 항목 연결이 틀렸을 수 있습니다.`
      : otherPoll ? "다른 조사·선거 결과를 인용한 문장일 수 있어 오류로 단정하지 않았습니다."
      : ["listed", "far", "default-doubt", "loose"].includes(pick.rowSource) ? "어느 집단(행)의 수치인지 확실하지 않아 오류로 단정하지 않았습니다."
      : sameColumnElsewhere.length ? `기사 값이 같은 열의 다른 행(${sameColumnElsewhere[0].row_label || sameColumnElsewhere[0].row}) 값과 같아, 행 연결이 틀렸을 수 있습니다.`
      : "문장에 하위집단 표현이 있어 비교한 행이 맞는지 확실하지 않습니다.";
    // D2(2026-12-03): 의심이 '다른 표에도 같은 값'(crossTable) 하나뿐이면(나란히 적은 응답 이름 순서로 고른 열은 허용) 표시해 둔다. AI가 같은 칸을 고르고 같은 열의
    // 이웃 숫자가 같은 표에서 일치하면 빨강으로 할 수 있다(lib/aicells.mjs redAnchor).
    const onlyCrossTable = crossTable && !confident && !withinPdfRounding && !guarded && !pick.partyless && !viaMeaning && !altTable
      && !otherLabel && !mentionedRowMatch && !(weakColumn && pick.columnVia !== "list") && !otherTitle && !duplicateRow && !otherPoll && ["explicit", "listed"].includes(pick.rowSource);
    return push({ pdf, expected: cell.raw, difference: diff, comparisonReason: confident ? "pdf_rounding" : "cell_connection_uncertain",
      ...(onlyCrossTable ? { doubt: "cross_table" } : {}),
      detail: `${head} — 차이 ${Number(diff.toFixed(3))}${number.unit}. ${why}${rowNote}` });
  }

/** 숫자 대조 ③ 마무리: 이웃 숫자로 나중에 정하는 빨강, 지난 시점·다른 조사·사람 이름·나열 표 거르기, 여러 조사 기사 나누기. */
function finishNumberCheck(env) {
  const { articleText, pdfs, surveys, statistics, ownDates, tables, sentences, registration, numbers, otherDateSentences, ownNames, registeredSample, sentenceAt, resolved, confirmLater, aiPageLater, results } = env;
  for (const later of confirmLater) {
    const by = resolved.find(r => r.exact && r.index !== later.index && r.paragraph === later.paragraph
      && (r.sentence === later.sentence || r.sentence === later.sentence - 1)
      && r.cell.tableId === later.cell.tableId && r.cell.row === later.cell.row
      // 사례수(명)는 문항마다 같은 값이 되풀이돼 표를 확정하는 근거가 못 된다(2026-12-13 TV조선 "지지층 336명 … 한 후보자는 적합 37%").
      && r.cell.unit === later.cell.unit
      // 이웃 숫자가 다른 표의 같은 집단·같은 응답 칸과도 정확히 같으면 이 표라는 증거가 못 된다(2026-12-30 17426: '진보당 1.1%'는
      // 정당지지도 표와 총선 가상 투표 표 둘 다 1.1).
      && !nameTwinIn(tables, r.cell, r.cell.value, r.cell.unit));
    if (!by) continue;
    const neighbor = articleText.slice(by.index, by.end);
    results[later.at] = { ...results[later.at], ...later.mismatch, comparisonReason: undefined,
      detail: `${later.mismatch.detail} 같은 문장·앞 문장의 ${neighbor}가 같은 표·같은 행 칸(${by.cell.column_label || by.cell.column} ${by.cell.raw})과 정확히 일치해 이 표로 확정했습니다.` };
  }
  // 다른 조사 구간(2026-12-03 17383 민주신문): 기사 앞부분이 기간·표본이 다른 조사(국정수행 "23~27일 … 2504명")를 소개하고
  // "함께 발표된 정당 지지도 조사 결과에서는 … 26일~27일 … 1003명"부터 이번 조사다. 다른 조사를 소개한 단락부터 이번 조사의
  // 날짜·표본·조사 이름이 나오는 단락 전까지의 숫자는, 이번 PDF와 맞지 않으면(회색·빨강) '다른 조사'(연보라)로 둔다. 초록은 그대로.
  {
    const regName = squeeze((registration.match(/선거명[\s\S]{0,160}?조사의뢰자/) || [""])[0]);
    const paragraphs = [...new Set(sentences.map(s => s.paragraph))];
    const ownTopic = text => regName && [...text.matchAll(SURVEY_TOPIC)].some(m => {
      const words = m[1].trim().split(/\s+/);
      for (let k = words.length - 1; k >= 0; k--) { const t = squeeze(words.slice(k).join("")); if (TOPIC_END.test(t) && t.length >= 4) return regName.includes(t); }
      return false;
    });
    const ownDate = text => [...text.matchAll(/(?:\d{1,2}\s*월\s*)?\d{1,2}\s*(?:일?\s*[~～∼〜\-–]|일\s*(?:부터|에서))\s*(?:\d{1,2}\s*월\s*)?\d{1,2}\s*일/g)]
      .some(m => compareSurveyDate(m[0].replace(/일\s*에서/, "일부터"), pdfs)?.ok);
    const paraState = new Map(), paraLabel = new Map();
    let state = null, otherLabel = "";
    // (2026-12-08 위키트리 여론조사꽃 17395) 다른 조사(갤럽 1000명) 단락 뒤 "여론조사꽃의 이번 조사에서 …"처럼 단락 첫 문장이
    // 이번 조사 기관·의뢰자 이름과 '이번 조사'를 함께 말하고 다른 날짜가 없으면, 그 단락부터 다시 이번 조사다.
    const ownLead = k => !otherDateSentences.has(k) && /이번\s*(?:조사|여론조사)/.test(articleText.slice(sentences[k].start, sentences[k].end))
      && ownNames.some(name => squeeze(articleText.slice(sentences[k].start, sentences[k].end)).includes(name));
    for (const p of paragraphs) {
      const ks = sentences.map((s, k) => s.paragraph === p ? k : -1).filter(k => k >= 0);
      const text = articleText.slice(sentences[ks[0]].start, sentences[ks.at(-1)].end);
      const otherSample = numbers.find(n => n.unit === "명" && registeredSample != null && n.value !== registeredSample && n.value >= 100
        && ks.includes(sentenceAt(n.index)) && otherDateSentences.has(sentenceAt(n.index)));
      const ownSample = numbers.some(n => n.unit === "명" && n.value === registeredSample && ks.includes(sentenceAt(n.index)));
      if (otherSample) { state = "other"; otherLabel = `${otherSample.raw} 대상`; }
      else if (ownSample || ownDate(text) || ownTopic(text) || ownLead(ks[0])) state = "own";
      paraState.set(p, state);
      paraLabel.set(p, otherLabel);
    }
    // 숫자 앞(같은 문장)에 이번 결과표의 칸 이름(정당 이름 등)이 있으면 이번 조사 숫자일 수 있다("진보층의 민주당 지지도는 … 53.8%",
    // "국민의힘은 55.9%"). 이런 숫자는 그대로 두어 AI 확인으로 넘긴다.
    // '잘 모르겠다'·'없음' 같은 칸 이름은 어느 문항에나 있어 이번 조사 단서가 아니다(2026-12-13 QA 민주신문 17383: 국정수행 단락의 "'잘 모르겠다'고 평가한 응답은 3.1%").
    const ownForms = [...new Set(tables.flatMap(t => (t.columnForms || []).map(c => c.form)).filter(f => f.length >= 2 && !/^(?:전체|계|합계|모름|없음|기타|무응답)/.test(f) && !/모름|모르|무응답|응답거절/.test(f)))];
    results.forEach((f, k) => {
      if (!f.article || !f.id?.startsWith("number-") || f.comparisonReason === "other_survey" || f.status === "충족·일치" || f.status === NOT_COMPARABLE) return;
      const at = sentenceAt(f.article.start);
      if (at < 0 || paraState.get(sentences[at].paragraph) !== "other") return;
      // 한 문단에 여러 조사를 "여론조사공정(13~14일, 1003명 …) … 리얼미터(10~11일, 1012명 …) 조사에서는 45.0%"처럼 이어 적으면
      // 문단 첫 조사가 아니라 숫자 앞 조사 이름이 정한다(2026-12-21 한국경제 10개 조사). 조사 구간이 이번 조사로 정한 숫자는 두고 간다.
      // 같은 문장에서 숫자 앞에 마지막으로 나온 표본 수가 이번 조사 표본이면(다른 조사 표본은 그 앞) 이번 조사 숫자로 본다.
      const lastCount = numbers.filter(n => n.unit === "명" && n.value >= 100 && n.index <= f.article.start && n.index >= sentences[at].start).at(-1);
      if (surveys?.active && lastCount && lastCount.value === registeredSample && surveys.at(f.article.start) === "own") return;
      const lead = squeeze(articleText.slice(sentences[at].start, f.article.start));
      if (ownForms.some(form => lead.includes(form))) return;
      // "혁신당 지지도는 최근 리얼미터 조사에서 8.5%"처럼 문장이 이번 조사 기관·의뢰자를 직접 말하고 다른 날짜가 없으면 이번 조사 숫자일 수 있다.
      if (!otherDateSentences.has(at) && ownNames.some(name => squeeze(articleText.slice(sentences[at].start, sentences[at].end)).includes(name))) return;
      results[k] = { ...f, status: "추가 확인 필요", comparisonReason: "other_survey",
        detail: `기간·표본이 다른 조사(${paraLabel.get(sentences[at].paragraph)})를 설명하는 단락의 수치로 보여 이번 조사 PDF와 대조하지 않았습니다. (참고: ${f.detail})` };
    });
  }
  for (const later of aiPageLater) {
    const anchors = resolved.filter(r => r.exact && r.index !== later.index && r.paragraph === later.paragraph
      && r.cell.tableId === later.cell.tableId && r.cell.column === later.cell.column && r.cell.row !== later.cell.row);
    if (new Set(anchors.map(r => r.cell.row)).size < 2) continue;
    results[later.at] = { ...results[later.at], ...later.mismatch, comparisonReason: undefined,
      detail: `${later.mismatch.detail} 결과표의 이 쪽은 그림이라 AI가 표 구조를 읽었지만, 같은 문단의 같은 열 다른 줄 수치 ${anchors.length}개(${anchors.slice(0, 3).map(r => `${r.cell.row_label || r.cell.row} ${r.cell.raw}`).join(", ")})가 정확히 일치해 표 구조가 맞다고 보고 불일치로 판정했습니다.` };
  }
  // 여러 조사를 함께 다룬 기사: 이번 조사 문장(own)이 아닌 곳의 수치는 빨간색으로 단정하지 않고,
  // 다른 조사 문장(other)의 우연한 일치도 초록으로 두지 않는다(lib/pollscope.mjs).
  const scope = pollScope(articleText, sentences, ownPollNames(pdfs));
  // 같은 문장 앞쪽에 이번 조사와 다른 '○○○○년 ○월'이 적힌 회색 숫자("2023년 12월 조사에서는 민주당 지지층의 50%가 …,
  // 국민의힘 지지층의 41%가", "조국은 2026년 3월 9%, 김민석과 장동혁은 각각 7%를 기록한 바")는 그때의 값이라 이번 PDF에 없다
  // (2026-12-05 담당자: PDF에 없는 정보는 연보라). 판정은 그대로 두고 '지난 시점'으로만 표시한다.
  const ownMonths = (ownDates?.dates || []).filter(d => d.year && d.month);
  // "종전 최저치(24.7%)를 밑돌았다", "10주 전 기록한 기존 최저치(37.3%)에 근접"(2026-12-13 QA 이데일리 17385): 지난 기록 값이다.
  const PAST_RECORD = /(?:종전|기존|역대|이전|직전|지난)\s*(?:최저|최고)(?:치|기록)?(?:인|였던|이던)?\s*[(（]?\s*$/;
  const pastSentence = f => {
    if (f.status !== "추가 확인 필요" || !f.article || f.changeKind || f.comparisonReason === "trend_figure") return f;
    if (PAST_RECORD.test(articleText.slice(Math.max(0, f.article.start - 20), f.article.start))) return { ...f, changeKind: "prior" };
    if (!ownMonths.length) return f;
    const s = sentences.find(x => f.article.start >= x.start && f.article.start < x.end);
    if (!s) return f;
    const before = articleText.slice(s.start, f.article.start);
    const past = [...before.matchAll(/(\d{4})\s*년\s*(\d{1,2})\s*월/g)].some(m => !ownMonths.some(d => d.year === Number(m[1]) && d.month === Number(m[2])));
    return past || pastDayBefore(before) ? { ...f, changeKind: "prior" } : f;
  };
  // 2026-12-06 담당자 결정(천지일보 "지난 9~10일 조사(32.7%)", "지난해 7월 16~17일 조사(53.0%)"): 숫자 앞 같은 문장에서 가장 가까운
  // '○~○일·○월 ○일' 날짜가 이번 조사 날짜가 아니면 그때 조사의 값이다. 날짜와 숫자 사이에 '최근·이번 조사'가 있으면
  // ("지난 9~10일 조사에서 12.5%p … 최근 조사에서도 12.3%p") 이번 값이라 표시하지 않는다. 일(日)이 없는 '지난 10월 조사'는 건드리지 않는다.
  const ownDays = (ownDates?.dates || []).filter(d => d.day);
  const pastDayBefore = before => {
    if (!ownDays.length) return false;
    // '○일' 하나만 있는 날짜는 쓰지 않는다: "3일 공표된 <미디어토마토> 정기 여론조사 결과 … 38.5%"(17390)의 3일은 발표일이다.
    // '○~○일'(조사 기간) 또는 '○월 ○일'만 본다.
    let last = null;
    for (const m of before.matchAll(/(지난해|작년)?\s*(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일?\s*[~～∼〜\-–]\s*(\d{1,2})\s*일|(지난해|작년)?\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) last = m;
    if (!last) return false;
    // 날짜 뒤에 비교 표현이 오면 그 날짜는 비교 기준이고 숫자는 이번 값일 수 있다
    // ("2주 전 조사 결과(11월16~17일 조사)와 비교하면 국민의힘 지지율은 39.4%에서 38.5%로", 17390 — 38.5%가 이번 값).
    if (/최근|이번|금번|이날|올해|비교하면|비교해|대비|보다|에\s*비해/.test(before.slice(last.index + last[0].length))) return false;
    if (/\d\s*(?:%|퍼센트)\s*(?:p|포인트)?\s*에서\s*$/.test(before)) return false;
    if (last[1] || last[5]) return true;
    const month = last[2] ? Number(last[2]) : last[6] ? Number(last[6]) : null, first = Number(last[3] ?? last[7]), end = last[4] ? Number(last[4]) : first;
    const hits = ownDays.some(d => (month === null || d.month == null || d.month === month) && d.day >= first && d.day <= end);
    return !hits;
  };
  // '◈전체◈' 줄(리얼미터)은 2026-12-06에 처음 '전체' 줄로 읽게 됐다. 초록 근거로만 쓰고 빨강으로는 단정하지 않는다:
  // 저장 기사 103건 비교에서 이 줄과 다르다고 나온 8개가 모두 다른 조사·지난 시점 값이었다
  // ("2022년 6월 1주 차(… 민주당 39.2%)", 함께 나온 국정수행 조사의 "'잘 모름'은 3.1%").
  const decoratedRed = f => f.status === "수치 불일치" && f.pdf?.role === "statistics" && /^[◈■◆□●]/.test(String(f.pdf.row || "").trim())
    ? { ...f, status: "추가 확인 필요", comparisonReason: "cell_connection_uncertain",
      detail: `${f.detail} 이 결과표의 '전체' 줄과 값이 다르지만, 같은 기사에 다른 조사·지난 시점 값이 함께 나오는 경우가 많아 오류로 단정하지 않았습니다. 직접 확인하세요.` }
    : f;
  // (2026-12-08 위키트리 "진보층에서 조 원장은 11.1%, 14.0%, 18.5%를 기록했다") 이름 하나 뒤에 숫자만 쉼표로 나열되면 세 시점의
  // 값처럼 한 칸의 값이 아닐 수 있다. 셋 이상이거나 나열 속 다른 숫자가 비교한 칸 값과 같으면 빨강으로 단정하지 않는다.
  // 칸 값과 같은 숫자가 따로 있으면 이 숫자는 다른 시점의 값(연보라)이다.
  const bareSeries = (f, _, list) => {
    if (f.status !== "수치 불일치" || f.pdf?.role !== "statistics" || !f.article) return f;
    const vals = [], starts = [];
    let head = articleText.slice(0, f.article.start), tail = articleText.slice(f.article.end), m, pos = f.article.end;
    while ((m = head.match(/(\d+(?:\.\d+)?)\s*%\s*[,·ㆍ]\s*$/))) { vals.push(Number(m[1])); starts.push(m.index); head = head.slice(0, m.index); }
    while ((m = tail.match(/^\s*[,·ㆍ]\s*(\d+(?:\.\d+)?)\s*%(?!\s*p|포인트)/))) { vals.push(Number(m[1])); starts.push(pos + m[0].indexOf(m[1])); pos += m[0].length; tail = tail.slice(m[0].length); }
    // "서울과 충청, 호남에서 각각 12.3%, 10.8%, 11.2%"처럼 집단을 차례로 짝지은 나열은 칸이 숫자마다 다르다(그대로 판정).
    if (/각각\s*$/.test(head) || list.some(o => starts.includes(o.article?.start) && o.pdf?.role === "statistics" && (o.pdf.row !== f.pdf.row || o.pdf.column !== f.pdf.column))) return f;
    const expected = Number(String(f.expected ?? "").replace(/,/g, ""));
    const twin = vals.some(v => v === expected);
    if (!vals.length || (vals.length < 2 && !twin)) return f;
    return { ...f, status: "추가 확인 필요", comparisonReason: "series_uncertain", ...(twin ? { changeKind: "prior", periodCellValue: expected } : {}),
      detail: `${f.detail} 이름 하나 뒤에 숫자만 나열돼 있어${twin ? ` 칸 값(${f.expected})과 같은 숫자가 따로 있으므로 이 숫자는 다른 시점의 값으로 보입니다.` : " 어느 시점·집단의 값인지 확실하지 않아 오류로 단정하지 않았습니다."}` };
  };
  // (2026-12-08 위키트리 "지난달 조사에서 … 14.4%였다. 같은 응답층에서 … 10.9%, 10.8%였다. 중도층에서는 … 8.4%로 나타났다")
  // 문장 첫머리(첫 숫자 앞)에 '지난달 조사에서·10월 조사에서'가 있으면, 그 문장과 같은 문단 뒤 두 문장까지의 숫자는 그때의 값이다.
  // '이번·현재·최근'이 나오면 끊는다. 초록은 건드리지 않고, 빨강·회색만 '지난 시점'(연보라)으로 둔다. 칸 값과 같은 숫자는 그대로.
  const PAST_LEAD = /(?:지난\s*달|직전|지난|전월|(\d{1,2})\s*월)\s*조사(?:에서는|에서도|에서|에선|의|결과)/;
  const NOW_CUE = /이번|현재|최근|금번|오늘|이날/;
  const pastLead = text => {
    const cut = text.search(/\d+(?:\.\d+)?\s*%/);
    const m = (cut < 0 ? text : text.slice(0, cut)).match(PAST_LEAD);
    if (!m) return null;
    if (m[1] && !otherPeriodBefore(m[0], ownDates)) return null;
    // "직전 조사에서 유일하게 긍정 우위를 보였던 호남이 긍정 42.4%"(17388): 시점이 '…던' 꾸밈말로 집단을 꾸미면 숫자는 이번 값이다.
    if (/던\s/.test((cut < 0 ? text : text.slice(0, cut)).slice(m.index + m[0].length))) return null;
    // "직전 조사에서는 50대 지지율이 48.3%에서 30.5%로 낮아진 바 있다"처럼 '바 있다'로 끝나는 문장은 그 시점의 값이 맞다(위 조건 통과).

    return m[0].replace(/\s+/g, " ").replace(/(?:에서는|에서도|에서|에선|의|결과)$/, "");
  };
  const carriedPast = f => {
    if (!["수치 불일치", "추가 확인 필요"].includes(f.status) || !f.article || f.changeKind || f.comparisonReason === "other_period"
      || f.comparisonReason === "other_survey" || (f.pdf && f.pdf.role !== "statistics")) return f;
    const q = parseFloat(String(f.article.quote).replace(/,/g, "")), c = parseFloat(String(f.expected ?? f.pdf?.quote ?? "").replace(/,/g, ""));
    if (!/%$/.test(f.article.quote) || q === c) return f;
    const si = sentences.findIndex(x => f.article.start >= x.start && f.article.start < x.end);
    if (si < 0) return f;
    const here = sentences[si];
    // '이번·현재'는 이 숫자 앞에 나올 때만 끊는다(2026-12-22 실제 검토 17412 "직전 조사에서는 긍정 평가 48.9%, 부정 평가 48.8%로
    // 비슷했지만 이번 주엔 긍정 평가 45.2%…": 뒤쪽 '이번 주엔' 때문에 앞 두 숫자까지 지난 시점에서 빠지던 것). 뒤 숫자는 '이번'이 앞에 있어 그대로.
    if (NOW_CUE.test(articleText.slice(here.start, f.article.start))) return f;
    for (let back = 0; back <= 2; back++) {
      const p = sentences[si - back];
      if (!p || p.paragraph !== here.paragraph) break;
      const text = articleText.slice(p.start, back === 0 ? f.article.start : p.end);
      if (back > 0 && NOW_CUE.test(text)) break;
      const lead = pastLead(text);
      if (lead) return { ...f, status: "추가 확인 필요", comparisonReason: "other_period", changeKind: "prior", ...(Number.isFinite(c) ? { periodCellValue: c } : {}),
        detail: `${back ? "앞 문장" : "문장 첫머리"}에 이번 조사와 다른 시점('${lead}')이 적혀 있어 그때의 결과로 보입니다. 이번 PDF로 확인할 수 없는 값입니다.` };
    }
    return f;
  };
  // (2026-12-08 매일신문 17393) 기사가 함께 발표된 다른 조사(대통령 국정수행 평가 2510명)를 설명하는데 이번 결과표에는 그 문항이 없으면,
  // 그 문항의 숫자는 이번 PDF에 없는 정보(연보라)다. 기사에 등록 표본과 다른 'N명'이 국정평가 낱말과 같은 문장에 있을 때만 쓴다.
  const otherApprovalSurvey = statistics && approvalOnlyElsewhere(articleText, pdfs, tables, sentences);
  const APPROVAL_WORD = /국정|직무\s*(?:수행|평가)|긍정\s*평가|부정\s*평가|긍정률|부정률|(?:대통령|李)[^.%\d]{0,12}지지(?:율|도)/g;
  const PARTY_WORD = /민주당|국민의힘|국힘|혁신당|개혁신당|진보당|정당|무당층|與|野|민주(?=(?:도|는|가|와|의|마저|까지)?\s*\d)/g; // "민주도 37.6% 폭락"(2026-12-23 QA)
  const approvalElsewhere = f => {
    if (!otherApprovalSurvey || !["수치 불일치", "추가 확인 필요"].includes(f.status) || !f.article || !/%$/.test(f.article.quote)
      || f.comparisonReason === "other_survey" || (f.pdf && f.pdf.role !== "statistics")) return f;
    const s = sentences.find(x => f.article.start >= x.start && f.article.start < x.end);
    if (!s) return f;
    const before = articleText.slice(s.start, f.article.start);
    const lastAt = re => Math.max(-1, ...[...before.matchAll(re)].map(m => m.index));
    const a = lastAt(APPROVAL_WORD), b = lastAt(PARTY_WORD);
    // "국민의힘 지도부가 순회한 대구경북(26.0→33.9%)에서도 이 대통령 지지율이 올랐다"(2026-12-15 디지털타임스 17402): 국정평가 낱말이
    // 숫자 뒤에 오고, 숫자와 그 낱말 사이에 정당 이름이 없으면 그 숫자도 대통령 지지율이다.
    const after = articleText.slice(f.article.end, s.end);
    const firstAt = re => { const m = [...after.matchAll(re)][0]; return m ? m.index : Infinity; };
    const approvalAfter = firstAt(APPROVAL_WORD) < Math.min(40, firstAt(PARTY_WORD));
    // "이 대통령 지지율은 … 35.3%였다. 연령별로는 40대가 3.8%포인트 내린 39.6%, …"(2026-12-23 QA 17393): 숫자 문장에 국정·정당 낱말이
    // 하나도 없으면 같은 문단의 앞 문장(3개까지)에서 마지막으로 말한 주제를 이어받는다. 앞 문장도 정당 이야기면 그대로 둔다.
    let carried = false;
    if (a < 0 && b < 0 && !approvalAfter && firstAt(PARTY_WORD) === Infinity) {
      const i = sentences.indexOf(s);
      for (let k = i - 1; k >= Math.max(0, i - 3) && sentences[k].paragraph === s.paragraph; k--) {
        const text = articleText.slice(sentences[k].start, sentences[k].end);
        const pa = Math.max(-1, ...[...text.matchAll(APPROVAL_WORD)].map(m => m.index)), pb = Math.max(-1, ...[...text.matchAll(PARTY_WORD)].map(m => m.index));
        if (pa < 0 && pb < 0) continue;
        carried = pa > pb;
        break;
      }
    }
    if ((a < 0 || a < b) && !approvalAfter && !carried) return f;
    return { ...f, status: "추가 확인 필요", comparisonReason: "other_survey",
      detail: "국정·직무 평가 숫자로 보입니다. 이번 조사 결과표(등록현황: 정당 지지도)에는 이 문항이 없어, 함께 발표된 다른 조사의 결과라 이번 PDF로 확인할 수 없습니다." };
  };
  // (2026-12-09 파이낸셜뉴스·중앙이뉴스 리얼미터 17393) "대통령 국정수행 조사의 표본오차는 … ±2.0%p, 응답률은 2.5%다. 정당 지지도 조사의
  // 표본오차는 … ±3.1%p, 응답률은 2.7%다": 함께 발표된 국정수행 조사의 조사 설명 수치는 이번(정당 지지도) 등록현황과 비교하지 않는다.
  // 문장(앞 문장 포함) 속 숫자 앞에 마지막으로 나온 조사 이름이 국정수행 조사일 때만 연보라로 바꾸고, 초록은 그대로 둔다.
  const APPROVAL_SURVEY = /(?:국정\s*(?:수행|운영)?\s*(?:평가|지지도?)?|직무\s*(?:수행|평가)|대통령\s*(?:지지율|평가))\s*조사/g;
  const PARTY_SURVEY = /정당\s*지지(?:도|율)?\s*조사/g;
  const methodElsewhere = f => {
    if (!otherApprovalSurvey || !["수치 불일치", "추가 확인 필요"].includes(f.status) || !f.article
      || !["margin", "response_rate", "contact_rate"].includes(f.registrationField) || f.comparisonReason === "other_survey") return f;
    const i = sentences.findIndex(x => f.article.start >= x.start && f.article.start < x.end);
    if (i < 0) return f;
    const before = articleText.slice(sentences[Math.max(0, i - 1)].start, f.article.start);
    const lastAt = re => Math.max(-1, ...[...before.matchAll(re)].map(m => m.index));
    const a = lastAt(APPROVAL_SURVEY), b = lastAt(PARTY_SURVEY);
    if (a < 0 || a < b) return f;
    return { ...f, status: "추가 확인 필요", pdf: null, comparisonReason: "other_survey",
      detail: `함께 발표된 대통령 국정수행 조사의 ${REGISTRATION_FIELDS[f.registrationField].label}입니다. 이번 조사(정당 지지도) PDF에는 원래 없는 값이라 대조하지 않았습니다.` };
  };
  // (2026-12-14 자동 검토 17400) 사람(후보자) 단서로 거짓 빨강을 막는다. 빨강만 회색으로 바꾸고 초록은 그대로 둔다.
  // ① "용혜인 기본소득당 의원을 부적합하다고 본 비율(61%)"·"김승원 전 법무부 장관 후보자의 적합 응답률(22%)"·"이혜훈 전 기획예산처 장관
  //    후보자에 대해 물었을 때 응답률 16%": 숫자 앞 가장 가까운 사람이 이번 PDF 어디에도 없는 사람이면 예전 다른 조사의 값이다(연보라).
  // ② "강금실 국가정보원장 후보는 '장관으로 적합하다' 25%"(전주MBC): 앞에서 마지막으로 말한 사람이 비교한 표의 사람과 다르면
  //    (사람마다 표가 따로 있는 결과표) 표를 잘못 골랐을 수 있다(회색).
  const pdfRaw = ["statistics", "questionnaire"].flatMap(role => (pdfs?.[role]?.pages || []).map(p => p.text || "")).join(" ").replace(/\s+/g, " ");
  const pdfText = squeeze(pdfRaw);
  const tablePeople = [...new Set(tables.map(t => /^([가-힣]{2,4})\s*[,(]/.exec(t.title || "")?.[1]).filter(Boolean))];
  const PERSON = /([가-힣]{3})\s*(?:(?:전|현)\s*)?(?:[가-힣]{1,8}(?:당|부|처|원|청|위원회)\s*)?(?:(?:장관|국정원장|원장|위원장|대표|의원)\s*)?(?:후보자|후보|의원)/g;
  const personCue = f => {
    if (f.status !== "수치 불일치" || !f.article) return f;
    const i = sentences.findIndex(x => f.article.start >= x.start && f.article.start < x.end);
    if (i < 0) return f;
    const before = articleText.slice(sentences[i].start, f.article.start);
    const last = [...before.matchAll(PERSON)].at(-1);
    if (last && !tablePeople.includes(last[1]) && !tablePeople.some(p => before.slice(last.index).includes(p))) {
      if (!pdfText.includes(last[1])) {
        return { ...f, status: "추가 확인 필요", pdf: null, expected: undefined, difference: undefined, comparisonReason: "other_survey",
          detail: `'${last[1]}'에 대한 숫자로 보입니다. 이번 조사 PDF에는 이 사람이 없어(예전 다른 조사 결과) 대조하지 않았습니다.` };
      }
      // 갤럽 결과표 끝의 '역대 장관급 후보 적합도' 참고 줄처럼 PDF 글에는 있지만 표로 읽지 못한 사람이다.
      const at = pdfRaw.indexOf(last[1]);
      const line = pdfRaw.slice(at, at + 90);
      const onLine = [...line.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].slice(0, 4).some(m => Number(m[1]) === parseFloat(f.article.quote));
      return { ...f, status: "추가 확인 필요", pdf: null, expected: undefined, difference: undefined, comparisonReason: "unresolved_cell",
        detail: `'${last[1]}'에 대한 숫자로 보입니다. 결과통계표 PDF에 이 사람의 참고 줄("${line.slice(0, 60).trim()}…")이 있지만 표로 읽지 못해 직접 확인이 필요합니다.${onLine ? ` 그 줄에 기사와 같은 값(${f.article.quote})이 있습니다.` : ""}` };
    }
    const owner = /^([가-힣]{2,4})\s*[,(]/.exec(f.pdf?.table || "")?.[1];
    if (owner && tablePeople.length >= 2) {
      const window = articleText.slice(Math.max(0, f.article.start - 800), f.article.start);
      const said = tablePeople.map(p => ({ p, at: window.lastIndexOf(p) })).filter(x => x.at >= 0).sort((a, b) => b.at - a.at)[0];
      if (said && said.p !== owner) {
        return { ...f, status: "추가 확인 필요", comparisonReason: "table_person_mismatch",
          detail: `${f.detail} — 앞에서 마지막으로 말한 사람은 '${said.p}'인데 비교한 표는 '${owner}' 표라, 표를 잘못 골랐을 수 있어 단정하지 않습니다.` };
      }
    }
    return f;
  };
  // ③ "대구/경북은 의견 유보가 12%였다"(2026-12-14 위키트리 17400 — 정년 문항 단락): '의견유보'라는 칸 이름이 한 표(대통령 직무)에만 있어
  //    그 표와 비교했지만, 다른 표의 같은 줄 모름·유보 칸 값과 정확히 같으면 표를 잘못 골랐을 수 있다(회색).
  const unsureElsewhere = f => {
    if (f.status !== "수치 불일치" || f.pdf?.role !== "statistics" || !/유보|모름|무응답/.test(f.pdf.column || "")) return f;
    const value = parseFloat(String(f.article?.quote || "").replace(/,/g, ""));
    const other = tables.find(t => t.id !== f.pdf.tableId && t.cells.some(c => squeeze(c.row_label || c.row) === squeeze(f.pdf.row) && /유보|모름|무응답/.test(c.column) && c.value === value));
    if (!other) return f;
    return { ...f, status: "추가 확인 필요", comparisonReason: "unresolved_cell",
      detail: `${f.detail} — 다른 표(${other.title || other.label})의 같은 줄 모름·유보 칸 값과 같아, 표를 잘못 골랐을 수 있어 단정하지 않습니다.` };
  };
  // ④ 표 제목 끝의 이름으로 표를 고르는 나열(2026-12-14 NBS 17399 뉴스1): "긍정 평가는 복지 정책 54%, 외교 정책 46%",
  //    "'신뢰한다'는 인식은 헌법재판소 47%, 정부 43%". 결과표에 '주요 정책 과제 평가 - … 복지 정책', '국가기관별 신뢰 - 헌법재판소'처럼
  //    앞말이 같은 표가 여럿이고, 숫자 바로 앞 이름이 그중 한 표의 제목 끝과 같으면 그 표의 전체 줄에서
  //    문장의 응답 말(긍정·부정·칸 이름)에 맞는 칸이 하나뿐이고 값이 정확히 같을 때만 초록. 회색 → 초록만, 빨강은 만들지 않는다.
  const seriesTables = (() => {
    const parts = tables.map(t => ({ t, m: /^(.+?)\s+-\s+(.+)$/.exec(String(t.title || "").trim()) })).filter(x => x.m);
    const count = new Map();
    for (const { m } of parts) count.set(squeeze(m[1]), (count.get(squeeze(m[1])) || 0) + 1);
    return parts.filter(({ m }) => count.get(squeeze(m[1])) >= 2).map(({ t, m }) => {
      const words = m[2].replace(/[·ㆍ]/g, " ").split(/\s+/).filter(Boolean);
      const key = squeeze(words.at(-1) === "정책" && words.length > 1 ? words.at(-2) : words.at(-1) || "");
      return { t, key };
    }).filter(x => x.key.length >= 2);
  })();
  const POSITIVE_COLUMN = /^(?:잘하고있다|잘한다|신뢰한다|좋아질것이다|찬성한다|찬성|동의한다|공감한다|만족한다)$/;
  const NEGATIVE_COLUMN = /^(?:잘못하고있다|잘못한다|신뢰하지않는다|나빠질것이다|반대한다|반대|동의하지않는다|공감하지않는다|만족하지않는다)$/;
  const seriesTitle = f => {
    if (!seriesTables.length || f.status !== "추가 확인 필요" || !f.article || f.outsidePdf || !/%$/.test(f.article.quote || "")
      || /other_survey|other_period|approximate_expression|poll_scope_uncertain|cross_group_unavailable/.test(f.comparisonReason || "")) return f;
    const value = parseFloat(f.article.quote);
    const i = sentences.findIndex(x => f.article.start >= x.start && f.article.start < x.end);
    if (i < 0 || !Number.isFinite(value)) return f;
    const sentence = articleText.slice(sentences[i].start, f.article.start);
    const tail = squeeze(sentence.split(/[\d%]/).pop());
    const named = seriesTables.filter(({ key }) => new RegExp(`${key}(?:정책)?(?:은|는|이|가|도|의|에서는?|에선)?\\(?$`).test(tail));
    if (named.length !== 1) return f;
    const table = named[0].t;
    const said = squeeze(sentence);
    // 다른 집단(줄) 이름이 문장에 있으면 전체 줄이 아닐 수 있다.
    const rows = [...new Set(table.cells.map(c => squeeze(c.row_label || c.row)))].filter(r => r.length >= 2 && !TOTAL_ROW_LABELS.includes(r));
    // 단 "긍정 평가는 복지 정책 54%"의 '긍정 평가는'은 집단이 아니라 응답 말이다(결과표에 '긍정 평가' 집단 줄이 있어도).
    if (rows.some(r => { const at = said.indexOf(r); if (at < 0) return false;
      return !(/^(?:긍정|부정)평가$/.test(r) && /^(?:는|은|가|이)/.test(said.slice(at + r.length))); })) return f;
    const positive = /긍정|잘한다|잘하고있다/.test(said), negative = /부정|잘못한다|잘못하고있다/.test(said);
    const fits = c => { const col = squeeze(c.column_label || c.column);
      return said.includes(col) || (positive && !negative && POSITIVE_COLUMN.test(col)) || (negative && !positive && NEGATIVE_COLUMN.test(col)); };
    const total = table.cells.filter(c => TOTAL_ROW_LABELS.includes(c.row) && c.unit === "%" && fits(c));
    const columns = new Set(total.map(c => squeeze(c.column_label || c.column)));
    if (columns.size !== 1 || total.length !== 1 || total[0].value !== value) return f;
    const cell = total[0];
    return { ...f, status: "충족·일치", expected: cell.raw, difference: 0, comparisonReason: "series_title", pdf: cellEvidence(cell),
      detail: `기사 ${f.article.quote} ↔ 통계표 ${cell.raw} (${table.title} / ${cell.row_label || cell.row} / ${cell.column_label || cell.column}, ${cell.page}쪽) — 일치. 숫자 바로 앞 '${named[0].key}'가 이 표 제목의 끝 이름이라 이 표와 비교했습니다.` };
  };
  // ⑤ 기사 속 글자로 풀린 표·그림(lib/articlegrid.mjs, 2026-12-14 창업일보): 표 머리로 칸을 정하고 덩어리 전체가 맞을 때만 초록.
  const grid = statistics ? articleGridCells(articleText, tables) : new Map();
  const articleGrid = f => {
    const hit = f.article && grid.get(f.article.start);
    if (!hit || f.status !== "추가 확인 필요" || f.outsidePdf || /other_survey|other_period|poll_scope_uncertain/.test(f.comparisonReason || "")) return f;
    if (parseFloat(f.article.quote) !== hit.value) return f;
    const cell = hit.cell;
    return { ...f, status: "충족·일치", expected: cell.raw, difference: 0, comparisonReason: "article_grid", pdf: cellEvidence(cell),
      detail: `기사 ${f.article.quote} ↔ 통계표 ${cell.raw} (${hit.table.title} / ${cell.row_label || cell.row} / ${cell.column_label || cell.column}, ${cell.page}쪽) — 일치. 기사 속 표 '${hit.block}'의 줄·칸 이름(${hit.names.join(" · ")})으로 칸을 정했고, 이 표의 다른 숫자도 모두 결과표와 같습니다.` };
  };
  // 빨강 안전장치(2026-12-22 담당자 결정 '다'): 낱말 목록이 놓친 새 표현으로 거짓 빨강이 되풀이됐다("한 주 전에는"·"2주 전(180차 조사)"·
  // "70%를 웃돈"). 빨강인 숫자 바로 앞(같은 문장 40글자)에 지난 시점 말이 있거나, 바로 뒤에 기준선 말이 있으면 단정하지 않고 회색으로 둔다.
  // "직전 조사보다 6.4%p 하락한 29.4%"처럼 지난 시점과 견준 이번 값(대비·보다·비해)은 그대로 빨강이다.
  const RED_GUARD_TIME = /(?:(?:[한두세석네넉\d]|다섯|여섯|몇)\s*(?:주|주일|달|개월|해|년)\s*(?:전|앞서)|지난\s*(?:주|달|해|번|조사|회차|\d+\s*차)|직전|이전\s*조사|당시|\d+\s*차\s*조사|전주|전월|지난해|작년|종전)(?![^.%\d]*(?:대비|보다|비해|비교|이후|부터))[^.%\d]*$/;
  const RED_GUARD_AFTER = /^\s*(?:를|을|이|가|에|에도|도|은|는)?\s*(?:넘|웃|밑|돌파|육박|안팎|미만|이상|이하|아래|위로|밑으로|선\s*(?:을|를|이|에)?\s*(?:넘|웃|밑|무너|붕괴|돌파))/;
  const redGuard = f => {
    if (f.status !== "수치 불일치" || !f.article || !/%$/.test(f.article.quote || "")) return f;
    const s = sentences.find(x => f.article.start >= x.start && f.article.start < x.end);
    const before = articleText.slice(Math.max(s ? s.start : 0, f.article.start - 40), f.article.start);
    const after = articleText.slice(f.article.end, f.article.end + 12);
    const why = RED_GUARD_TIME.test(before) ? "숫자 앞에 지난 시점을 가리키는 말이 있어" : RED_GUARD_AFTER.test(after) ? "숫자 뒤에 기준선 표현(넘다·웃돌다·안팎 등)이 있어" : null;
    if (!why) return f;
    return { ...f, status: "추가 확인 필요", comparisonReason: RED_GUARD_TIME.test(before) ? "other_period" : "approximate_expression", redGuard: true,
      detail: `${f.detail} — 다만 ${why} 이번 조사 값과 다르다고 단정하지 않았습니다. 직접 확인하세요.` };
  };
  const finish = list => (statistics ? list : list.map(withoutStatistics)).map(decoratedRed).map(personCue).map(unsureElsewhere).map(seriesTitle).map(articleGrid).map(bareSeries).map(approvalElsewhere).map(methodElsewhere).map(carriedPast).map(pastSentence).map(redGuard).map(markOutsidePdf);
  // 한 기사에 조사가 여럿이면 이번 조사 구간의 숫자만 판정한다(lib/surveys.mjs).
  const surveyed = surveys?.active ? results.map(f => inSurvey(f, surveys)) : results;
  if (!scope.multi) return finish(surveyed);
  return finish(surveyed.map(f => {
    if (!f.article || f.comparisonReason === "other_survey") return f;
    const where = scope.at(f.article.start);
    if (where === "own") return { ...f, scope: where };
    // 한 문장에 두 조사가 나란히 나와도("혁신당 지지도는 최근 리얼미터 조사에서 8.5%, 코리아정보리서치 조사에서 6.5%",
    // 2026-12-06 천지일보) 조사별 구간(lib/surveys.mjs)이 숫자 바로 앞 표지로 이번 조사라고 정했으면 그 판단을 따른다.
    if (where === "mixed" && f.scope === "own" && surveys?.active) return f;
    // 여러 조사 공통 개요 문장(2026-12-21)은 앞 문장의 기관 이름을 이어받지 않는다. 값이 다르면 이미 회색이다.
    if (surveys?.sharedAt?.(f.article.start)) return { ...f, scope: "own" };
    const label = where === "other" ? "다른 조사를 설명하는 문장" : "어느 조사 수치인지 분명하지 않은 문장";
    // 다른 조사 설명 문장의 "95% 신뢰수준"(2026-12-22 담당자 요청): 신뢰수준은 조사마다 95%로 같아서 우연히 초록이 됐다가
    // 아래에서 회색으로 내려갔다. 값이 다를 때처럼 다른 조사의 값(연보라)으로 둔다.
    if (where === "other" && f.registrationField === "confidence" && f.status === "충족·일치") {
      return { ...f, scope: where, status: "추가 확인 필요", comparisonReason: "other_survey", pdf: null, outsidePdf: true,
        detail: `여러 조사(${scope.others.slice(0, 4).join("·")} 등)를 함께 다룬 기사에서 다른 조사를 설명하는 문장의 신뢰수준입니다. 이번 조사 값이 아니라 대조하지 않았습니다.` };
    }
    if (f.status === "수치 불일치" || (f.status === "충족·일치" && where === "other")) {
      return { ...f, scope: where, status: "추가 확인 필요", comparisonReason: "poll_scope_uncertain",
        detail: `${f.detail} — 여러 조사(${scope.others.slice(0, 4).join("·")} 등)를 함께 다룬 기사이고 ${label}이라 단정하지 않습니다.` };
    }
    // "조국혁신당은 6.5%, 개혁신당은 1.8%, 진보당은 1.5%였으며"(2026-12-15 미디어워치 17401, 리얼미터 조사 문단): 다른 조사 문단의 회색
    // 숫자에 이번 PDF 칸과 비교한 설명("같은 항목이 여러 표 …")을 붙이면 이번 조사 숫자를 못 읽은 것처럼 보인다. 회색은 그대로 두고
    // PDF에 없는 정보(연보라)로 표시하고, 어느 조사 문단인지 적는다. 초록·빨강은 바꾸지 않는다.
    if (where === "other" && f.status === "추가 확인 필요" && !f.outsidePdf && !/other_period|approximate/.test(f.comparisonReason || "")) {
      return { ...f, scope: where, comparisonReason: "other_survey", pdf: null,
        detail: `여러 조사(${scope.others.slice(0, 4).join("·")} 등)를 함께 다룬 기사에서 다른 조사를 설명하는 문단의 수치로 보입니다. 이번 조사 PDF에는 원래 없는 값이라 대조하지 않았습니다.` };
    }
    return { ...f, scope: where };
  }));
}

export function compareNumbers(articleText, pdfs, locate = () => null, surveys = null) {
  // 세 단계로 나눔(2026-12-28 구조 정리, 판정 변화 없음): ① 준비 → ② 숫자마다 대조 → ③ 마무리 거르기
  const env = prepareNumberCheck(articleText, pdfs, locate, surveys);
  if (env.early) return env.early;
  env.numbers.forEach((number, i) => compareOneNumber(number, i, env));
  return finishNumberCheck(env);
}

// (2026-12-08 리얼미터 17393) 결과표(_3)에 대통령 국정 평가 문항이 없고, 기사에 등록 표본과 다른 'N명'이 국정·대통령 낱말과 같은 문장에
// 있으면(함께 발표된 국정수행 조사 2510명), 기사·그림의 국정 평가 숫자는 이번 PDF에 없는 다른 조사의 정보다.
// 조사 전체 표본만 본다("전국 만 18세 이상 유권자 2천510명을 대상으로"). "중도층(423명)" 같은 집단 인원은 아니다.
const SAMPLE_OF = t => {
  const m = t.match(/(?:전국|유권자|성인|남녀|국민)[^.%()]{0,25}?(\d+\s*천\s*\d*|\d{1,3}(?:,\d{3})+|\d{3,6})\s*명|(\d+\s*천\s*\d*|\d{1,3}(?:,\d{3})+|\d{3,6})\s*명\s*(?:을|를)?\s*(?:대상|상대)/);
  const raw = m?.[1] || m?.[2];
  if (!raw) return null;
  const k = raw.match(/(\d+)\s*천\s*(\d*)/);
  return k ? Number(k[1]) * 1000 + Number(k[2] || 0) : Number(raw.replace(/,/g, ""));
};
export function approvalOnlyElsewhere(articleText, pdfs, tables = null, sentences = null) {
  if (!pdfs?.statistics || !articleText) return false;
  // 등록현황의 조사 이름이 정당 지지도만 말할 때만 쓴다("정기(정례)조사,정당지지도 … 주간집계"). 결과표 제목이 깨져 국정 평가 표를
  // 못 알아본 경우(여론조사꽃 글꼴 깨짐)에 잘못 쓰지 않도록, 결과표만 보고 판단하지 않는다.
  const name = registrationText(pdfs).match(/선거명\s*(.{0,160}?)\s*조사의뢰자/)?.[1] || "";
  if (!/정당\s*지지/.test(name) || /국정|대통령|직무|평가/.test(name)) return false;
  tables ||= buildTables(pdfs.statistics, registeredDates(pdfs));
  if (!tables.length) return false;
  if (tables.some(t => /국정|직무|대통령|긍정|부정|잘하고|잘못하고|잘함|잘못함/.test(`${t.title || ""} ${[...new Set(t.cells.map(c => c.column))].join(" ")}`))) return false;
  const ownSample = Number(registrationValue(registrationText(pdfs), "sample")?.value) || 0;
  if (!ownSample) return false;
  // 표본 수를 적지 않은 기사("李대통령 지지율 29.3%…호남서 14.2%p 빠져 [리얼미터]", 2026-12-22 실제 검토 17416 뉴스핌·뉴스토마토·데일리안)도
  // 등록현황이 정당 지지도만 말하고 결과표에 국정 평가 표가 없으면 국정 평가 숫자는 함께 발표된 다른 조사의 것이다.
  // 단 국정 평가 문장에 이번 표본 수가 적혀 있으면(이번 조사의 국정 평가라는 뜻) 쓰지 않는다.
  const said = (sentences || segments(articleText)).map(x => articleText.slice(x.start, x.end)).filter(t => /국정|대통령/.test(t));
  if (said.some(t => SAMPLE_OF(t) === ownSample)) return false;
  // 표본 수 없이 쓰는 것은 더 조심한다: 등록 이름에 '사회 현안 등'이 붙은 조사(NBS 17399 — 국정 평가도 같은 조사에 있음)나
  // 결과표 제목을 제대로 못 읽은 경우(국정 평가 표를 못 알아봤을 수 있음)에는 쓰지 않는다.
  const titled = tables.filter(t => String(t.title || "").trim()).length;
  const bareOk = !/현안|이슈|등\s*\)/.test(name) && titled >= 2 && tables.length - titled <= 1;
  return said.some(t => {
    const n = SAMPLE_OF(t);
    return (n && n !== ownSample && n >= 100) || (!n && bareOk && /국정\s*(?:수행|운영)|직무\s*(?:수행|평가)|긍정\s*평가|부정\s*평가|(?:대통령|李)[^.%\d]{0,12}지지(?:율|도)/.test(t));
  });
}

// D1(2026-12-02 담당자 결정): 지난 시점의 값이나 다른 조사의 수치는 이번 PDF에 원래 없는 정보다.
// 화면에서 회색(직접 확인)과 다른 색으로 보이도록 표시만 붙인다. 판정(status)은 바꾸지 않고, 초록·빨강에는 붙이지 않는다.
function markOutsidePdf(finding) {
  if (finding.status === "충족·일치" || finding.status === "수치 불일치" || finding.status === "내용 불일치") return finding;
  // 다른 시점 단서가 있어도 이번 결과표에 칸이 있는 숫자(17388 '지난 10월 조사에서 … 호남은 긍정 42.4%' = 이번 7쪽 값)는 표시하지 않는다.
  // other_period("2023년 12월 조사에서는 50%")도 그때의 값이라 이번 PDF에 없다(2026-12-05 담당자: PDF에 없는 정보는 연보라).
  // 단 비교해 본 이번 칸 값과 정확히 같으면(17388 '지난 10월 조사에서 … 호남은 긍정 42.4%' = 이번 7쪽 값) PDF에 있는 정보라 붙이지 않는다.
  const sameAsCell = () => { const q = parseFloat(String(finding.article?.quote || "").replace(/,/g, "")), c = finding.periodCellValue ?? parseFloat(String(finding.expected ?? finding.pdf?.quote ?? "").replace(/,/g, "")); return Number.isFinite(q) && q === c; };
  const outside = finding.comparisonReason === "other_survey" || finding.changeKind === "prior" || (finding.comparisonReason === "other_period" && !sameAsCell());
  return outside ? { ...finding, outsidePdf: true } : finding;
}

// 다른 조사 구간의 숫자는 판정하지 않고, 어느 조사인지 불분명한 숫자는 초록·빨강으로 단정하지 않는다.
function inSurvey(finding, surveys) {
  if (!finding.article) return finding;
  const where = surveys.at(finding.article.start);
  if (where === "own") return { ...finding, scope: "own" };
  if (where === "other") {
    return { ...finding, scope: "other", status: NOT_COMPARABLE, pdf: null, comparisonReason: "other_survey",
      detail: "이 기사에 함께 나온 다른 조사의 수치입니다. 그 조사의 PDF가 있으면 해당 조사 탭에서 확인하세요." };
  }
  // 함께 검토한 다른 조사 PDF의 값으로 가른다(2026-12-22 담당자 결정 '나'). 다른 조사가 모두 결과표를 가졌을 때만(surveys.siblingPercents).
  //  · 이번 조사 칸과 맞고(초록) 다른 조사 PDF 어디에도 그 값이 없으면 → 이번 조사 값으로 보고 초록 유지
  //  · 이번 조사 PDF에는 그 값이 없고 다른 조사 PDF에만 있으면 → 다른 조사의 수치(연보라). 빨강도 여기서 풀린다.
  // 기사에 함께 나온, 검토하지 않은 조사(갤럽 등)는 아래 scope.multi 단계가 따로 막는다.
  const value = /%$/.test(finding.article.quote || "") ? parseFloat(finding.article.quote) : NaN;
  const sib = Number.isFinite(value) && surveys.siblingPercents;
  if (sib && finding.status === "충족·일치" && !sib.has(value)) {
    return { ...finding, scope: "own", siblingChecked: true,
      detail: `${finding.detail} 어느 조사 문장인지는 분명하지 않지만, 함께 검토한 다른 조사 PDF에는 이 값이 없어 이번 조사 값으로 보았습니다.` };
  }
  // 칸을 못 정한 회색과 빨강만(어림값 "30% 아래로"·"50%를 넘어선", 지난 시점 값은 칸 값이 아니라서 보지 않는다).
  const cellLike = finding.status === "수치 불일치" || (finding.status === "추가 확인 필요" && !finding.outsidePdf
    && /^(?:unresolved_cell|ambiguous_cell|ambiguous_group_list|ambiguous_question|unresolved_response|cell_location_unverified|cell_connection_uncertain)$/.test(finding.comparisonReason || ""));
  if (sib && cellLike && sib.has(value) && !surveys.ownPercents.has(value)) {
    return { ...finding, scope: "other", status: NOT_COMPARABLE, pdf: null, comparisonReason: "other_survey", siblingChecked: true,
      detail: `이번 조사 PDF에는 ${finding.article.quote} 값이 없고, 함께 검토한 다른 조사(${[...new Set(sib.get(value))].join("·")}) PDF에 있는 값입니다. 그 조사 탭에서 확인하세요.` };
  }
  if (finding.status === "수치 불일치" || finding.status === "충족·일치") {
    return { ...finding, scope: "unclear", status: "추가 확인 필요", comparisonReason: "poll_scope_uncertain",
      detail: `${finding.detail} — 어느 조사의 수치인지 분명하지 않아 단정하지 않습니다.` };
  }
  return { ...finding, scope: "unclear" };
}

// 결과통계표(_3)를 받지 못한 검토(2026-11-23): 등록현황으로 대조한 수치는 그대로 두고,
// 결과표가 있어야 알 수 있는 수치는 맞다·틀리다를 말하지 않고 이유를 적어 회색으로 둔다.
const KEEP_WITHOUT_STATISTICS = new Set(["approximate_expression", "registration_value_unavailable"]);
function withoutStatistics(finding) {
  if (finding.status !== "추가 확인 필요" || finding.registrationField || KEEP_WITHOUT_STATISTICS.has(finding.comparisonReason)) return finding;
  return { ...finding, pdf: null, comparisonReason: "statistics_unavailable",
    detail: "결과통계표(_3)가 없어 이 수치는 자동으로 대조하지 못했습니다. 결과표를 확보하면 다시 검토하거나 직접 확인하세요." };
}

// ---------------------------------------------------------------- 조사일자

// ref: {year, month} — '이달'이 가리키는 달(등록 조사일의 마지막 달). 주면 "지난달 30일부터 이달 4일까지"를 실제 날짜로 펼친다.
function datesFrom(text, ref = null) {
  const entries = new Map();
  const add = (year, month, day) => {
    if (day >= 1 && day <= 31 && (month === null || (month >= 1 && month <= 12))) {
      entries.set([year, month, day].join("/"), { year, month, day });
    }
  };
  for (const m of text.matchAll(/(20\d{2})-(\d{1,2})-(\d{1,2})/g)) add(Number(m[1]), Number(m[2]), Number(m[3]));
  const iso = entries.size > 0;
  if (!iso && ref?.month) {
    // "지난달 30일부터 이달 4일까지"(2026-12-13 QA, 아시아경제 17393): 달 숫자 없이 '지난달·이달'로 달을 넘는 기간.
    text = text.replace(/(?:지난\s*달|전월)\s*(\d{1,2})\s*일\s*(?:부터|에서|[~～∼〜\-–])\s*(?:이달|이번\s*달|금월)\s*(\d{1,2})\s*일/g, (full, startDay, endDay) => {
      const year = ref.year || 2000;
      const start = Date.UTC(year, ref.month - 2, Number(startDay)), end = Date.UTC(year, ref.month - 1, Number(endDay));
      if (end >= start && end - start <= 62 * 86400000) {
        for (let time = start; time <= end; time += 86400000) { const date = new Date(time); add(null, date.getUTCMonth() + 1, date.getUTCDate()); }
      }
      return " ".repeat(full.length);
    });
  }
  if (!iso) {
    const range = /(?:(20\d{2})\s*년\s*)?(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*(?:일?\s*[~～∼〜\-–]|일\s*(?:부터|에서))\s*(?:(20\d{2})\s*년\s*)?(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일/g;
    const rest = text.replace(range, (full, startYear, startMonth, startDay, endYear, endMonth, endDay) => {
      const first = Number(startDay), last = Number(endDay);
      const month = Number(startMonth || endMonth) || null;
      const lastMonth = Number(endMonth) || month;
      if (month === null) {
        add(null, null, first);
        for (let day = first + 1; day <= last; day++) add(null, null, day);
        add(null, null, last);
      } else {
        const year = Number(startYear || endYear) || 2000;
        const lastYear = Number(endYear) || year + (lastMonth < month ? 1 : 0);
        const start = Date.UTC(year, month - 1, first), end = Date.UTC(lastYear, lastMonth - 1, last);
        if (end >= start && end - start <= 366 * 86400000) {
          for (let time = start; time <= end; time += 86400000) {
            const date = new Date(time);
            add(startYear || endYear ? date.getUTCFullYear() : null, date.getUTCMonth() + 1, date.getUTCDate());
          }
        }
      }
      return " ".repeat(full.length);
    });
    // "11월 29일과 30일"·"29·30일": 나열한 날마다 앞의 연·월을 그대로 붙인다(2026-12-03 17387).
    const listed = rest.replace(/(?:(20\d{2})\s*년\s*)?(?:(\d{1,2})\s*월\s*)?(\d{1,2})((?:\s*일?\s*(?:과|와|및|,|·|ㆍ)\s*\d{1,2})+)\s*일(?![수시])/g,
      (full, year, month, first, more) => {
        for (const day of [first, ...more.match(/\d{1,2}/g)]) add(Number(year) || null, Number(month) || null, Number(day));
        return " ".repeat(full.length);
      });
    for (const m of listed.matchAll(/(?:(20\d{2})\s*년\s*)?(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일(?![수시])/g)) {
      add(Number(m[1]) || null, Number(m[2]) || null, Number(m[3]));
    }
  }
  const dates = [...entries.values()];
  return { dates, days: new Set(dates.map(d => d.day)) };
}
const sorted = set => [...set].sort((a, b) => a - b);
function dateLabel({ dates }) {
  const groups = new Map();
  for (const { year, month, day } of dates) {
    const prefix = (year ? year + "년 " : "") + (month ? month + "월 " : "");
    if (!groups.has(prefix)) groups.set(prefix, new Set());
    groups.get(prefix).add(day);
  }
  return [...groups].map(([prefix, days]) => prefix + sorted(days).join("·") + "일").join(", ");
}

// 기사의 조사일자 표현과 등록현황 "조사일시"를 비교한다. 비교할 수 없으면 null.
// 연·월은 기사에 적힌 경우에만 비교한다("지난 16~17일"처럼 일만 쓴 기사는 일만 비교).
// 2026-11-21 외부 검토 지적: 이전에는 연도를 비교하지 않아 기사 2025년 11월 13일이 등록 2026-11-13과 "일치"였다.
function registeredDates(pdfs) {
  const text = registrationText(pdfs);
  const at = text.indexOf("조사일시");
  let region = text;
  if (at >= 0) {
    const from = Math.max(text.lastIndexOf("조사지역", at), at - 90, 0);
    const to = text.indexOf("조사일수", at);
    region = text.slice(from, to > at ? to : at + 120);
  }
  return datesFrom(region);
}

// ---------------------------------------------------------------- 합계 숫자(2026-12-02)
// "적임자가 없거나 잘 모르겠다는 응답이 … 47.8%"(2026-12-22 한길리서치 17419)도 두 응답을 합친 값이다.
// "'없다'·'모른다'거나 무응답한 비율은 34%"(2026-12-30 연합인포맥스 17424: 없다 33+모름/무응답 1)처럼 '모른다거나'·'없다거나'도 같다.
// "'태도 유보'(없다+모름 또는 무응답)는 34%"(2026-12-30 중앙일보 17424): 이름을 '+'로 이은 것도 합한 값이다.
const SUM_CUE = /[가-힣]\s*\+\s*[가-힣]|합계|합친|합하면|합한|합산|더하면|더한|(?:없|모르|모른|없는)(?:다)?\s*[’'"”]?\s*(?:거나|이거나)/;
// 칸 이름이 문장에 나왔는지: 이름 형태(columnForms)가 그대로 있거나, 끝의 '음·함'을 뗀 이름 글자가 순서대로 다 있으면("적합후보없" ⊂ "적합한후보가없다").
function mentionedIn(compactText, label) {
  // 한길리서치 질문 표의 칸 이름 "없다%"·"잘모름%"(2026-12-22 17419)처럼 끝에 붙은 '%'는 뗀다.
  const name = String(label || "").replace(/[\s★()]/g, "").replace(/%+$/, "");
  if (name.length < 2) return false;
  if (columnForms(name).some(form => form.length >= 2 && compactText.includes(form))) return true;
  const core = name.replace(/[음함]$/, "");
  if (core.length < 3) return false;
  let at = 0;
  for (const ch of core) { at = compactText.indexOf(ch, at); if (at < 0) return false; at++; }
  return true;
}
// 동률 문장: 문장에 이름이 나온 집단 줄(전체 아님) 가운데, 기사 값과 같은 칸이 정확히 두 개인 표·줄이 하나뿐이면 그 두 칸.
function tiedCells(tables, before, value) {
  const text = squeeze(before);
  const hits = [];
  for (const table of tables) {
    const byRow = new Map();
    for (const c of table.cells) if (c.unit === "%" && !TOTAL_ROW_LABELS.includes(c.row) && !c.partylessSum) {
      if (!byRow.has(c.row)) byRow.set(c.row, []);
      byRow.get(c.row).push(c);
    }
    for (const [row, cells] of byRow) {
      if (![...rowForms(squeeze(String(row).replace(/#\d+$/, ""))).forms].some(f => f.length >= 2 && text.includes(f))) continue;
      const same = cells.filter(c => c.value === value && !/사례수|조사완료|가중|없음|모름|무응답|기타|무당/.test(squeeze(c.column_label || c.column)));
      const seen = new Set(same.map(c => squeeze(c.column_label || c.column)));
      if (same.length === 2 && seen.size === 2) hits.push({ table, cells: same });
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

// 합계 칸 묶음(2026-12-17 고침): 바로 앞 숫자 뒤부터 이 숫자까지 나온 이름만 보고, 그 이름 칸을 모두 더한 값이 같을 때만 쓴다.
// 예전에는 문장에 나온 이름 중 아무 2~5개 묶음이나 더해 보아, "범야권 4인(한동훈·오세훈·장동혁·이준석) 합계는 23%로, 범여권 4인
// (조국·김민석·강훈식·정청래) 합계인 13%"의 13%를 오세훈+김민석+정청래(8+4+1)로 맞췄다(갤럽 17392, 값은 같지만 칸이 틀림).
function sumOfMentioned(tables, before, value, decimals) {
  // "양당 지지율 합계는 같은 기간 73.2%에서 68.5%, 65.5%로"처럼 이어 쓴 숫자는 맨 앞 숫자 앞의 이름을 이어받는다.
  const found = [...before.matchAll(/\d(?:[\d.,]*\d)?\s*(?:%p|%포인트|%|명|퍼센트)/g)];
  let pos = before.length, k = found.length - 1;
  while (k >= 0 && /^\s*(?:에서|,|·|→|->)?\s*$/.test(before.slice(found[k].index + found[k][0].length, pos))) { pos = found[k].index; k--; }
  const near = before.slice(k >= 0 ? found[k].index + found[k][0].length : 0, pos).replace(/\s+/g, "");
  // 바로 앞에 이름이 둘 미만이면("민주당 30%, 국민의힘 20%로 합계 50%") 문장 앞부분 전체의 이름을 모두 더한다(묶음 고르기 없음).
  // 넓혀 볼 때는 이름이 그대로 나온 칸만 센다(글자 순서 짐작 없음: "장래 … 동 … 혁"을 '장동혁'으로 보지 않게, 갤럽 17392 '훈훈석 합계 19%').
  // "적임자가 없거나 잘 모르겠다는 응답이 … 47.8%"(2026-12-22 한길리서치 17419): 이름이 '없다·잘모름'처럼 짧아 글자로 못 찾는다.
  // 숫자 바로 앞에 '없거나 … 모르'가 있으면 전체 줄의 '없…' 칸 하나 + '모름·모르…' 칸 하나만 더해 본다(표마다 그런 칸이 하나씩일 때만).
  if (/없(?:다|고)?거나/.test(near) && /모르/.test(near)) {
    const places = decimals ?? 1;
    for (const table of tables) {
      const total = table.cells.filter(c => TOTAL_ROW_LABELS.includes(c.row) && c.unit === "%" && !c.partylessSum);
      const col = c => squeeze(c.column_label || c.column).replace(/%+$/, "");
      const none = [...new Map(total.filter(c => /없(?:다|음)$/.test(col(c))).map(c => [col(c), c])).values()];
      const unsure = [...new Map(total.filter(c => /^(?:잘)?모름|모르겠/.test(col(c))).map(c => [col(c), c])).values()];
      if (none.length !== 1 || unsure.length !== 1) continue;
      const sum = none[0].value + unsure[0].value;
      if (Number(sum.toFixed(places)) === Number(value.toFixed(places))) return { table, cells: [none[0], unsure[0]], sum };
    }
  }
  for (const [text, strict] of [[near, false], [before.replace(/\s+/g, ""), true]]) {
    const hit = sumOfNames(tables, text, value, decimals, strict);
    if (hit) return hit;
    if (hit === null) return null; // 이름이 둘 이상 나왔는데 합이 다르면 더 넓혀 보지 않는다
  }
  return null;
}
function sumOfNames(tables, text, value, decimals, strict = false) {
  const places = decimals ?? 1;
  let namedTwo = false;
  for (const table of tables) {
    const seen = new Set();
    const named = table.cells.filter(c => TOTAL_ROW_LABELS.includes(c.row) && c.unit === "%" && !c.partylessSum
      && !seen.has(c.column) && seen.add(c.column) && mentionedIn(text, c.column_label || c.column));
    // "조국혁신당"의 '혁신당'처럼 다른 칸의 더 긴 이름 안에만 나온 이름(개혁신당)은 뺀다.
    const spans = c => columnForms(String(c.column_label || c.column).replace(/[\s★()]/g, "")).filter(f => f.length >= 2)
      .flatMap(f => { const out = []; for (let i = text.indexOf(f); i >= 0; i = text.indexOf(f, i + 1)) out.push([i, i + f.length]); return out; });
    const cells = named.filter(c => { const own = spans(c); if (!own.length) return !strict;
      const others = named.filter(o => o !== c).flatMap(spans);
      return own.some(([a, b]) => !others.some(([x, y]) => x <= a && b <= y && y - x > b - a)); });
    if (cells.length < 2 || cells.length > 5) continue;
    namedTwo = true;
    const sum = cells.reduce((a, c) => a + c.value, 0);
    if (Number(sum.toFixed(places)) === Number(value.toFixed(places))) return { table, cells, sum };
  }
  return namedTwo ? null : undefined;
}

// ---------------------------------------------------------------- 월별 추이 줄(2026-12-02 리서치뷰 17388)
// 결과표 줄 이름 "2026년 10월(11/07~08)": 이름의 달(10월)과 실제 조사 날짜(11월 7~8일)가 다를 수 있다.
const PERIOD_ROW = /^(20\d{2})\s*년\s*(\d{1,2})\s*월(?:\s*\(\s*(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*[~～∼〜\-–]\s*(?:(\d{1,2})\s*\/\s*)?(\d{1,2}))?\s*\))?/;
export function periodOfRow(label) {
  const m = String(label || "").match(PERIOD_ROW);
  if (!m) return null;
  const labelMonth = Number(m[2]), month = m[3] ? Number(m[3]) : labelMonth;
  const first = m[4] ? Number(m[4]) : null;
  return { year: Number(m[1]), labelMonth, month, lastMonth: m[5] ? Number(m[5]) : month, first, last: m[6] ? Number(m[6]) : first };
}
const rowDays = row => row.first === null ? null : row.lastMonth === row.month ? [row.first, row.last] : [row.first, 31];
function isCurrentPeriod(row, own) {
  if (!row) return false;
  return own.dates.some(d => d.month && (!d.year || d.year === row.year) && (row.first === null
    ? d.month === row.labelMonth
    : (d.month === row.month && d.day >= rowDays(row)[0] && d.day <= rowDays(row)[1]) || (row.lastMonth !== row.month && d.month === row.lastMonth && d.day <= row.last)));
}
const PART_DAYS = { 초: [1, 10], 초순: [1, 10], 중: [11, 20], 중순: [11, 20], 말: [21, 31], 하순: [21, 31] };
// 숫자 바로 앞(사이에 숫자·마침표 없이 8글자 이내)의 시점. "대비·보다"가 끼면 지난 시점과 비교한 이번 값이라 시점으로 보지 않는다.
// "2024년 12월 10~12일 탄핵 찬성 75%"(2026-12-18 연합인포맥스 갤럽 17414)처럼 달 뒤에 날짜·날짜 범위가 붙어도 시점으로 읽는다.
const MONTH_NEAR = /(?:(20\d{2})\s*년\s*|(올해|지난해|작년)\s*)?(?:지난\s*)?(\d{1,2})\s*월\s*(초순|중순|하순|초|중|말)?(?:\s*(\d{1,2})\s*일?\s*(?:[~∼～\-–]\s*(\d{1,2}))?\s*일)?([^.%\d]{0,8})$/;
// "한달 전 조사에서는 찬성 35%"(2026-12-18 폴리뉴스 17414)·"(11월20일 당론 뒤) 나흘 후 조사에서 반대 42%"(시사저널)도 지난 조사다.
const RELATIVE_NEAR = /(지난\s*달|전월|전달|직전\s*조사|지난\s*조사|직전|(?:한|두|세|네|\d+)\s*(?:달|개월|주|주일|해)\s*전\s*(?:(?:의\s*)?조사|에는|엔|만\s*해도)?|(?:일주일|보름)\s*전\s*(?:(?:의\s*)?조사|에는|엔|만\s*해도)?|(?:하루|이틀|사흘|나흘|닷새|엿새|\d+\s*일)\s*(?:후|뒤)\s*(?:의\s*)?조사)\s*(초순|중순|하순|초|중|말)?([^.%\d]{0,8})$/;
// "전주(42.1%)"·"지난주 35%"·"전주 41.7%에서"(2026-12-22 담당자 결정: 지난주 값은 연보라). '전주'는 지명(전북 전주)과 겹쳐
// 숫자 바로 앞에 괄호·'에는·엔·는·은' 정도만 낄 때만 본다("전주보다·전주 대비"는 지난주와 견준 이번 값이라 아니다).
const WEEK_NEAR = /(?:^|[^가-힣])(전주|지난\s*주)\s*(?:\(|에는|엔|에|는|은)?\s*$/;
// "지난주 긍정평가 48.9%, 부정평가 48.8%"(2026-12-22 담당자 17412 중앙신문)처럼 '지난주'와 숫자 사이에 짧은 이름이 껴도 지난 시점이다('전주'는 지명과 겹쳐 빼고).
const LAST_WEEK_NEAR = /(?:^|[^가-힣])(지난\s*주)\s*(?:조사|에는|엔|에|는|은)?([^.%\d]{1,8})$/;
const NOT_PERIOD_GAP = /대비|보다|비해|비교|이후|부터/;
// 주차 시점(2026-12-24 AI 맥락 점검: "6월 4주 조사에서 민주당은 41%"·"12월 1주(40%)"·"지난 12월 2주 차 조사에서 35%"가 회색).
// 달 이름이 있는 주차만 본다. 이번 조사 주보다 앞선 주일 때만 지난 시점이고(날짜로 계산), 이번 조사 주면 이번 값이다.
const WEEK_OF_MONTH_NEAR = /(?:(20\d{2})\s*년\s*)?(?:지난\s*)?(\d{1,2})\s*월\s*(?:(\d)\s*주|(첫째|첫|둘째|셋째|넷째|다섯째)\s*주)\s*(?:차)?([^.%\d]{0,14})$/;
// "11월 4주차 41%에서 12월 1주차 40%, 2주차 35%"처럼 달을 생략한 주차는 같은 글(숫자 앞) 안의 가장 가까운 달 이름을 쓴다.
const BARE_WEEK_NEAR = /(?:^|[\s,·(])(\d|첫째|첫|둘째|셋째|넷째|다섯째)\s*주\s*(?:차)?([^.%\d]{0,6})$/;
// "전주(민주당 34%·국민의힘 30%)": 괄호 안에 짧은 이름이 낀 지난주 값('전주'는 지명과 겹쳐 괄호가 바로 붙을 때만).
const WEEK_PAREN_NAME = /(?:^|[^가-힣])(전주|지난\s*주)\s*\(\s*[가-힣]{1,8}\s*$/;
function weekOfMonth(year, month, day) {
  const offset = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const byFirst = Math.ceil((day + offset) / 7);
  return [byFirst, offset <= 3 ? byFirst : byFirst - 1];
}
// 기사 속 주차가 이번 조사 주보다 앞서면 true, 이번 조사 주면 false, 못 정하면 null.
function weekIsPast(year, month, week, own) {
  const dates = (own?.dates || []).filter(d => d.month && d.day && d.year && d.year > 2000);
  if (!dates.length || !(month >= 1 && month <= 12) || !(week >= 1 && week <= 5)) return null;
  if (dates.some(d => d.month === month && (!year || d.year === year) && weekOfMonth(d.year, month, d.day).includes(week))) return false;
  const first = dates.reduce((a, d) => (d.year * 10000 + d.month * 100 + d.day < a.year * 10000 + a.month * 100 + a.day ? d : a));
  if (year) return year * 100 + month < first.year * 100 + first.month || (year === first.year && month === first.month && week < Math.min(...weekOfMonth(first.year, month, first.day))) ? true : null;
  const back = (first.month - month + 12) % 12;
  if (back > 0 && back <= 11) return true;
  return week < Math.min(...weekOfMonth(first.year, month, first.day)) ? true : null;
}
function weekPeriod(before, own) {
  const m = before.match(WEEK_OF_MONTH_NEAR);
  let year = null, month = null, week = null, gap = "", label = "";
  if (m) { year = m[1] ? Number(m[1]) : null; month = Number(m[2]); week = m[3] ? Number(m[3]) : WEEK_ORDINAL[m[4]]; gap = m[5]; label = m[0].slice(0, m[0].length - m[5].length).trim(); }
  else {
    const b = before.match(BARE_WEEK_NEAR);
    if (!b) return null;
    const head = before.slice(0, b.index + 1);
    const months = [...head.matchAll(/(\d{1,2})\s*월/g)];
    if (!months.length) return null;
    month = Number(months.at(-1)[1]); week = /^\d$/.test(b[1]) ? Number(b[1]) : WEEK_ORDINAL[b[1]]; gap = b[2]; label = `${month}월 ${week}주`;
  }
  if (NOT_PERIOD_GAP.test(gap) || /이번|현재|금주|올해/.test(gap)) return null;
  const past = weekIsPast(year, month, week, own);
  if (past === null) return null;
  // week: 주차 시점은 월별 줄과 맞추지 않는다(periodRowFor). 지난 주차면 결과표에 그 값이 없으니 '다른 시점'(연보라)이 된다.
  return past ? { current: false, relative: null, week, year, month, sameAsNow: false, part: null, label } : { current: true, relative: null, week, year, month, sameAsNow: false, part: null, label };
}
// "직전 조사와 같은 50%"는 이번 값이 지난번과 같다는 말이다(2026-12-04 연합인포맥스). 월별 줄이 있는 표는 지난 줄과, 없는 표는 이번 값으로 비교한다.
const SAME_AS_BEFORE = /같은|동일한|똑같은/;
export function articlePeriod(before, own, { weeks = true } = {}) {
  const ownMonth = own?.dates?.find(d => d.month);
  if (!ownMonth) return null;
  const relative = before.match(RELATIVE_NEAR);
  // "2주 전(180차 조사) 찬성 45.7%"(2026-12-22 담당자 17418 디지털타임스): 숫자 없는 괄호 설명은 떼고 본다.
  if (!relative && !before.match(WEEK_NEAR) && /\([^()%]*\)[^()]*$/.test(before)) {
    const bare = before.replace(/\([^()%]*\)/g, " ");
    if (bare.match(RELATIVE_NEAR)) return articlePeriod(bare, own);
  }
  const week = before.match(WEEK_NEAR) || (() => { const m = before.match(LAST_WEEK_NEAR); return m && !NOT_PERIOD_GAP.test(m[2]) && !SAME_AS_BEFORE.test(m[2]) && !/이번|현재|이어|최근|[와과]\s*$/.test(m[2]) ? m : null; })();
  if (week) return { current: false, relative: "previous", sameAsNow: false, part: null, label: week[1] };
  const paren = before.match(WEEK_PAREN_NAME);
  if (paren) return { current: false, relative: "previous", sameAsNow: false, part: null, label: paren[1] };
  const weekly = weeks ? weekPeriod(before, own) : null;
  if (weekly) return weekly;
  if (relative && !NOT_PERIOD_GAP.test(relative[3])) return { current: false, relative: "previous", sameAsNow: SAME_AS_BEFORE.test(relative[3]), part: relative[2] || null, label: `${relative[1]}${relative[2] ? ` ${relative[2]}` : ""}` };
  const m = before.match(MONTH_NEAR);
  if (!m || NOT_PERIOD_GAP.test(m[7])) return null;
  const month = Number(m[3]);
  if (month < 1 || month > 12) return null;
  const year = m[1] ? Number(m[1]) : m[2] === "올해" ? ownMonth.year : m[2] ? ownMonth.year && ownMonth.year - 1 : null;
  const part = m[4] || null;
  const [from, to] = m[5] ? [Number(m[5]), Number(m[6] || m[5])] : part ? PART_DAYS[part] : [1, 31];
  const current = own.dates.some(d => d.month === month && (!year || !d.year || d.year === year) && d.day >= from && d.day <= to);
  return { current, year, month, part, label: m[0].slice(0, m[0].length - m[7].length).trim() };
}
// 그림·표에 적힌 시점 이름("8월", "11월 초", "11월 말")을 결과표 월별 줄 이름으로 바꾼다(2026-12-02 이데일리 그림). 못 정하면 null.
// table.cells의 row(행 키)와 row_label을 쓴다. 이번 조사 시점이면 이번 조사 월별 줄.
// 그림·추이표의 주차 이름("11월 4주", "11월 넷째 주")이 이번 조사 기간인지(2026-12-05 뉴스1·시사위크 리얼미터 그림).
// 주 계산은 언론사마다 달라 두 가지를 모두 받는다: 1일이 든 주를 1주로(월요일 시작), 목요일이 든 달 기준(1일이 금~일이면 다음 주가 1주).
const WEEK_ORDINAL = { 첫: 1, 첫째: 1, 둘째: 2, 셋째: 3, 넷째: 4, 다섯째: 5 };
export function isCurrentWeek(label, pdfs) {
  // 월별 추이 그림의 이번 조사 달("11월", "2026년 11월"): 이름이 달 하나뿐이고 조사일이 모두 그 달일 때만.
  // 괄호는 '최근·말·하순'이거나 이번 조사 날짜("11월(11/28~30)")일 때만 뗀다(가로축에 '11월'이 두 번 있는 추이 그림, 2026-12-05 톱스타).
  let name = String(label || "").replace(/\s+/g, "");
  const paren = name.match(/^(.+?)\((.+)\)$/);
  if (paren) {
    const day = paren[2].match(/^(\d{1,2})\/(\d{1,2})/);
    const ok = /^(?:최근|말|하순|이번|금번)$/.test(paren[2])
      || (day && registeredDates(pdfs).dates.some(d => d.month === Number(day[1]) && d.day === Number(day[2])));
    if (!ok) return false;
    name = paren[1];
  }
  const only = name.match(/^(?:(20\d{2})년)?(\d{1,2})월$/);
  if (only) {
    const dates = registeredDates(pdfs).dates.filter(d => d.month);
    return dates.length > 0 && dates.every(d => d.month === Number(only[2]) && (!only[1] || !d.year || d.year === Number(only[1])));
  }
  const m = name.match(/(\d{1,2})\s*월\s*(?:(\d)\s*(?:주|째\s*주)|(첫째|첫|둘째|셋째|넷째|다섯째)\s*주)/);
  if (!m) return false;
  const month = Number(m[1]), week = m[2] ? Number(m[2]) : WEEK_ORDINAL[m[3]];
  return registeredDates(pdfs).dates.some(d => {
    if (d.month !== month || !d.year || d.year < 2001) return false;
    const offset = (new Date(d.year, month - 1, 1).getDay() + 6) % 7; // 1일의 요일(월=0)
    const byFirst = Math.ceil((d.day + offset) / 7);
    const byThursday = offset <= 3 ? byFirst : byFirst - 1;
    return week === byFirst || week === byThursday;
  });
}
// 그림·추이표의 시점 이름("8월", "8월 2주", "2026년 9월", "10월 (11/7~8)")이 이번 조사보다 앞선 시점인지(2026-12-06 그림 지난 시점 연보라).
// 연도가 없으면 1년 안쪽의 앞 달로 본다. 같은 달은 주차가 이번 조사 주보다 앞설 때만. 시점 이름이 없거나 못 정하면 false.
export function isPastPoint(label, pdfs) {
  const name = String(label || "").replace(/\s+/g, "");
  const m = name.match(/(?:(20\d{2})년)?(\d{1,2})월(?:(\d)(?:주|째주)|(첫째|첫|둘째|셋째|넷째|다섯째)주)?/);
  if (!m || isCurrentWeek(label, pdfs)) return false;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return false;
  const dates = registeredDates(pdfs).dates.filter(d => d.month && d.day);
  if (!dates.length) return false;
  const first = dates.reduce((a, d) => ((d.year || 0) * 10000 + d.month * 100 + d.day < (a.year || 0) * 10000 + a.month * 100 + a.day ? d : a));
  if (m[1] && first.year) return Number(m[1]) * 100 + month < first.year * 100 + first.month;
  const back = (first.month - month + 12) % 12;
  if (back > 0) return true;
  const week = m[3] ? Number(m[3]) : WEEK_ORDINAL[m[4]];
  if (!week || !first.year) return false;
  const offset = (new Date(first.year, month - 1, 1).getDay() + 6) % 7;
  const byFirst = Math.ceil((first.day + offset) / 7), byThursday = offset <= 3 ? byFirst : byFirst - 1;
  return week < Math.min(byFirst, byThursday);
}
export function periodRowName(table, label, pdfs) {
  const own = registeredDates(pdfs);
  const period = articlePeriod(String(label || "").trim(), own, { weeks: false });
  if (!period) return null;
  if (!period.current) return periodRowFor(table, period, own);
  const current = [...new Set(table.cells.filter(c => isCurrentPeriod(periodOfRow(c.row_label || c.row), own)).map(c => c.row))];
  return current.length === 1 ? current[0] : null;
}
// 기사 시점에 맞는 월별 줄의 행 키. 연도가 없으면 이번 조사 줄보다 앞선 줄 중 가장 최근 것. 못 정하면 null.
export function periodRowFor(table, period, own) {
  const rows = [];
  for (const c of table.cells) {
    const p = periodOfRow(c.row_label || c.row);
    if (p && !rows.some(r => r.key === c.row)) rows.push({ key: c.row, ...p, current: isCurrentPeriod(p, own) });
  }
  if (!rows.length || period.week) return null;
  const order = r => r.year * 10000 + (r.first === null ? r.labelMonth * 100 : r.month * 100 + r.first);
  rows.sort((a, b) => order(a) - order(b));
  const now = rows.findIndex(r => r.current);
  const earlier = now >= 0 ? rows.slice(0, now) : rows;
  if (period.relative) return now > 0 ? rows[now - 1].key : null;
  const fits = r => (!period.year || r.year === period.year) && (period.part
    ? r.first !== null && r.month === period.month && rowDays(r)[0] >= PART_DAYS[period.part][0] && rowDays(r)[0] <= PART_DAYS[period.part][1]
    : r.labelMonth === period.month);
  const found = earlier.filter(fits);
  return found.length ? found.at(-1).key : null;
}

// "2024년 12월 조사에서 57%", "지난해 12월 조사에선 71%"처럼 숫자 바로 앞(같은 문장, 사이에 다른 % 수치 없음)에 이번 조사와
// 다른 연·월의 조사가 적혀 있으면 그 시점의 값이다(2026-11-27). 이번 조사 칸과 같아도 초록으로 쓰지 않는다. 다르지 않거나 모르면 null.
const PERIOD_BEFORE = /(?:(20\d{2})\s*년\s*|(올해|지난해|작년)\s*)?(\d{1,2})\s*월(?:\s*\d{1,2}\s*(?:[~～∼〜\-–]\s*\d{1,2}\s*)?일)?[^.%\d]{0,10}조사/g;
// 2026-11-29 아이뉴스24: "지난 10월 3주 39%를 기록한 뒤"처럼 '조사'라는 말 없이 숫자 바로 앞에 'N월 N주'만 적힌 경우.
// 조사 기간의 어느 날짜와도 달이 다를 때만 다른 시점으로 본다(11월 30일~12월 2일 조사의 '12월 1주'는 이번 조사).
const WEEK_BEFORE = /(?:(20\d{2})\s*년\s*)?(\d{1,2})\s*월\s*(\d)\s*주\s*(?:차)?[^.%\d]{0,6}$/;
export function otherPeriodBefore(text, registered, { list = false } = {}) {
  const own = registered.dates.find(d => d.month);
  if (!own) return null;
  const week = text.match(WEEK_BEFORE);
  if (week) {
    const month = Number(week[2]), year = week[1] ? Number(week[1]) : null;
    const sameTime = registered.dates.some(d => d.month === month && (!year || !d.year || d.year === year));
    if (!sameTime) return `${year ? `${year}년 ` : ""}${month}월 ${week[3]}주`;
  }
  const found = [...text.matchAll(PERIOD_BEFORE)].at(-1);
  if (!found) return null;
  const rest = text.slice(found.index + found[0].length);
  // list: "10월 조사의 민주당 지지층에서는 김 대표가 20.4%, 조 원장이 10.3%"(2026-12-08 위키트리)처럼 시점 뒤 숫자들이
  // 쉼표·가운뎃점으로만 나열됐으면 같은 시점이다. '이번·현재'·증감(%p)·'에서 …로'가 끼면 끊는다.
  if (/\d\s*%/.test(rest)) {
    if (!list || /%\s*p|포인트|이번|현재|최근|금번|반면|하지만|그러나|대비|보다|비해/.test(rest)) return null;
    const gaps = rest.split(/\d+(?:\.\d+)?\s*%/).slice(1);
    if (!gaps.every(g => /^\s*(?:,|·|ㆍ)[^.%\d]{0,16}$/.test(g))) return null;
  }
  const month = Number(found[3]);
  const year = found[1] ? Number(found[1]) : found[2] === "올해" ? own.year : found[2] ? own.year && own.year - 1 : null;
  const otherYear = year && own.year && year !== own.year;
  return otherYear || month !== own.month ? found[0].replace(/\s+/g, " ").trim() : null;
}

export function compareSurveyDate(articleQuote, pdfs) {
  const registered = registeredDates(pdfs);
  const last = registered.dates.filter(d => d.month).sort((a, b) => (a.year || 0) - (b.year || 0) || a.month - b.month).at(-1);
  const article = datesFrom(articleQuote, last ? { year: last.year, month: last.month } : null);
  if (!registered.days.size || !article.days.size) return null;
  const sameDays = [...article.days].every(d => registered.days.has(d)) && [...registered.days].every(d => article.days.has(d));
  const same = (a, b, fields) => fields.every(key => a[key] === null || b[key] === null || a[key] === b[key]);
  const sameCalendar = fields => article.dates.every(a => registered.dates.some(b => same(a, b, fields)))
    && registered.dates.every(b => article.dates.some(a => same(a, b, fields)));
  const sameYears = sameCalendar(["year"]), sameMonths = sameCalendar(["month"]);
  const sameDates = sameCalendar(["year", "month", "day"]);
  const reasons = [!sameYears && "연도", !sameMonths && "월", (!sameDays || (sameYears && sameMonths && !sameDates)) && "일"].filter(Boolean);
  return { ok: sameDates, reasons, registered: sorted(registered.days), article: sorted(article.days),
    articleLabel: dateLabel(article), registeredLabel: dateLabel(registered) };
}
