// 기사 속 '글자로 풀린 표·그림'(2026-12-14 담당자 의견, 창업일보 NBS 17399): 기사에 그림 표가 글자로 실려
//   "◇ 지역별 대통령 국정운영 평가 / 지역 긍정 부정 격차 / 서울 40% 51% -11%p / …"(칸 사이 탭)
//   "◇ 연령별 대통령 국정운영 평가 / 18~29세 / 30대 / … / 24% / 27% / … / 긍정평가 / 부정평가"(한 줄에 하나씩)
// 처럼 숫자 옆에 줄·칸 이름이 없으면, 표 머리(줄 이름·칸 이름·범례)로 숫자마다 결과표 칸을 정한다.
// 한 표 덩어리 안에서 칸이 정해진 숫자가 3개 이상이고 그 숫자가 모두 결과표와 정확히 같을 때만 쓴다(회색 → 초록만, 빨강은 만들지 않음).
import { squeeze, TOTAL_ROW_LABELS } from "./numbers.mjs";

const PCT = /^[+-]?\d{1,3}(?:\.\d)?\s*%$/;
const REGIONS = /서울|인천|경기|대전|세종|충청|충북|충남|광주|전남|전북|전라|대구|경북|부산|울산|경남|경상|강원|제주/g;
const POSITIVE = /^(?:긍정|긍정평가|잘함|잘한다|잘하고있다|잘한결정|신뢰|신뢰한다|찬성|좋아질것)$/;
const NEGATIVE = /^(?:부정|부정평가|잘못함|잘못한다|잘못하고있다|잘못한결정|불신|신뢰하지않는다|반대|나빠질것)$/;
const POSITIVE_COLUMN = /^(?:잘하고있다|잘한다|잘한결정|잘했다|신뢰한다|좋아질것이다|찬성한다|찬성|동의한다|공감한다|만족한다|긍정|긍정평가)$/;
const NEGATIVE_COLUMN = /^(?:잘못하고있다|잘못한다|잘못한결정|잘못했다|신뢰하지않는다|나빠질것이다|반대한다|반대|동의하지않는다|공감하지않는다|만족하지않는다|부정|부정평가)$/;

const norm = s => squeeze(s).replace(/\(.*?\)/g, "");
// "30대" ↔ "30-39세", "18~29세" ↔ "18-29세", "70세 이상" ↔ "70세이상"
const ageKey = s => { const n = norm(s);
  const decade = n.match(/^(\d)0대$/); if (decade) return `${decade[1]}0~${decade[1]}9세`;
  return n.replace(/세이상$/, "세이상"); };
const regionKey = s => { const parts = norm(s).match(REGIONS); return parts && parts.length >= 1 && norm(s).replace(REGIONS, "").replace(/[·ㆍ,]/g, "") === "" ? [...parts].sort().join("") : null; };

function rowMatches(name, label) {
  const a = norm(name), b = norm(label);
  if (!a || !b) return false;
  if (a === b || ageKey(a) === ageKey(b)) return true;
  const ra = regionKey(a), rb = regionKey(b);
  if (ra && rb) return ra === rb;
  return false;
}
function columnMatches(name, label) {
  const a = norm(name), b = norm(label);
  if (!a || !b) return false;
  if (a === b || (a.length >= 3 && (b === `${a}이다` || b === `${a}다`))) return true;   // "잘한 결정" ↔ "잘한결정이다"
  if (POSITIVE.test(a)) return POSITIVE_COLUMN.test(b);
  if (NEGATIVE.test(a)) return NEGATIVE_COLUMN.test(b);
  if (a === "무당층" || a === "지지정당없음") return /^(?:지지하는정당이?없다|지지정당없음|없다|무당층)$/.test(b);
  // "민주당" ↔ "더불어민주당"(이름 끝이 같고 2글자 이상)
  return a.length >= 3 && b.endsWith(a);
}
// 표 제목 끝 이름: "주요 정책 과제 평가 - 북핵 위기 대응 등 대북 정책" → "대북"
const titleTail = title => { const m = /\s-\s(.+)$/.exec(String(title || "")); if (!m) return null;
  const words = m[1].replace(/[·ㆍ]/g, " ").split(/\s+/).filter(Boolean);
  return norm(words.at(-1) === "정책" && words.length > 1 ? words.at(-2) : words.at(-1) || ""); };

// names(줄·칸·표 이름)에 맞는 결과표 칸을 모두 찾는다.
function candidates(names, tables, blockTitle) {
  const out = [];
  // 기사 표 제목에 결과표 제목의 낱말이 모두 들어 있으면 그 표("기준금리 인상에 대한 계층별 평가" ⊇ "기준금리 인상 평가").
  const words = title => String(title || "").replace(/\s-\s.*$/, "").split(/[\s·ㆍ,]+/).map(w => norm(w).replace(/별$/, "")).filter(w => w.length >= 2);
  const said = norm(blockTitle);
  const titled = tables.filter(t => { const w = words(t.title); return w.length && w.join("").length >= 4 && w.every(x => said.includes(x)); });
  for (const table of tables) {
    const tail = titleTail(table.title);
    const rest = names.filter(n => !(tail && tail.length >= 2 && norm(n).replace(/정책$/, "") === tail));
    const viaTitle = rest.length < names.length;
    if (!viaTitle && titled.length && !titled.includes(table)) continue;
    if (!viaTitle && !titled.length) continue;
    for (const cell of table.cells) {
      if (cell.unit !== "%") continue;
      const row = cell.row_label || cell.row, column = cell.column_label || cell.column;
      const used = new Set();
      let rowOk = false;
      for (const n of rest) if (!used.has(n) && rowMatches(n, row)) { used.add(n); rowOk = true; break; }
      if (!rowOk && !TOTAL_ROW_LABELS.includes(cell.row)) continue;
      const left = rest.filter(n => !used.has(n));
      // 이름이 표 제목 끝뿐이면("헌법재판소" → '국가기관별 신뢰 - 헌법재판소') 전체 줄의 긍정 칸(신뢰한다·잘하고있다).
      if (left.length === 0 && viaTitle && !rowOk && TOTAL_ROW_LABELS.includes(cell.row) && POSITIVE_COLUMN.test(norm(column)) && titled.includes(table)) { out.push({ cell, table }); continue; }
      if (left.length !== 1 || !columnMatches(left[0], column)) continue;
      out.push({ cell, table });
    }
  }
  return out;
}

