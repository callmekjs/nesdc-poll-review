// 2026-12-29 담당자 결정: 선거 문항(정당 지지도·차기 총선·차기 대선)은 단어가 아니라 AI가 맥락으로 판단한다(lib/aielection.mjs).
// AI가 낸 근거 문장은 기사에 그대로 있어야 한다. 'yes'인데 근거가 기사에 없으면 '애매'(대상으로 둠). 실패는 unavailable.
import assert from "node:assert/strict";
import { judgeElectionWithAi, ELECTION_SYSTEM } from "../webservice/lib/aielection.mjs";

const text = "리얼미터 조사에서 정당 지지도는 더불어민주당 41.2%, 국민의힘 30.1%였다. 이 대통령 국정수행 긍정 평가는 31.0%였다.";
const fake = answer => async payload => { fake.last = payload; return { choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 900, completion_tokens: 80 } }; };

let r = await judgeElectionWithAi(text, "", { model: "gpt-5.4-mini", request: fake({ election: "yes", items: ["정당 지지도"], evidence: ["“정당 지지도는 더불어민주당 41.2%, 국민의힘 30.1%였다.” / 지어낸 문장"], reason: "정당 지지도 결과" }) });
assert.equal(r.election, "yes");
assert.match(r.evidence, /정당 지지도는 더불어민주당 41\.2%/);
assert.equal(r.usage.prompt, 900);
assert.match(JSON.stringify(fake.last.messages), /정당 지지도|차기 총선|차기 대선/);
assert.match(ELECTION_SYSTEM, /대통령 국정수행 평가/);

r = await judgeElectionWithAi(text, "", { model: "gpt-5.4-mini", request: fake({ election: "yes", items: ["차기 대선"], evidence: ["A 후보가 차기 대선 적합도 1위(25%)"], reason: "x" }) });
assert.equal(r.election, "unsure", "근거가 기사에 없으면 애매");

r = await judgeElectionWithAi(text, "", { model: "gpt-5.4-mini", request: fake({ election: "no", items: [], evidence: [], reason: "국정 평가만" }) });
assert.equal(r.election, "no");

r = await judgeElectionWithAi(text, "", { model: "gpt-5.4-mini", request: async () => { throw new Error("OpenAI HTTP 500"); } });
assert.equal(r.state, "unavailable");
console.log("ai_election_1229 ok");
