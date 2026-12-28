// 2026-12-22: 자동 모드는 서버가 잠깐 멈추면(502·503·504·연결 끊김) 남은 기사를 '못 읽음'으로 넘기지 않고 기다렸다 다시 검토한다.
import { squeezeCode } from "./serversource.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const js = squeezeCode(await readFile(new URL("../webservice/public/automode.js", import.meta.url), "utf8")); // 2026-12-28 줄 정리 뒤: 띄어쓰기·세미콜론 없앤 글자로 비교
assert.ok(js.includes("st===502||st===503||st===504"), "502·503·504를 서버 멈춤으로 본다");
assert.ok(js.includes("fetch('/healthz'"), "서버가 켜졌는지 /healthz로 확인한다");
assert.ok(js.includes("Date.now()+180_000"), "최대 3분 기다린다");
assert.ok(js.includes(squeezeCode("const data=await postReview(body);")), "검토 요청은 기다림·재시도를 거친다");
assert.equal((js.match(/fetch\(.\/api\/reviews.,\{method:.POST./g) || []).length, 2, "자동 검토 한 곳 + [다시 검토] 단추 한 곳");
assert.ok(js.includes(squeezeCode("if(autoStop||serverGone){pending.push(k)")), "3분 넘게 멈추면 남은 기사는 이어서 검토로 남긴다");
assert.ok(js.includes(squeezeCode("attempt===0&&(await waitServer()))continue")), "다시 시도는 한 번만");
console.log("server_wait_1222 ok");
