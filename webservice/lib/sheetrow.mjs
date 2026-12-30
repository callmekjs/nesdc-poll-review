// 구글 시트 '공표' 탭에 적을 한 줄 만들기 (2026-12-22 담당자 결정).
// - 시트는 동료와 함께 쓰는 실무 기록부다. 이 파일은 '미리보기 한 줄'만 만든다. 실제로 쓰는 것은 담당자가 [기록] 단추를 눌렀을 때뿐이다.
// - 칸: A 비움 · B 기사 제목 · C URL · D 확인자(김주석) · E 언론사 · F 공표일시 · G 처리일시 · H 등록번호(담당자가 직접 씀, 비움) · I 미비사항 · J 비고("최초")
// - 미비사항 코드는 시트 '코드표' 탭: 확정(누락·불일치·숫자 빨강)만 적고 회색은 적지 않는다.

export const SHEET_CHECKER = "김주석";

const CODES = {
  initial: { requester: "A", agency: "B", region: "C", date: "D", target: "E", method: "F", sample_size: "G",
    sampling_method: "H", response_rate: "I", margin_of_error: "K", questions: "L", wireless_rate: "V" },
  citation: { requester: "M", agency: "N", date: "O", method: "W", nesdc_reference: "P" },
};
const ORDER = "ABCDEFGHIKLVMNOWPQ";
const MISSING = new Set(["누락 의심", "내용 불일치"]);

