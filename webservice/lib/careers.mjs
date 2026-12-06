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
