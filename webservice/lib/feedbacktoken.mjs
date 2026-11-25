// 의견 전용 열쇠(2026-11-25): 매일 아침 자동 확인 작업이 로그인 없이 '새 의견'만 가져가게 한다.
// 열쇠 원래 값은 담당자 컴퓨터의 feedback-inbox/.token 에만 있고, 여기에는 그 값의 지문(SHA-256)만 둔다.
// 열쇠를 바꾸거나 끊으려면 아래 목록을 고쳐 배포한다. 시험·임시용으로는 환경변수 FEEDBACK_TOKEN_SHA256(쉼표 목록)도 받는다.
import { createHash, timingSafeEqual } from "node:crypto";

export const FEEDBACK_TOKEN_HASHES = [
  "4e58523f52330a5663ab4254d02b082dfe36a1522e1db6bd2d715a8da2a54f8a", // 2026-11-25 담당자 PC(C:NESDC_projecteedback-inbox.token)
];

// 열쇠로 열 수 있는 곳: 새 의견 수 보기, 새 의견 꾸러미 받기(server.mjs에서 '새 의견만'으로 고정)
const ROUTES = new Set(["GET /api/notes/counts", "POST /api/feedback-bundle"]);

export function allowedHashes() {
  const extra = String(process.env.FEEDBACK_TOKEN_SHA256 || "").split(",").map(s => s.trim().toLowerCase());
  return [...FEEDBACK_TOKEN_HASHES, ...extra].filter(h => /^[0-9a-f]{64}$/.test(h));
}

/** 요청이 의견 전용 열쇠를 가진 자동 확인 작업이면 true */
export function feedbackAgent(req, hashes = allowedHashes()) {
  if (!hashes.length || !ROUTES.has(`${req.method} ${req.path}`)) return false;
  const match = /^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(req.headers.authorization || "");
  if (!match) return false;
  const given = createHash("sha256").update(match[1]).digest();
  return hashes.some(hex => timingSafeEqual(given, Buffer.from(hex, "hex")));
}
