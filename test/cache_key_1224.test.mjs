// 같은 앞부분 할인 표시·토큰 셈(2026-12-24)
import assert from "node:assert/strict";
import { promptCacheKey, chatBody, addUsage } from "../webservice/lib/ai.mjs";

const body = tasks => ({ model: "gpt-5.4-mini", messages: [{ role: "system", content: "설명서" }, { role: "user", content: JSON.stringify({ tables: "표".repeat(5000), tasks }) }] });
// 표가 같으면 묻는 숫자가 달라도 같은 표시(같은 곳으로 보내 할인)
assert.equal(promptCacheKey(body([1])), promptCacheKey(body([2])));
// 다른 모델·다른 설명서면 다른 표시
assert.notEqual(promptCacheKey(body([1])), promptCacheKey({ ...body([1]), model: "gpt-5.4" }));
assert.match(JSON.parse(chatBody(body([1]))).prompt_cache_key, /^nesdc-[0-9a-f]{24}$/);
// 그림 질문(내용이 배열)도 글 부분으로 표시를 만든다
assert.ok(promptCacheKey({ model: "m", messages: [{ role: "system", content: "s" }, { role: "user", content: [{ type: "text", text: "t" }, { type: "image_url" }] }] }));
process.env.NESDC_AI_CACHE_KEY = "0";
assert.equal(JSON.parse(chatBody(body([1]))).prompt_cache_key, undefined);
delete process.env.NESDC_AI_CACHE_KEY;
// 토큰 셈: chat/completions·responses 모양 둘 다
const u = {};
addUsage(u, { usage: { prompt_tokens: 3200, completion_tokens: 70, prompt_tokens_details: { cached_tokens: 2944 } } });
addUsage(u, { usage: { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 0 } } });
addUsage(u, {});
assert.deepEqual(u, { prompt: 3300, completion: 80, cached: 2944 });
console.log("cache_key_1224 ok");
