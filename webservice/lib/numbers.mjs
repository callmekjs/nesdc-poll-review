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
import { extractNumbersFromText } from "../../engine/rules.mjs";
import { ownPollNames, pollScope } from "./pollscope.mjs";

export const TOTAL_ROW_LABELS = ["전체", "합계", "계", "총계", "Total", "TOTAL"];
// 실무자 요청(2026-11-19): 반올림 오차는 무시, ±4 이상 차이만 빨강. 결과표 수치에만 적용한다.
export const ERROR_THRESHOLD = 4;

const SKIP_CHAR = /[\s·・ㆍ/]/;
const DASH_CHAR = /[～–—\-]/;

export function squeeze(value) {
  let out = "";
  for (const ch of String(value ?? "")) {
    if (SKIP_CHAR.test(ch)) continue;
    out += DASH_CHAR.test(ch) ? "~" : ch;
  }
  return out;
}

function compactMap(text) {
  let str = "";
  const map = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (SKIP_CHAR.test(ch)) continue;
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
    for (const b of p[0].matchAll(/[.!?](?=\s|$)/g)) {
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
  조국혁신당: ["혁신당", "조국당"],
  불신: ["신뢰하지않", "신뢰안함", "신뢰안해", "신뢰하지아니"],
  기타정당: ["기타당", "그외정당", "그밖의정당"],
};

function columnForms(column) {
  const base = column.replace(/\(.*?\)/g, "").replace(/[+]/g, "");
  const forms = new Set([column, base]);
  for (const alias of COLUMN_ALIASES[base] || []) forms.add(alias);
  // "더불어민주당"을 "민주당"으로 줄여 쓰는 것처럼 뒷부분(3글자 이상)만 쓰는 경우.
  if (base.length >= 4) for (let len = base.length - 1; len >= 3; len--) forms.add(base.slice(base.length - len));
  if (/없/.test(base)) ["없음", "없다", "지지정당이없", "지지하는정당이없", "지지정당없", "무당층"].forEach(f => forms.add(f));
  if (/모름|모르/.test(base)) ["모름", "모르겠다", "잘모름", "잘모르겠", "무응답"].forEach(f => forms.add(f));
  if (/평가$/.test(base) && base.length > 3) forms.add(base.replace(/평가$/, ""));
  // 평가 문항 보기: "매우잘함"·"매우잘하고있음" ↔ 기사 "'매우 잘하고 있다'"·"'매우 잘함'" (2026-11-21)
  const stem = base.match(/^(.*잘(?:못)?)(?:함|하고있음|하고있다|한다)$/)?.[1];
  if (stem && stem.length >= 2) for (const tail of ["함", "하고있", "한다"]) forms.add(stem + tail);
  return [...forms].filter(f => f.length >= 2);
}

// ---------------------------------------------------------------- 행(row) 표현

const REGION_NAMES = ["서울", "경기", "인천", "부산", "울산", "경남", "대구", "경북", "대전", "세종", "충청", "충북", "충남",
  "강원", "제주", "광주", "전남", "전북", "전라", "호남", "영남", "수도권", "경인", "전남광주", "광주전라", "광주전남"];
const REGION_PART_ALIASES = {
  전남광주: ["호남", "광주", "전남", "광주전남"], 광주전남: ["호남", "광주", "전남"], 광주: ["호남"], 전남: ["호남"],
  전북: ["호남"], 전라: ["호남"], 광주전라: ["호남"], 충북: ["충청"], 충남: ["충청"],
};

function regionForms(label) {
  const parts = String(label).split(/[\s/·ㆍ・,]+/).filter(Boolean);
  if (!parts.length || parts.length > 6 || !parts.every(p => REGION_NAMES.includes(p))) return null;
  const options = parts.map(p => [p, ...(REGION_PART_ALIASES[p] || [])]);
  const forms = new Set();
  const walk = (index, pieces) => {
    if (forms.size > 400) return;
    if (index === parts.length) {
      if (pieces.length) forms.add(pieces.join(""));
      return;
    }
    walk(index + 1, pieces); // 이 부분은 기사에서 생략
    for (const option of options[index]) walk(index + 1, pieces.at(-1) === option ? pieces : [...pieces, option]);
  };
  walk(0, []);
  return [...forms];
}

function rowForms(label) {
  const row = squeeze(label);
  const forms = new Set([row]);
  // 지지정당별 행 "더불어민주당"을 기사에서 "민주당 지지층"으로 쓰는 경우(2026-11-21)
  for (const alias of COLUMN_ALIASES[row] || []) forms.add(alias);
  let m;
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
  if ((m = row.match(/^(?:만)?(\d{2})(?:세|대)(이상|이후)$/))) {
    const n = Number(m[1]);
    [`${n}세이상`, `${n}대이상`, `${n}세이후`].forEach(f => forms.add(f));
    if (n % 10 === 0) forms.add(`${n}대`);
    return { forms, demographic: true };
  }
  if ((m = row.match(/^(\d{2})대$/))) { forms.add(`${m[1]}~${Number(m[1]) + 9}세`); return { forms, demographic: true }; }
  if ((m = row.match(/^(진보|중도|보수)(층|성향)?$/))) {
    [`${m[1]}층`, `${m[1]}성향`, `${m[1]}`].forEach(f => forms.add(f));
    return { forms, demographic: true };
  }
  const regions = regionForms(label);
  if (regions) { regions.forEach(f => forms.add(f)); return { forms, demographic: true }; }
  return { forms, demographic: false };
}

// 행 이름이 진짜 "~에서는/~은" 같은 하위집단 표현으로 쓰였는지(그냥 사람 이름·일반 명사가
// 아닌지) 뒤따르는 글자로 확인한다. 인구학적 행(성·연령·지역·이념)은 조사만 붙으면 되고,
// 그 외 행(지지 후보·국정평가 응답 등)은 "지지층/응답자" 같은 표현이 있어야 인정한다.
// 숫자가 바로 오는 경우("조국혁신당은 남성 8.4%, 여성 7.0%")도 인정한다(2026-11-21, 천지일보 3449773).
const DEMOGRAPHIC_TAIL = /^(?:지역|권역|권|연령층|연령대|세대|층|응답자|응답층|유권자)?(?:에서는|에서도|에서의|에선|에서|은|는|도|의|이|가|와|과|만|\(|~|,|:|대비|['"‘’“”]|\d)/;
const OTHER_TAIL = /^(?:지지층|지지자|응답자|응답층|평가층|평가자|이라고응답한|라고응답한|응답한)/;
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
    const collides = overlaps(row);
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
  rows.forEach(row => {
    const label = squeeze(rawLabels.get(row));
    if (/지지정당없|무당/.test(label)) ["무당층", "무당파", "지지정당이없는", "지지하는정당이없는", "지지정당이없다는", "지지정당이없다고", "지지정당없는"].forEach(f => add(f, row, "alias"));
    if (/^지지정당(?:모름|잘모름|무응답)$/.test(row)) ["지지정당을모른다는", "지지정당을모르는", "지지정당을잘모른다는"].forEach(f => add(f, row, "alias"));
    if (/^이념성향(?:모름|잘모름|무응답)$/.test(row)) {
      ["부동층", "이념성향모름", "성향모름"].forEach(f => add(f, row, "alias"));
    }
  });
  table.rowForms = [];
  for (const [form, map] of rowFormMap) if (map.size === 1) { const [[key, type]] = map; table.rowForms.push({ form, key, type }); }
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

function tableMentions(table, compact, labelForms) {
  let rows = [];
  for (const { form, key, type } of table.rowForms) {
    for (const start of findAll(compact, form)) {
      const tail = compact.slice(start + form.length, start + form.length + 12);
      const ok = type === "supporter" || (type === "demographic" || type === "alias" ? DEMOGRAPHIC_TAIL.test(tail) || OTHER_TAIL.test(tail) : OTHER_TAIL.test(tail));
      if (ok) rows.push({ start, end: start + form.length, key, form, type });
    }
  }
  rows = dropContained(rows).sort((a, b) => a.start - b.start);
  let columns = [];
  for (const { form, key } of table.columnForms) {
    for (const start of findAll(compact, form)) {
      const end = start + form.length;
      if (SUPPORTER_SUFFIXES.some(s => compact.startsWith(s, end))) continue; // "민주당 지지층"은 행
      // "신뢰하지 않는다"·"지지 안 해"는 '신뢰'·'지지' 칸이 아니라 그 반대(2026-11-21, 천지일보 3449950)
      if (/^(?:하지않|하지아니|안함|안해|안한|안하|않)/.test(compact.slice(end, end + 6))) continue;
      columns.push({ start, end, key, form });
    }
  }
  columns = dropContained(columns).filter(c => !rows.some(r => r.start <= c.start && r.end >= c.end)).sort((a, b) => a.start - b.start);
  const titles = [];
  const title = squeeze(table.title);
  if (title.length >= 2) {
    // 제목 속 단어가 정당명·행 이름이면("국민의힘 당대표 적합도"의 "국민의힘") 표를 가리키는
    // 표현이 아니므로 제외한다(2026-11-21, 17358에서 이 때문에 엉뚱한 표와 비교해 빨강 오판).
    const tokens = String(table.title).split(/\s+/).map(squeeze).filter(t => t.length >= 4 && !labelForms.has(t));
    for (const needle of new Set([title, ...tokens])) for (const at of findAll(compact, needle)) titles.push(at);
  }
  return { rows, columns, titles: titles.sort((a, b) => a - b) };
}

function normalizeCell(v) {
  if (!Number.isFinite(v?.value)) return null;
  if (v.column_label) {
    return { ...v, title: v.table_title || "", row: squeeze(v.row_label || ""), column: squeeze(v.column_label) };
  }
  // 표 구조 없이 "표 제목 / (행) / 열" 문맥만 있는 값(텍스트 추출 등)
  const parts = String(v.context || "").split(" / ").map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  return { ...v, title: parts[0], row: parts.length > 2 ? squeeze(parts[1]) : "전체", column: squeeze(parts.at(-1)) };
}

function buildTables(statistics) {
  const byTitle = new Map();
  for (const raw of statistics?.table_values || []) {
    const cell = normalizeCell(raw);
    if (!cell) continue;
    const key = squeeze(cell.title);
    if (!byTitle.has(key)) byTitle.set(key, { title: cell.title, key, cells: [] });
    byTitle.get(key).cells.push(cell);
  }
  const tables = [...byTitle.values()];
  tables.forEach(prepareTable);
  return tables;
}

// ---------------------------------------------------------------- 등록현황(_1.pdf) 값

function registrationText(pdfs) {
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
  sample: { label: "표본의 크기(전체)", patterns: [/표본의\s*크기[\s\S]{0,200}?전체\s*([\d,]+)/, /응답완료\s*사례수\s*\(I\)\s*(?:합계\s*)?([\d,]+)/] },
};

function registrationValue(text, field) {
  for (const pattern of REGISTRATION_FIELDS[field].patterns) {
    const m = text.match(pattern);
    if (!m) continue;
    // 표본 크기는 "표본의 크기 … 전체 1002" 전체가 아니라 값이 있는 "전체 1002" 부분을 PDF에 표시한다.
    const raw = field === "sample" ? `전체 ${m[1]}` : m[0].trim();
    return { value: Number(m[1].replace(/,/g, "")), raw };
  }
  return null;
}

// 숫자 앞뒤 글자로 조사방법 수치인지 판단한다.
function methodologyField(text, sentence, number, numbers) {
  const after = text.slice(number.index + number.raw.length, sentence.end);
  if (/^\s*신뢰\s*수준/.test(after) && number.unit === "%") return "confidence";
  const previousEnd = Math.max(sentence.start, ...numbers.filter(n => n.index < number.index && n.index >= sentence.start).map(n => n.index + n.raw.length));
  const tail = text.slice(previousEnd, number.index).slice(-30);
  // "오차범위 밖 26.9%p 앞서"의 %p는 표본오차가 아니라 두 응답의 격차(2026-11-21 에브리뉴스 48877)
  if (number.unit === "%p" && (/±\s*$/.test(tail) || (/오차/.test(tail) && !/오차\s*범위\s*(?:밖|내|안|이내|를|에서)/.test(tail)))) return "margin";
  if (number.unit === "명") {
    // "국민 10명 중 6명"·"3명 가운데 1명"은 표본 수가 아니라 비율 표현(2026-11-21, 천지일보 3449950)
    if (/^\s*(?:중|가운데)/.test(after) || /\d\s*명\s*(?:중|가운데)\s*$/.test(tail)) return null;
    if (/남녀|성인|유권자|국민|주민|대상|표본|응답자/.test(tail) || /^\s*을?\s*(대상|상대)/.test(after) || /^\s*\(/.test(after) && /표본/.test(tail)) return "sample";
    return null;
  }
  if (number.unit !== "%") return null;
  const keywords = [["응답률", "response_rate"], ["접촉률", "contact_rate"], ["무선", "wireless"], ["유선", "wired"]];
  let best = null;
  for (const [word, field] of keywords) {
    const at = tail.lastIndexOf(word);
    if (at >= 0 && (!best || at > best.at)) best = { at, field };
  }
  return best?.field || null;
}

function tolerance(number) {
  if (number.unit === "명") return 0;
  const decimals = (number.raw.match(/\.(\d+)/)?.[1] || "").length;
  return 0.5 * 10 ** (-decimals) + 1e-9;
}

// ---------------------------------------------------------------- 대조

const OTHER_POLL_CUE = /지난\s*(?:대선|총선|지방선거|지선|선거|조사|주|달|번|해)|직전\s*조사|이전\s*조사|대비|전주|전월|득표|당시/;
const SUBGROUP_CUE = /지지층|지지자|응답자\s*중|층에서|층은|층의|세대|연령|지역|성별|남성|여성|\d{2}\s*대|권에서|권은/;
const APPROX_AFTER = /^\s*(?:를|을|이|가|에)?\s*(?:웃돌|넘|상회|밑돌|하회|육박|이상|이하|미만|초과|안팎|가량|정도|내외|가까이|근접)/;
const APPROX_BEFORE = /(?:약|대략|거의)\s*$/;
const CHANGE_CUE = /하락|상승|증가|감소|올랐|내렸|떨어|늘었|줄었|오른|내린|반등|급등|급락/;

function cellLabel(table, cell) {
  return `${table.title || "표"} / ${cell.row_label || cell.row} / ${cell.column_label || cell.column}, ${cell.page}쪽`;
}

export function compareNumbers(articleText, pdfs, locate = () => null) {
  const statistics = pdfs.statistics;
  const tables = buildTables(statistics);
  if (!tables.length && statistics?.pages?.length && statistics.pages.every(page => page.method !== "text")) {
    return [{ id: "number-extraction", item: "기사·통계표 수치", status: "추출 실패", article: null, pdf: null,
      detail: "결과통계표에서 검증 가능한 텍스트를 추출하지 못했습니다. 스캔 PDF의 OCR 상태를 확인하세요." }];
  }
  const { str: compact, map } = compactMap(articleText);
  const sentences = segments(articleText);
  tables.forEach(t => addTitleForms(t, compact));
  const labelForms = new Set(tables.flatMap(t => [...t.columnForms.map(f => f.form), ...t.rowForms.map(f => f.form), ...t.cells.map(c => c.column), ...t.cells.map(c => c.row)]));
  const mentions = new Map(tables.map(t => [t, tableMentions(t, compact, labelForms)]));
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
      }
    }
  }
  const registration = registrationText(pdfs);
  const numbers = extractNumbersFromText(articleText);
  const resolved = []; // %p(격차) 확인용: 표 칸과 연결된 % 수치들
  const results = [];

  numbers.forEach((number, i) => {
    const anchor = { start: number.index, end: number.index + number.raw.length, quote: number.raw };
    const base = { id: `number-${i}`, item: "기사 수치", article: anchor, pdf: null, status: "추가 확인 필요",
      detail: "대응하는 결과통계표 칸을 확정하지 못했습니다. 직접 대조하세요." };
    const push = finding => results.push({ ...base, ...finding });
    const sentenceIndex = sentences.findIndex(s => number.index >= s.start && number.index < s.end);
    const sentence = sentences[sentenceIndex] || { start: 0, end: articleText.length, paragraph: 0 };
    const sentenceText = articleText.slice(sentence.start, sentence.end);
    const tol = tolerance(number);

    // 1) 조사방법 수치 → 등록현황
    // "국민 10명 중 6명"은 비율을 풀어 쓴 표현이라 결과표 칸과 대조할 수치가 아니다(표시하지 않음).
    if (number.unit === "명" && (/^\s*(?:중|가운데)/.test(articleText.slice(number.index + number.raw.length, number.index + number.raw.length + 4))
      || /\d\s*명\s*(?:중|가운데)\s*$/.test(articleText.slice(Math.max(0, number.index - 12), number.index)))) return;
    const field = methodologyField(articleText, sentence, number, numbers);
    if (field) {
      const label = REGISTRATION_FIELDS[field].label;
      const found = registrationValue(registration, field);
      if (!found) return push({ detail: `조사방법 수치(${label})입니다. 등록현황에서 값을 찾지 못해 직접 확인이 필요합니다.` });
      const diff = Math.abs(number.value - found.value);
      const pdf = locate(found.raw, "registration");
      const unit = field === "sample" ? "명" : "%";
      // "지난 조사는 … 500명을 대상으로"처럼 다른 조사의 방법을 설명한 문장이면 빨강 금지(2026-11-21).
      if (diff > tol && OTHER_POLL_CUE.test(sentenceText)) {
        return push({ item: `기사 수치(${label})`, registrationField: field, pdf, expected: `${found.value}${unit}`, difference: diff,
          detail: `기사 ${number.raw} ↔ 등록현황 ${label} ${found.value}${unit} — 값이 다르지만 다른 조사를 설명하는 문장일 수 있어 단정하지 않습니다.` });
      }
      return push({
        item: `기사 수치(${label})`, registrationField: field, pdf, expected: `${found.value}${unit}`, difference: diff,
        status: diff <= tol ? "충족·일치" : "수치 불일치",
        detail: `기사 ${number.raw} ↔ 등록현황 ${label} ${found.value}${unit}` + (diff <= tol ? "" : ` — 등록된 값과 다릅니다(차이 ${Number(diff.toFixed(3))}).`),
      });
    }
    if (number.unit === "%대") return push({ detail: "\"%대\"처럼 범위로 뭉뚱그린 표현은 단일 값과 비교하지 않습니다." });

    // 2) %p — 같은 문장(없으면 같은 문단의 앞 문장)의 두 수치 차이(격차)인지 확인
    if (number.unit === "%p") {
      // 증감 단서가 있어도 먼저 이번 조사 두 수치의 격차인지 확인한다("'부정평가'가 '긍정평가' 대비 26.9%p 앞서",
      // 2026-11-21 에브리뉴스 48877). 격차와 같지 않을 때만 증감폭으로 본다.
      const changeCue = CHANGE_CUE.test(sentenceText) || OTHER_POLL_CUE.test(sentenceText);
      const changeNote = "이전 조사 대비 증감폭으로 보입니다. 이번 결과표만으로는 확인할 수 없습니다.";
      const before = resolved.filter(r => r.index < number.index);
      let pair = before.filter(r => r.sentence === sentenceIndex).slice(-2);
      if (pair.length < 2) {
        const current = before.filter(r => r.sentence === sentenceIndex);
        const previous = before.filter(r => r.sentence === sentenceIndex - 1 && r.paragraph === sentence.paragraph);
        // "부정평가가 68.3%로 가장 높았다. 긍정평가는 31.0%로 두 응답의 격차는 37.3%p" (2026-11-21)
        pair = current.length === 1 && previous.length ? [previous.at(-1), current[0]] : previous.slice(-2);
      }
      // "김 대표와 조 원장의 격차는 21.7%p"처럼 문장에 두 이름이 있으면 같은 문단 앞쪽에서 그 두 칸(같은 행)을 찾는다(2026-11-21)
      const pStart = toCompact(map, sentence.start), here = toCompact(map, number.index);
      const named = [...new Set(tables.flatMap(t => mentions.get(t).columns.filter(c => c.start >= pStart && c.end <= here).map(c => c.key)))];
      if (named.length === 2 && !before.some(r => r.sentence === sentenceIndex)) {
        const found = named.map(k => before.filter(r => r.paragraph === sentence.paragraph && r.cell.column === k).at(-1));
        if (found.every(Boolean) && found[0].cell.row === found[1].cell.row) pair = found;
      }
      if (pair.length < 2) return push({ detail: changeCue ? changeNote : "격차·증감폭(%p)으로 보이나 어떤 두 수치의 차이인지 확정하지 못했습니다." });
      const gap = Math.abs(pair[0].cell.value - pair[1].cell.value);
      const diff = Math.abs(number.value - gap);
      const ok = diff <= 0.1 + 1e-9; // 두 값을 각각 반올림한 오차까지 허용
      if (!ok && changeCue) return push({ detail: changeNote });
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
    const previousSentence = sentences[sentenceIndex - 1];
    const candidates = [];
    for (const table of tables) {
      // "%" 칸이라도 100을 넘는 값(예: 표본설계 표의 232,283)은 비율이 아니므로 비교하지 않는다(2026-11-21).
      const cells = table.cells.filter(c => c.unit === number.unit && !(c.unit === "%" && c.value > 100));
      if (!cells.length) continue;
      const { rows, columns, titles } = mentions.get(table);
      const rowsBefore = rows.filter(r => r.start >= sStart && r.end <= nPos);
      let row = rowsBefore.at(-1);
      // 열: 숫자 바로 앞(같은 문장, 40자 이내)의 열 이름. 그 사이에 다른 숫자가 있으면, 그 숫자들이
      // 행 이름으로 나열된 경우("조국혁신당 지지율이 40대(12.0%), 50대(17.5%)")에만 인정한다.
      let column = null;
      const columnsBefore = columns.filter(c => c.start >= sStart && c.end <= nPos);
      const nearest = columnsBefore.at(-1);
      if (nearest && nPos - nearest.end <= 40) {
        // 공백을 뺀 위치라 "긍정평가35.0%"처럼 이름 끝과 숫자 시작이 같은 위치일 수 있다(>= 로 비교, 2026-11-21 에브리뉴스 48877).
        const between = numberPositions.filter(p => p >= nearest.end && p < nPos);
        if (!between.length || (row && row.start > Math.max(...between))) column = nearest;
      }
      if (!column && !columnsBefore.length) {
        const after = columns.find(c => c.start >= nPos && c.start < sEnd && c.start - nPos <= 14);
        // "'매우 잘함' 23.3%, '잘하는 편' 13.3%"처럼 뒤 이름 바로 뒤에 자기 숫자가 있으면 그 이름은
        // 다음 숫자의 것이다(2026-11-21, 천지일보 3449949).
        const ownsNext = after && numberPositions.some(p => p >= after.end && p - after.end <= 6);
        if (after && !ownsNext && !numberPositions.some(p => p > nPos && p < after.start)) column = after;
      }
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
      if (!column) continue;
      let rowKey = null, rowSource = "default";
      if (row) { rowKey = row.key; rowSource = "explicit"; }
      else {
        // 앞 문장(같은 문단)의 행을 이어받는다. 바로 앞 문장에 없으면 같은 문단에서 3문장까지 거슬러
        // 올라가되(far), 이때는 값이 맞을 때만 초록으로 쓰고 틀려도 빨강으로 단정하지 않는다.
        for (let back = 1; back <= 3; back++) {
          const prev = sentences[sentenceIndex - back];
          if (!prev || prev.paragraph !== sentence.paragraph) break;
          const pStart = toCompact(map, prev.start), pEnd = toCompact(map, prev.end);
          const inherited = rows.filter(r => r.start >= pStart && r.end <= pEnd).at(-1);
          if (inherited) { rowKey = inherited.key; rowSource = back === 1 ? "inherited" : "far"; break; }
        }
      }
      let matched = cells.filter(c => c.column === column.key && (rowKey ? c.row === rowKey : TOTAL_ROW_LABELS.includes(c.row)));
      if (rowSource === "far" && !matched.some(c => Math.abs(c.value - number.value) <= tol)) {
        // 멀리서 이어받은 행이 안 맞고 전체 행이 맞으면 전체 행으로
        const total = cells.filter(c => c.column === column.key && TOTAL_ROW_LABELS.includes(c.row));
        if (total.some(c => Math.abs(c.value - number.value) <= tol)) { matched = total; rowKey = null; rowSource = "default"; }
      }
      if (!matched.length) continue;
      candidates.push({
        table, column, rowKey, rowSource, cells: matched, values: new Set(matched.map(c => c.value)),
        inSentence: titles.some(t => t >= sStart && t < sEnd), lastBefore: Math.max(-1, ...titles.filter(t => t < nPos)),
      });
    }
    if (!candidates.length) return push({});

    let chosen = candidates;
    if (chosen.length > 1) {
      const inSentence = chosen.filter(c => c.inSentence);
      if (inSentence.length) chosen = inSentence;
    }
    if (chosen.length > 1) {
      const best = Math.max(...chosen.map(c => c.lastBefore));
      if (best >= 0) chosen = chosen.filter(c => c.lastBefore === best);
    }
    if (chosen.length > 1) {
      const allValues = new Set(chosen.flatMap(c => [...c.values]));
      const fit = chosen.filter(c => c.values.size === 1 && Math.abs([...c.values][0] - number.value) <= tol);
      if (allValues.size !== 1 && fit.length === 1) chosen = fit; // 값이 맞는 표가 하나뿐이면 그 표(2026-11-21)
      else if (allValues.size !== 1) {
        return push({ detail: `같은 항목이 여러 표(${chosen.map(c => c.table.title || "제목 없음").join(", ")})에 있어 어느 표의 수치인지 확정하지 못했습니다.` });
      }
    }
    let pick = chosen[0];
    // 제목으로 고른 표와 값이 다르지만, 행·열이 같은 다른 후보 표에 같은 값이 딱 하나 있으면 그 표로 본다
    // (같은 행·열 구조의 표가 여럿일 때 제목 판단이 틀리는 경우 대비, 2026-11-21).
    if (pick.values.size === 1 && Math.abs([...pick.values][0] - number.value) > tol) {
      const alt = candidates.filter(c => c !== pick && c.values.size === 1 && Math.abs([...c.values][0] - number.value) <= tol);
      if (alt.length === 1) pick = alt[0];
    }
    if (pick.values.size > 1) {
      return push({ detail: `${pick.table.title || "표"}에 같은 행·열 이름의 칸이 여럿(${[...pick.values].join(", ")}) 있어 직접 대조가 필요합니다.` });
    }
    const cell = pick.cells.find(c => c.rect) || pick.cells[0];
    const diff = Math.abs(number.value - cell.value);
    const pdf = { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: pick.table.title || "" };
    resolved.push({ index: number.index, sentence: sentenceIndex, paragraph: sentence.paragraph, cell });
    const rowNote = pick.rowSource === "inherited" ? ` 행은 앞 문장의 '${cell.row_label || cell.row}'에서 이어받았습니다.`
      : pick.rowSource === "far" ? ` 행은 같은 문단 앞쪽의 '${cell.row_label || cell.row}'에서 이어받았습니다.`
      : pick.rowSource === "default" ? " 하위집단 언급이 없어 전체(합계) 행과 비교했습니다." : "";
    const head = `기사 ${number.raw} ↔ 통계표 ${cell.raw} (${cellLabel(pick.table, cell)})`;
    const comparable = (cell.source === "detected_table" || !cell.source) && cell.rect;
    if (!comparable) return push({ pdf, detail: `${head}. 표 구조를 확인하지 못한 값이라 직접 대조가 필요합니다.` });
    if (diff <= tol) return push({ pdf, status: "충족·일치", expected: cell.raw, difference: diff, detail: `${head} — 일치.${rowNote}` });

    // "지난 총선에서 국민의힘은 45.1%를 얻었다"처럼 숫자 가까이에 다른 조사·선거를 가리키는 말이
    // 있으면 이번 결과표 값이 아닐 수 있다. 문장 전체가 아니라 숫자 주변만 본다(긴 문장의 다른 절에
    // 있는 "지난 지방선거"가 엉뚱한 숫자까지 막지 않도록).
    const nearText = articleText.slice(Math.max(sentence.start, number.index - 60), Math.min(sentence.end, number.index + number.raw.length + 20));
    const otherPoll = OTHER_POLL_CUE.test(nearText);
    const sameColumnElsewhere = pick.table.cells.filter(c => c.column === cell.column && c !== cell && c.unit === number.unit && Math.abs(c.value - number.value) <= tol);
    // 기사 값이 같은 표의 다른 칸에 그대로 있으면 행·열 연결이 틀렸을 가능성이 크다
    // (예: '민주당 지지층은 … 매우 잘함 58.6%'를 행을 못 읽어 전체 행과 비교, 2026-11-21 천지일보 3449949).
    // 행이 확실하지 않을 때(전체 행 기본값·앞 문장 이어받기)만 본다. 같은 행의 다른 칸과 같은 경우는
    // '항목 뒤바뀜' 오류일 수 있으므로 여기서 제외한다(빨강 유지).
    const sameTableElsewhere = pick.rowSource === "explicit" ? [] : pick.table.cells.filter(c => c.row !== cell.row && c.column !== cell.column
      && c.unit === number.unit && Math.abs(c.value - number.value) <= tol);
    // "70%를 웃돌았다", "약 40%", "50% 안팎"처럼 어림 표현은 정확한 값이 아니다.
    const approx = APPROX_AFTER.test(articleText.slice(number.index + number.raw.length, number.index + number.raw.length + 8))
      || APPROX_BEFORE.test(articleText.slice(Math.max(0, number.index - 6), number.index));
    const duplicateRow = pick.table.cells.some(c => c.column === cell.column && c.row.startsWith(`${cell.row}#`));
    const confident = !otherPoll && !approx && !duplicateRow && !sameTableElsewhere.length && (pick.rowSource === "explicit"
      || (pick.rowSource === "default" && !SUBGROUP_CUE.test(sentenceText) && !sameColumnElsewhere.length)
      || (pick.rowSource === "inherited" && !sameColumnElsewhere.length));
    if (diff >= ERROR_THRESHOLD && confident) {
      const sameRow = pick.table.cells.filter(c => c.row === cell.row && c.column !== cell.column && c.unit === number.unit && Math.abs(c.value - number.value) <= tol);
      return push({ pdf, status: "수치 불일치", expected: cell.raw, difference: diff,
        detail: `${head} — 차이 ${Number(diff.toFixed(3))}${number.unit}.${rowNote}` +
          (sameRow.length ? ` 참고: 기사 값은 같은 행의 '${sameRow[0].column_label || sameRow[0].column}' 칸 값(${sameRow[0].raw})과 같습니다(항목이 뒤바뀌었을 수 있음).` : "") });
    }
    const why = diff < ERROR_THRESHOLD ? `반올림 범위는 넘지만 ±${ERROR_THRESHOLD} 미만이라 오류로 단정하지 않았습니다.`
      : approx ? "'웃돌았다·약·안팎'처럼 어림한 표현이라 정확한 값과 비교하지 않았습니다."
      : duplicateRow ? `표에 '${cell.row_label || cell.row}' 행이 여러 번(다른 구분별로) 있어 어느 행인지 확실하지 않습니다.`
      : sameTableElsewhere.length && !sameColumnElsewhere.length ? `기사 값이 같은 표의 다른 칸(${sameTableElsewhere[0].row_label || sameTableElsewhere[0].row} / ${sameTableElsewhere[0].column_label || sameTableElsewhere[0].column}) 값과 같아, 항목 연결이 틀렸을 수 있습니다.`
      : otherPoll ? "다른 조사·선거 결과를 인용한 문장일 수 있어 오류로 단정하지 않았습니다."
      : sameColumnElsewhere.length ? `기사 값이 같은 열의 다른 행(${sameColumnElsewhere[0].row_label || sameColumnElsewhere[0].row}) 값과 같아, 행 연결이 틀렸을 수 있습니다.`
      : "문장에 하위집단 표현이 있어 비교한 행이 맞는지 확실하지 않습니다.";
    return push({ pdf, expected: cell.raw, difference: diff, detail: `${head} — 차이 ${Number(diff.toFixed(3))}${number.unit}. ${why}${rowNote}` });
  });
  // 여러 조사를 함께 다룬 기사: 이번 조사 문장(own)이 아닌 곳의 수치는 빨간색으로 단정하지 않고,
  // 다른 조사 문장(other)의 우연한 일치도 초록으로 두지 않는다(lib/pollscope.mjs).
  const scope = pollScope(articleText, sentences, ownPollNames(pdfs));
  if (!scope.multi) return results;
  return results.map(f => {
    if (!f.article) return f;
    const where = scope.at(f.article.start);
    if (where === "own") return { ...f, scope: where };
    const label = where === "other" ? "다른 조사를 설명하는 문장" : "어느 조사 수치인지 분명하지 않은 문장";
    if (f.status === "수치 불일치" || (f.status === "충족·일치" && where === "other")) {
      return { ...f, scope: where, status: "추가 확인 필요",
        detail: `${f.detail} — 여러 조사(${scope.others.slice(0, 4).join("·")} 등)를 함께 다룬 기사이고 ${label}이라 단정하지 않습니다.` };
    }
    return { ...f, scope: where };
  });
}

// ---------------------------------------------------------------- 조사일자

function datesFrom(text) {
  const years = new Set(), months = new Set(), days = new Set();
  for (const m of text.matchAll(/(20\d{2})-(\d{1,2})-(\d{1,2})/g)) { years.add(Number(m[1])); months.add(Number(m[2])); days.add(Number(m[3])); }
  if (!days.size) {
    for (const m of text.matchAll(/(20\d{2})\s*년/g)) years.add(Number(m[1]));
    for (const m of text.matchAll(/(\d{1,2})\s*월/g)) months.add(Number(m[1]));
    for (const m of text.matchAll(/(\d{1,2})\s*일?\s*[~～\-–]\s*(?:\d{1,2}\s*월\s*)?(\d{1,2})\s*일/g)) {
      const [a, b] = [Number(m[1]), Number(m[2])];
      if (b >= a && b - a <= 7) for (let d = a; d <= b; d++) days.add(d);
    }
    for (const m of text.matchAll(/(\d{1,2})\s*일(?![수시])/g)) days.add(Number(m[1]));
  }
  return { years, months, days };
}
const sorted = set => [...set].sort((a, b) => a - b);
function dateLabel({ years, months, days }) {
  return `${years.size ? sorted(years).join("·") + "년 " : ""}${months.size ? sorted(months).join("·") + "월 " : ""}${sorted(days).join("·")}일`;
}

// 기사의 조사일자 표현과 등록현황 "조사일시"를 비교한다. 비교할 수 없으면 null.
// 연·월은 기사에 적힌 경우에만 비교한다("지난 16~17일"처럼 일만 쓴 기사는 일만 비교).
// 2026-11-21 외부 검토 지적: 이전에는 연도를 비교하지 않아 기사 2025년 11월 13일이 등록 2026-11-13과 "일치"였다.
export function compareSurveyDate(articleQuote, pdfs) {
  const text = registrationText(pdfs);
  const at = text.indexOf("조사일시");
  let region = text;
  if (at >= 0) {
    const from = Math.max(text.lastIndexOf("조사지역", at), at - 90, 0);
    const to = text.indexOf("조사일수", at);
    region = text.slice(from, to > at ? to : at + 120);
  }
  const registered = datesFrom(region);
  const article = datesFrom(articleQuote);
  if (!registered.days.size || !article.days.size) return null;
  const sameDays = [...article.days].every(d => registered.days.has(d)) && [...registered.days].every(d => article.days.has(d));
  const within = key => !article[key].size || !registered[key].size || [...article[key]].every(v => registered[key].has(v));
  const sameMonths = within("months"), sameYears = within("years");
  const reasons = [!sameYears && "연도", !sameMonths && "월", !sameDays && "일"].filter(Boolean);
  return { ok: sameDays && sameMonths && sameYears, reasons, registered: sorted(registered.days), article: sorted(article.days),
    articleLabel: dateLabel(article), registeredLabel: dateLabel(registered) };
}
