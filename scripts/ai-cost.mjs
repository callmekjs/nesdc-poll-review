// AI 비용표(2026-12-28, 친구 점검표 C-01): 운영 서버의 비용 장부(/api/ai-cost)를 의견 전용 열쇠로 읽어 날짜별·기능별로 보여 준다.
//   node scripts/ai-cost.mjs          최근 14일
//   node scripts/ai-cost.mjs 30       최근 30일
// 금액은 OpenAI 공식 가격표로 계산한 추정이다(webservice/lib/aibudget.mjs PRICES). 실제 청구서와 다를 수 있다.
// 장부는 2026-12-28 배포부터 쌓인다. 그 전 기록은 없다.
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = (process.env.FEEDBACK_URL || "https://nesdc-poll-review-production.up.railway.app").replace(/\/+$/, "");
const tokenFile = process.env.FEEDBACK_TOKEN_FILE || join(root, "feedback-inbox", ".token");
const token = (process.env.FEEDBACK_TOKEN || await readFile(tokenFile, "utf8").catch(() => "")).trim();
if (!token) { console.error(`의견 전용 열쇠가 없습니다(${tokenFile}).`); process.exit(1); }
const days = Math.min(60, Math.max(1, Number(process.argv[2]) || 14));

const response = await fetch(`${server}/api/ai-cost?days=${days}`, { redirect: "manual", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60000) });
if (!response.ok || !(response.headers.get("content-type") || "").includes("json")) { console.error(`비용 장부를 읽지 못했습니다(HTTP ${response.status}).`); process.exit(1); }
const book = await response.json();

// 기능 이름(장부의 단계 이름 → 쉬운 말)
const NAMES = {
  evidence: "근거 찾기", numberCheck: "숫자 칸 확인", numberRescue: "숫자 다시 묻기", imageCheck: "그림 숫자 읽기", imageRescue: "그림 다시 읽기",
  careerCheck: "후보 경력 검색", pageRead: "못 읽은 쪽 읽기", "redCheck.numbers": "빨강 다시 읽기(숫자)", "redCheck.missing": "빨강 다시 읽기(누락)",
  "initial.ai": "최초 공표 기사 비교", autoSearch: "자동 모드 기사 찾기", autoInitial: "자동 모드 최초 공표 찾기",
};
const name = step => NAMES[step] || step;
const usd = n => `$${n.toFixed(n < 1 ? 3 : 2)}`;
const tokens = n => n >= 1e6 ? `${(n / 1e6).toFixed(2)}백만` : n >= 1e3 ? `${Math.round(n / 1e3)}천` : String(n);

const entries = Object.entries(book.days || {});
console.log(`AI 비용표 · 최근 ${days}일 · 하루 상한 ${book.limitUsd ? `${book.limitUsd}달러` : "없음"} · 가격표 ${book.pricing} (추정)`);
if (!entries.length) { console.log("아직 장부에 기록이 없습니다(2026-12-28 배포 뒤 검토부터 쌓입니다)."); process.exit(0); }

console.log("\n[날짜별]");
for (const [day, d] of entries) console.log(`  ${day}  ${usd(d.usd).padStart(8)}  검토 ${d.reviews}건${d.reviews ? ` · 건당 ${usd(d.usd / d.reviews)}` : ""}${day === book.today ? "  (오늘)" : ""}`);

const sum = {};
for (const [, d] of entries) for (const [key, row] of Object.entries(d.steps || {})) {
  const [step, model] = key.split("|");
  const s = sum[`${name(step)} · ${model}`] ||= { calls: 0, prompt: 0, cached: 0, completion: 0, searches: 0, usd: 0 };
  for (const k of Object.keys(s)) s[k] += row[k] || 0;
}
const total = Object.values(sum).reduce((n, s) => n + s.usd, 0);
console.log(`\n[기능별 합계] 전체 ${usd(total)}`);
for (const [label, s] of Object.entries(sum).sort((a, b) => b[1].usd - a[1].usd)) {
  const share = total ? Math.round(s.usd / total * 100) : 0;
  console.log(`  ${label.padEnd(30)} ${usd(s.usd).padStart(8)} ${String(share).padStart(3)}%  · 검토 ${s.calls}건에서 · 보낸 글 ${tokens(s.prompt)}(할인 ${tokens(s.cached)}) · 받은 답 ${tokens(s.completion)}${s.searches ? ` · 웹 검색 ${s.searches}번` : ""}`);
}
