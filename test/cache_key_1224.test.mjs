// 토큰 셈(2026-12-24): 보낸 글·받은 답·OpenAI가 자동 할인한 앞부분(cached)
import assert from "node:assert/strict";
import { addUsage } from "../webservice/lib/ai.mjs";
const u = {};
addUsage(u, { usage: { prompt_tokens: 3200, completion_tokens: 70, prompt_tokens_details: { cached_tokens: 2944 } } });
addUsage(u, { usage: { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 0 } } });
addUsage(u, {});
assert.deepEqual(u, { prompt: 3300, completion: 80, cached: 2944 });
console.log("cache_key_1224 ok");
