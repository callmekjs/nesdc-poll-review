// AI 답 저장소(2026-12-30 담당자: "한 번 AI가 돌렸어도 지금 업데이트된 것이 다 적용되게").
// 프로그램 규칙을 고친 뒤 옛 기사를 다시 판정할 때, AI에게 '똑같은 질문'(같은 주소·같은 모델·같은 지시문·같은 글)을 하면
// 저장해 둔 답을 그대로 돌려준다 → 판정은 최신 규칙으로, AI 비용은 0. 지시문이나 보내는 글이 조금이라도 바뀌면 새 질문이라 새로 묻는다.
// OpenAI로 가는 모든 요청(숫자 칸 확인·다시 묻기·그림 읽기·선거 문항·최초 공표 비교·근거 찾기·빨강 다시 읽기)이 fetch를 지나므로
// 그 입구 한 곳에서 처리한다. 웹 검색(tools)을 쓰는 요청(자동 모드 기사 찾기·경력 검색)은 늘 새 결과가 필요해 저장하지 않는다.
// 저장한 답을 쓸 때는 usage(토큰 수)를 0으로 바꿔 돌려준다 — 비용 장부에 이중으로 적히지 않게. 끄기: NESDC_AI_ANSWER_CACHE=0.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, utimes } from "node:fs/promises";
import { join } from "node:path";

const ZERO_USAGE = { prompt_tokens: 0, completion_tokens: 0, input_tokens: 0, output_tokens: 0, total_tokens: 0 };

/** 저장해도 되는 요청인지: OpenAI 주소의 chat/completions·responses POST이고 웹 검색 도구가 없을 때만. */
export function cacheableAiRequest(url, init, base) {
  if (!init || String(init.method || "GET").toUpperCase() !== "POST" || typeof init.body !== "string") return false;
  if (url !== `${base}/chat/completions` && url !== `${base}/responses`) return false;
  try {
    const body = JSON.parse(init.body);
    return !(Array.isArray(body.tools) && body.tools.length);
  } catch { return false; }
}

/** 끝까지 받은 답만 저장한다(글자 수 한도로 잘린 답·빈 답은 다음에 다시 묻는다). */
export function completeAnswer(data) {
  if (!data || typeof data !== "object" || data.error) return false;
  if (Array.isArray(data.choices)) return data.choices.length > 0 && data.choices.every(c => c.finish_reason !== "length" && c.message);
  if (Array.isArray(data.output)) return data.status === undefined || data.status === "completed";
  return false;
}

export const aiAnswerKey = (url, body) => createHash("sha256").update(url).update("\n").update(body).digest("hex");

/**
 * fetch를 감싸 AI 답 저장소를 붙인다. 원래 fetch를 돌려받으려면 반환된 함수를 부른다.
 * @param {{dir:string, base:string, fetchImpl?:typeof fetch, onHit?:(url:string)=>void}} options
 */
export function installAiAnswerCache({ dir, base, fetchImpl = globalThis.fetch, onHit = null, target = globalThis }) {
  const original = fetchImpl;
  const file = key => join(dir, `aians-${key}.json`);
  target.fetch = async function cachedFetch(input, init) {
    const url = typeof input === "string" ? input : input?.url;
    if (!cacheableAiRequest(url, init, base)) return original(input, init);
    const key = aiAnswerKey(url, init.body);
    try {
      const saved = await readFile(file(key), "utf8");
      const data = JSON.parse(saved);
      const now = new Date();
      utimes(file(key), now, now).catch(() => {}); // 쓰는 답은 7일 정리(lib/retention.mjs)에서 지우지 않게
      onHit?.(url);
      return new Response(JSON.stringify({ ...data, usage: ZERO_USAGE, nesdc_cached: true }), { status: 200, headers: { "content-type": "application/json" } });
    } catch { /* 저장한 답 없음 → 새로 묻는다 */ }
    const response = await original(input, init);
    if (response.ok) {
      response.clone().json().then(async data => {
        if (!completeAnswer(data)) return;
        await mkdir(dir, { recursive: true });
        await writeFile(file(key), JSON.stringify(data));
      }).catch(() => {});
    }
    return response;
  };
  return () => { target.fetch = original; };
}
