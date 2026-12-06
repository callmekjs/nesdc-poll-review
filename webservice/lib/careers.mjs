// 질문지 후보자 경력 사실 확인(2026-12-06 담당자 의견, 강원일보 17070 문6 "박현숙 현 한라대학교 조교수").
// 프로그램이 경력 줄을 뽑고(findCareerLines), AI 웹 검색 답의 근거가 그 페이지에 정말 있는지 확인한다(groundCareerAnswer).
// 설계: docs/superpowers/specs/2026-12-06-candidate-career-check-design.md — 빨강은 쓰지 않는다.

export const CAREER_LIMIT = 30;

const QUESTION_HEAD = /^\s*(문\s*\d+(?:-\d+)?)\s*[.)]\s*(.*)$/;
// 보기 줄: "2) 박현숙 현 한라대학교 조교수", "1) 국민의힘 홍길동 현 ○○시의원, 전 ○○구청장"
const OPTION = /^\s*\d{1,2}\)\s*(?:((?:[가-힣]+당|국민의힘|무소속))\s+)?([가-힣]{2,4})\s+(현|전)\s+(.+?)\s*$/;

// 괄호 밖의 ", 현 " · ", 전 "에서만 나눈다("(강삼영, 최승기 참여 …)" 안의 쉼표는 그대로).
function splitCareers(firstTense, rest) {
  const parts = [];
  let depth = 0, start = 0, tense = firstTense;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if ("(（[".includes(ch)) depth++;
    else if (")）]".includes(ch)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && (ch === "," || ch === "，")) {
      const next = /^\s*(현|전)\s+/.exec(rest.slice(i + 1));
      if (next) {
        parts.push({ tense, career: rest.slice(start, i).trim() });
        tense = next[1]; start = i + 1 + next[0].length; i = start - 1;
      }
    }
  }
  parts.push({ tense, career: rest.slice(start).trim() });
  return parts.filter(p => p.career);
}

