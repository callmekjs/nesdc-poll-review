// AI 답 저장소(2026-12-30 담당자: "한 번 AI가 돌렸어도 지금 업데이트된 것이 다 적용되게"):
// 같은 질문이면 저장한 답(토큰 0)을, 지시문·글이 바뀌면 새로 묻는다. 웹 검색·잘린 답·실패 답은 저장하지 않는다.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installAiAnswerCache, cacheableAiRequest, completeAnswer } from "../webservice/lib/aicache.mjs";

const base = "https://api.example.test/v1";
const dir = await mkdtemp(join(tmpdir(), "aicache-"));
let calls = 0;
let reply = n => ({ choices: [{ finish_reason: "stop", message: { content: `답${n}` } }], usage: { prompt_tokens: 100, completion_tokens: 10 } });
const fakeFetch = async (url, init) => { calls++; return new Response(JSON.stringify(reply(calls)), { status: 200, headers: { "content-type": "application/json" } }); };
const target = {};
const restore = installAiAnswerCache({ dir, base, fetchImpl: fakeFetch, target });
const post = body => target.fetch(`${base}/chat/completions`, { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
const settle = () => new Promise(r => setTimeout(r, 50));

try {
  // 1) 처음 질문은 AI에게 묻고, 같은 질문은 저장한 답(토큰 0)
  const first = await post({ model: "m", messages: [{ role: "user", content: "질문 A" }] });
  assert.equal(first.choices[0].message.content, "답1");
  await settle();
  const again = await post({ model: "m", messages: [{ role: "user", content: "질문 A" }] });
  assert.equal(calls, 1, "같은 질문은 다시 묻지 않는다");
  assert.equal(again.choices[0].message.content, "답1");
  assert.equal(again.usage.prompt_tokens, 0, "저장한 답은 비용 장부에 0으로");
  assert.equal(again.nesdc_cached, true);

  // 2) 지시문(글)이 바뀌면 새 질문
  const changed = await post({ model: "m", messages: [{ role: "user", content: "질문 A (고친 지시문)" }] });
  assert.equal(calls, 2);
  assert.equal(changed.choices[0].message.content, "답2");
  // 모델이 바뀌어도 새 질문
  await post({ model: "m2", messages: [{ role: "user", content: "질문 A" }] });
  assert.equal(calls, 3);

  // 3) 웹 검색(tools)을 쓰는 요청은 저장하지 않는다(자동 모드 기사 찾기·경력 검색은 늘 새로)
  const search = { model: "m", input: "기사 찾기", tools: [{ type: "web_search" }] };
  await target.fetch(`${base}/responses`, { method: "POST", body: JSON.stringify(search) });
  await settle();
  await target.fetch(`${base}/responses`, { method: "POST", body: JSON.stringify(search) });
  assert.equal(calls, 5);

  // 4) 글자 수 한도로 잘린 답은 저장하지 않는다
  reply = n => ({ choices: [{ finish_reason: "length", message: { content: `잘림${n}` } }], usage: {} });
  await post({ model: "m", messages: [{ role: "user", content: "긴 질문" }] });
  await settle();
  await post({ model: "m", messages: [{ role: "user", content: "긴 질문" }] });
  assert.equal(calls, 7);

  // 5) OpenAI가 아닌 주소·GET은 그대로 지나간다
  assert.equal(cacheableAiRequest("https://news.example/a", { method: "POST", body: "{}" }, base), false);
  assert.equal(cacheableAiRequest(`${base}/chat/completions`, { method: "GET" }, base), false);
  assert.equal(completeAnswer({ error: { message: "x" } }), false);
  assert.equal(completeAnswer({ output: [], status: "incomplete" }), false);

  const saved = (await readdir(dir)).filter(n => n.startsWith("aians-"));
  assert.equal(saved.length, 3, "저장된 답: 질문 A·고친 지시문·모델 m2");
  restore();
  assert.equal(target.fetch, fakeFetch);
  console.log("ai_answer_cache_1230: 통과");
} finally {
  await rm(dir, { recursive: true, force: true });
}