// 기사 글에서 표 덩어리를 찾는다: '◇ 제목' 줄 다음부터 '자료:' 줄이나 문장('다.'로 끝나는 줄) 앞까지.
function blocks(text) {
  const lines = [];
  for (let at = 0; at <= text.length;) {
    const end = text.indexOf("\n", at);
    const stop = end < 0 ? text.length : end;
    lines.push({ text: text.slice(at, stop), start: at });
    if (end < 0) break;
    at = end + 1;
  }
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].text.trim();
    if (!/^[◇◆■□▶▷○●]\s*\S/.test(head) || head.length > 60) continue;
    const body = [];
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].text.trim();
      if (!t) continue;
      if (/^자료\s*[:：]|^[◇◆■□▶▷○●]/.test(t) || /다\.\s*$/.test(t) || t.length > 80) break;
      body.push(lines[j]);
    }
    if (body.length >= 3) out.push({ title: head.replace(/^[◇◆■□▶▷○●]\s*/, ""), body });
  }
  return out;
}

// 한 덩어리의 칸 가설들: [{ value, start, end, names }][]
function hypotheses(block) {
  const tabRows = block.body.filter(l => l.text.includes("\t"));
  if (tabRows.length >= 3) {
    const cells = tabRows.map(l => { const parts = []; let at = 0;
      for (const piece of l.text.split("\t")) { parts.push({ text: piece.trim(), start: l.start + at + piece.indexOf(piece.trim()) }); at += piece.length + 1; }
      return parts; });
    const header = cells[0].map(c => c.text);
    if (header.some(h => PCT.test(h))) return [];
    const slots = [];
    for (const row of cells.slice(1)) {
      if (row.length !== header.length || PCT.test(row[0].text)) continue;
      row.forEach((c, k) => { if (k > 0 && PCT.test(c.text)) slots.push({ value: parseFloat(c.text), start: c.start, end: c.start + c.text.length, names: [row[0].text, header[k]] }); });
    }
    return [slots];
  }
  // 한 줄에 하나씩: 이름들 → 숫자들 → (범례)
  const items = block.body.map(l => ({ text: l.text.trim(), start: l.start + l.text.indexOf(l.text.trim()) }));
  const firstNum = items.findIndex(x => PCT.test(x.text));
  if (firstNum < 2) return [];
  let lastNum = firstNum;
  while (lastNum + 1 < items.length && PCT.test(items[lastNum + 1].text)) lastNum++;
  const labels = items.slice(0, firstNum).map(x => x.text);
  const values = items.slice(firstNum, lastNum + 1);
  if (labels.some(l => l.length > 20 || /\d\s*%|단위/.test(l))) return [];
  const legend = items.slice(lastNum + 1).map(x => x.text).filter(x => x.length <= 10 && !/[:：%]/.test(x));
  const slot = (v, names) => ({ value: parseFloat(v.text), start: v.start, end: v.start + v.text.length, names });
  if (values.length === labels.length) return [values.map((v, i) => slot(v, [labels[i]]))];
  const series = values.length % labels.length === 0 ? values.length / labels.length : 0;
  if (series < 2 || legend.length < series) return [];
  const names = legend.slice(0, series);
  const bySeries = values.map((v, k) => slot(v, [labels[k % labels.length], names[Math.floor(k / labels.length)]]));
  const byLabel = values.map((v, k) => slot(v, [labels[Math.floor(k / series)], names[k % series]]));
  return [bySeries, byLabel];
}

/** 기사 위치(start) → { cell, table, names, block } */
export function articleGridCells(text, tables) {
  const found = new Map();
  if (!text || !tables?.length) return found;
  for (const block of blocks(text)) {
    const good = [];
    for (const slots of hypotheses(block)) {
      const resolved = [];
      let bad = false;
      for (const s of slots) {
        const c = candidates(s.names, tables, block.title);
        if (c.length !== 1) continue;           // 칸을 하나로 정하지 못한 숫자는 건너뜀(판정에 쓰지 않음)
        if (c[0].cell.value !== s.value) { bad = true; break; }
        resolved.push({ ...s, ...c[0] });
      }
      if (!bad && resolved.length >= 3 && resolved.length * 2 >= slots.length) good.push(resolved);
    }
    if (good.length !== 1) continue;          // 두 읽는 순서가 모두 맞거나 모두 틀리면 쓰지 않는다
    for (const r of good[0]) found.set(r.start, { ...r, block: block.title });
  }
  return found;
}