/** 질문지에서 '이름 현/전 경력' 보기 줄을 뽑는다. */
export function findCareerLines(questionnaire) {
  const text = (questionnaire?.pages || []).map(p => p?.text || "").join("\n");
  const out = [], seen = new Set();
  let question = "", election = "";
  for (const raw of text.split(/\r?\n/)) {
    const head = QUESTION_HEAD.exec(raw);
    if (head) {
      question = head[1].replace(/\s+/g, "");
      election = /이번\s*(.+?선거)/.exec(head[2])?.[1].trim() || "";
      continue;
    }
    const line = raw.replace(/\[\s*PROG[^\]]*\]/gi, "").replace(/\s+$/, "");
    const m = OPTION.exec(line);
    if (!m) continue;
    for (const { tense, career } of splitCareers(m[3], m[4])) {
      const key = `${m[2]}|${tense}|${career}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const item = { id: `career-${out.length + 1}`, question, election, name: m[2], party: m[1] || null, tense, career, raw: line.trim() };
      if (out.length >= CAREER_LIMIT) item.overLimit = true;
      out.push(item);
    }
  }
  return out;
}

// 비교용: 공백·따옴표·말줄임표를 지운다(AI가 근거 문장을 옮기며 흔히 바꾸는 부분).
const flat = text => String(text || "").replace(/[\s"'“”‘’「」『』]|…|\.{3}/g, "");

// 경력의 핵심 낱말(2026-12-06 최종 검토로 강화): 괄호 밖 부분을 공백으로 나눈 토막이 **모두** 근거 문장에 있어야 한다.
// 토막은 띄어쓰기를 지우고 비교한다("강원도교육감직인수위원장" ↔ "강원도교육감직 인수위원장"). '○○대학교'는 '○○대'도 인정.
// 괄호 안 설명("강삼영, 최승기 참여 …")은 요구하지 않고, 붙여 쓴 꼬리 '단일후보'는 따로 떼어 본다.
function careerParts(career) {
  const outside = String(career || "").replace(/\([^)]*\)|（[^）]*）/g, " ");
  return outside.split(/[\s,·/]+/).filter(t => t.length >= 2).flatMap(t => {
    const tail = /^(.{2,}?)(단일후보|후보)$/.exec(t);
    return tail ? [tail[1], tail[2]] : [t];
  }).map(t => [t, ...(/대학교$/.test(t) ? [t.replace(/대학교$/, "대")] : [])]);
}

// 이름이 근거 문장 안에 '한 사람 이름'으로 있는지: 앞이 한글이 아니고, 뒤가 한글이 아니거나 조사·호칭으로 시작.
const AFTER_NAME = /^(?:은|는|이|가|을|를|의|와|과|도|씨)(?![가-힣])|^(?:후보|예비후보|교수|위원장|전|현)/;
function nameInQuote(name, quote) {
  const text = String(quote || "").replace(/\s+/g, " ");
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] || "", after = text.slice(at + name.length);
    if (/[가-힣]/.test(before)) continue;
    if (!/^[가-힣]/.test(after) || AFTER_NAME.test(after)) return true;
  }
  return false;
}

/**
 * AI 답의 근거 문장이 그 페이지에 정말 있는지 확인해 판정을 확정하거나 내린다.
 * @param {{name:string, tense:string, career:string}} line
 * @param {{verdict:string, quote:string, url:string, note?:string}|null} answer
 * @param {string|null} pageText 링크 본문(못 열었으면 null)
 */
export function groundCareerAnswer(line, answer, pageText) {
  if (!answer || !["confirmed", "different", "not_found"].includes(answer.verdict)) {
    return { status: "확인 못 함", quote: "", url: "", note: "", reason: "AI 답을 읽지 못했습니다." };
  }
  const base = { quote: String(answer.quote || ""), url: String(answer.url || ""), note: String(answer.note || "") };
  const notFound = reason => ({ ...base, status: "못 찾음", reason });
  if (answer.verdict === "not_found") return notFound("AI가 인터넷에서 이 경력을 확인할 자료를 찾지 못했습니다.");
  if (!base.url || !base.quote) return notFound("AI가 근거 문장이나 링크를 내지 않았습니다.");
  if (pageText == null) return notFound("근거 링크를 열지 못해 근거 문장을 확인하지 못했습니다.");
  const page = flat(pageText), quote = flat(base.quote);
  if (!page.includes(flat(line.name))) return notFound(`근거 페이지에 '${line.name}' 이름이 없습니다.`);
  if (!quote || !page.includes(quote)) return notFound("AI가 낸 근거 문장이 링크 페이지에 없습니다.");
  if (answer.verdict === "different") return { ...base, status: "다르게 나옴", reason: "" };
  // 이름은 근거 문장 안에 한 사람 이름으로 있어야 한다(같은 페이지 다른 사람의 직책·'김철수' 속 '김철' 방지).
  if (!nameInQuote(line.name, base.quote)) return notFound("근거 문장 안에 후보 이름이 없습니다.");
  const missing = careerParts(line.career).filter(alts => !alts.some(t => quote.includes(flat(t))));
  if (missing.length) return notFound(`근거 문장에 질문지 경력의 '${missing.map(a => a[0]).join("', '")}'이(가) 없습니다.`);
  return { ...base, status: "확인됨", reason: "" };
}

/** 내려받는 크기 상한(2026-12-06 최종 검토): content-length를 먼저 보고, 받으면서 넘으면 끊고 null. */
export async function readBodyLimited(response, max, binary = false) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) { await response.body?.cancel().catch(() => {}); return null; }
  const chunks = []; let size = 0;
  const reader = response.body?.getReader();
  if (!reader) return binary ? Buffer.alloc(0) : "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const buffer = Buffer.concat(chunks);
  return binary ? buffer : buffer.toString("utf8");
}
