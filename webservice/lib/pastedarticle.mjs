// 기사 본문 직접 붙여넣기(2026-12-07 담당자 의견: "한국경제에서 가입하라고 해서 PDF도 못 만든다. 그럴 때는 내가 가서
// copy paste하게 만들어서 pdf1~3 비교가 가능하게"). 사이트가 막혀(가입 요구·HTTP 404) 주소로 기사를 못 불러올 때,
// 담당자가 기사 화면에서 복사한 글을 그대로 기사 본문으로 쓴다. 주소를 함께 넣으면 기록에만 남기고 접속하지 않는다.
export const PASTE_LIMITS = { minChars: 50, maxChars: 200_000 };

export function pastedArticle(raw, url = null) {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\r\n?/g, "\n").replace(/[   ]/g, " ").replace(/[​﻿]/g, "")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return null;
  const letters = text.replace(/\s+/g, "").length;
  if (letters < PASTE_LIMITS.minChars) throw new Error(`붙여 넣은 기사 본문이 ${letters}자뿐입니다. 기사 제목부터 본문 끝(조사 개요 문단)까지 복사해 넣어 주세요.`);
  if (text.length > PASTE_LIMITS.maxChars) throw new Error("붙여 넣은 기사 본문이 너무 깁니다(20만 자 초과). 기사 부분만 복사해 넣어 주세요.");
  const title = text.split("\n").map(line => line.trim()).find(Boolean).slice(0, 120);
  return { text, title, ...(url ? { url } : {}), source: "paste" };
}

// 주소로 기사를 못 불러왔을 때 붙여넣기 칸을 알려 주는 안내 문구
export const PASTE_HINT = "사이트가 가입을 요구하거나 막아 둔 기사라면, 기사 화면에서 본문을 복사해 '기사 본문 붙여넣기' 칸에 넣고 다시 검토하세요.";