// 한국 시간 날짜(YYYY-MM-DD)
// 사이트마다 다른 날짜 모양을 Date가 읽을 수 있게 고친다(2026-12-29): '2026-12-04T10:52:35.0030000'(노컷: 소수점 7자리·시간대 없음),
// '2026.12.07 08:48:44', '2026년 12월 7일', 'Wed Dec 16 09:35:01 KST 2026'. 시간대가 없으면 한국 시간으로 본다.
export function normalizeDate(value) {
  let v = String(value ?? "").trim();
  if (!v) return "";
  v = v.replace(/\bKST\b/, "+0900");
  const m = /^(20\d\d)\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?/.exec(v);
  if (m) {
    const [, y, mo, d, h = "00", mi = "00", sec = "00", tz] = m;
    return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}T${h.padStart(2, "0")}:${mi}:${sec}${tz ? (tz === "Z" ? "Z" : tz.replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")) : "+09:00"}`;
  }
  return v;
}
/** 본문 속 날짜: '입력·등록 …' 줄이 있으면 그것, 없으면(제목 바로 뒤 글을 받았을 때) 첫 날짜. */
export function dateInText(text, { labeledOnly = false } = {}) {
  const t = String(text || "").replace(/\s+/g, " ");
  const DATE = "20\\d\\d\\s*[.\\-/년]\\s*\\d{1,2}\\s*[.\\-/월]\\s*\\d{1,2}(?:\\s*일)?(?:\\s+\\d{1,2}:\\d{2}(?::\\d{2})?)?";
  const labeled = new RegExp(`(?:기사\\s*입력|입력|등록일?|승인|게재일?|발행일?|작성일?|송고)\\s*[:：]?\\s*(${DATE})`).exec(t);
  if (labeled) return labeled[1];
  if (labeledOnly) return "";
  return new RegExp(DATE).exec(t)?.[0] || "";
}
/** 기사 공표일시(YYYY-MM-DD): 날짜 태그 → 페이지 본문 날짜 줄 → 검토 본문의 '입력·등록' 줄(붙여 넣은 기사 포함). */
export function publishedDate(article = {}) {
  return koreaDate(article.published_at) || koreaDate(dateInText(article.published_text)) || koreaDate(dateInText(article.text, { labeledOnly: true }));
}

export function koreaDate(value) {
  const time = value ? new Date(normalizeDate(value)) : null;
  if (!time || Number.isNaN(time.getTime())) return "";
  return new Date(time.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
}

// "제목 | 한국경제", "제목 - 연합뉴스"처럼 끝에 붙은 언론사 이름을 뗀다.
// "제목 < 정치 < 기사본문 - 매일일보"처럼 사이트 위치 안내(분류 < 기사본문)도 뗀다(2026-12-30 담당자: 시트에 '< 정치< 기사본문'이 들어감).
// '기사본문'·'전체기사' 같은 사이트 낱말은 언제나 떼고, 그 앞의 '< 분류' 꼬리는 사이트 낱말이 있었거나 '<'가 두 번 이상 이어질 때만 뗀다
// (제목 속 '30%<40%' 같은 비교는 남김 — 숫자·%가 든 꼬리는 떼지 않음).
const SITE_WORD = /^(?:기사\s?본문|기사\s?보기|전체\s?기사|뉴스\s?본문|본문)$/;
export function cleanTitle(title, outlet) {
  let text = String(title || "").replace(/\s+/g, " ").trim()
    .replace(/\s*::[^:]{1,25}::\s*$/, "").trim(); // "제목 :: 공감언론 뉴시스 ::"
  let siteWord = false;
  for (let i = 0; i < 4; i++) {
    const tail = text.match(/(\s*)([|│:\-–—<＜])\s*([^|│:\-–—<＜]{1,25})$/);
    if (!tail || tail.index === 0) break;
    const word = tail[3].trim();
    const isSite = SITE_WORD.test(word);
    const isOutlet = Boolean(tail[1]) && ((outlet && (word.includes(outlet) || outlet.includes(word))) || /(?:신문|일보|뉴스|방송|경제|타임즈|미디어|저널|투데이|헤럴드|데일리|TV|tv)$/.test(word));
    if (!isSite && !isOutlet) break;
    if (isSite) siteWord = true;
    text = text.slice(0, tail.index).trim();
  }
  const crumbs = text.match(/(?:\s*[<＜]\s*[^<＜]{1,25}){1,4}$/);
  if (crumbs && crumbs.index > 0 && !/[\d%]/.test(crumbs[0]) && (siteWord || (crumbs[0].match(/[<＜]/g) || []).length >= 2))
    text = text.slice(0, crumbs.index).trim();
  return text;
}

// 한 조사(검토 1건)의 미비사항 코드
export function reviewCodes(result) {
  const kind = result.kind === "initial" ? "initial" : "citation";
  const codes = new Set();
  for (const f of result.findings || []) {
    if (f.outsidePdf || f.scope === "other") continue;
    if (f.id?.startsWith("check-")) {
      const code = CODES[kind][f.id.slice(6)];
      if (code && MISSING.has(f.status)) codes.add(code);
    } else if (f.status === "수치 불일치") codes.add("Q");
  }
  return codes;
}

// 여러 조사 기사도 시트에는 한 줄(시트 관례). 미비사항은 조사들의 코드를 합친다.
export function sheetRow(results, { now = new Date() } = {}) {
  const list = (Array.isArray(results) ? results : [results]).filter(Boolean);
  const main = list[0] || {};
  const article = main.article || {};
  const codes = new Set();
  for (const result of list) for (const code of reviewCodes(result)) codes.add(code);
  return {
    title: cleanTitle(article.title, article.outlet),
    url: String(article.url || "").trim(),
    checker: SHEET_CHECKER,
    outlet: String(article.outlet || "").trim(),
    published: publishedDate(article),
    processed: koreaDate(now),
    codes: [...codes].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).join(", "),
    note: list.some(r => r.kind === "initial") ? "최초" : "",
  };
}

// 담당자가 고친 값 점검. 문제 있으면 이유 글, 없으면 정리된 줄.
export function checkSheetRow(input) {
  const row = {};
  for (const key of ["title", "url", "checker", "outlet", "published", "processed", "codes", "note"])
    row[key] = String(input?.[key] ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, key === "url" ? 1000 : 300);
  if (!row.title) return { error: "기사 제목이 비어 있습니다." };
  if (!/^https?:\/\//i.test(row.url)) return { error: "기사 URL이 올바르지 않습니다." };
  for (const key of ["published", "processed"]) if (row[key] && !/^\d{4}-\d{2}-\d{2}$/.test(row[key])) return { error: "날짜는 2026-12-22처럼 적어 주세요." };
  if (row.codes && !/^[A-Z](?:\s*,\s*[A-Z])*$/.test(row.codes)) return { error: "미비사항은 코드표의 알파벳을 'W, P'처럼 적어 주세요." };
  // 시트가 수식으로 읽지 않게: 맨 앞 =,+,-,@ 막기
  for (const key of Object.keys(row)) if (/^[=+\-@]/.test(row[key])) row[key] = `'${row[key]}`;
  return { row };
}

// 같은 기사 주소 비교(Apps Script normal()과 같은 규칙): http/https, www.·m.(모바일), 끝의 / 와 # 뒤 무시, 사이트 이름만 대소문자 무시
export function sheetUrlKey(url) {
  const text = String(url || "").trim().replace(/#.*$/, "").replace(/\/+$/, "");
  const m = text.match(/^https?:\/\/(?:www\.|m\.|mobile\.)?([^/?]+)(.*)$/i);
  return m ? `https://${m[1].toLowerCase()}${m[2]}` : "";
}

// 대기 목록에 보여 줄 개수: 빨강(숫자)·누락/불일치(항목)·확인 필요(회색, 다른 조사 연보라 제외)
export function sheetCounts(results) {
  const counts = { red: 0, missing: 0, gray: 0, green: 0 };
  for (const result of results) for (const f of result.findings || []) {
    if (f.outsidePdf || f.scope === "other") continue;
    if (f.status === "수치 불일치") counts.red++;
    else if (f.id?.startsWith("check-") && MISSING.has(f.status)) counts.missing++;
    else if (f.status === "추가 확인 필요") counts.gray++;
    else if (f.status === "충족·일치") counts.green++;
  }
  return counts;
}
