// 구글 시트 '공표' 탭을 한 번 읽어(링크 공개 CSV 내보내기, 읽기만) 자동 모드가 찾은 기사 중 이미 시트에 적힌 기사를 찾는다.
// 2026-12-23 담당자 요청: "구글시트를 한번 읽어서 자동모드에서 불러온 것들 중에 겹치는 게 있는지 확인".
// 같은 기사인지는 ① 주소(유입 표시 ?influxDiv=NAVER·utm_… 등을 뗀 뒤 같음) ② 제목(띄어쓰기·문장부호를 뺀 뒤 똑같음) 두 가지로 본다.
import { articleKey } from "./automode.mjs";

const SHEET_ID = process.env.NESDC_SHEET_ID || "1UO-eF9N2B637lzmo74URb25YpKvF9V7govM3fjnNmzA";
const CACHE_MS = 2 * 60 * 1000; // 2분 안에는 다시 내려받지 않는다
let cache = null;

// 포털·사이트가 붙이는 유입 표시(같은 기사인데 주소만 다름)
const TRACKING = /^(?:influxdiv|ref_src|ref_url|sns|share|fromnaver|from_naver|nv_source|recopick|sc_.*|cmpid|cid|ref_.*)$/i;
export function sheetMatchKey(url) {
  const base = articleKey(url);
  if (!base) return "";
  const q = base.indexOf("?");
  if (q < 0) return base.toLowerCase();
  const params = new URLSearchParams(base.slice(q + 1));
  for (const k of [...params.keys()]) if (TRACKING.test(k)) params.delete(k);
  const rest = params.toString();
  return (base.slice(0, q) + (rest ? "?" + rest : "")).toLowerCase();
}
export function titleKey(title) {
  const t = String(title || "").replace(/\s*[|<]\s*[^|<]{1,30}$/, "") // " | 언론사"·" < 정치 < 기사본문" 꼬리
    .replace(/[\s"'“”‘’`.,·…!?()[\]{}<>「」『』【】~\-–—:;]/g, "").toLowerCase();
  return t.length >= 12 ? t : ""; // 너무 짧은 제목은 우연히 같을 수 있어 쓰지 않는다
}

// 따옴표·쉼표·줄바꿈을 지키는 간단한 CSV 읽기
export function parseCsv(text) {
  const rows = []; let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function buildIndex(rows) {
  const byUrl = new Map(), byTitle = new Map();
  rows.forEach((r, i) => {
    if (i === 0) return; // 머리글
    const entry = { row: i + 1, title: r[1] || "", checker: (r[3] || "").trim(), outlet: (r[4] || "").trim(), published: (r[5] || "").trim(), registration: (r[7] || "").trim() };
    const u = sheetMatchKey(r[2]); if (u) byUrl.set(u, entry);   // 같은 주소가 여러 줄이면 아래(나중) 줄
    const t = titleKey(r[1]); if (t) byTitle.set(t, entry);
  });
  return { byUrl, byTitle, rows: rows.length - 1 };
}

// 방금 시트에 쓴 뒤에는 다음 비교 때 새로 읽게 한다
export function forgetSheetIndex() { cache = null; }

export async function sheetIndex({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.index;
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=0`;
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`시트를 읽지 못했습니다(${response.status})`);
  const text = await response.text();
  if (/^\s*<!doctype html/i.test(text)) throw new Error("시트를 읽지 못했습니다(링크 공개가 꺼졌을 수 있음)");
  const index = buildIndex(parseCsv(text));
  cache = { at: Date.now(), index };
  return index;
}

// items: [{url, title}] → 같은 순서로 { how:'url'|'title', row, checker, outlet, published, registration } 또는 null
export function lookup(index, items) {
  return items.map(({ url, title }) => {
    const u = sheetMatchKey(url), byU = u && index.byUrl.get(u);
    if (byU) return { how: "url", ...byU };
    const t = titleKey(title), byT = t && index.byTitle.get(t);
    return byT ? { how: "title", ...byT } : null;
  });
}
