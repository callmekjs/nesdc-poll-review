// 2026-12-06 담당자 의견(강원일보 17070 질문지 문6): 후보 보기의 '현/전 경력'이 사실인지 AI가 인터넷으로 반드시 확인.
// 설계 docs/superpowers/specs/2026-12-06-candidate-career-check-design.md
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findCareerLines } from "../webservice/lib/careers.mjs";

const fixture = new URL("./fixtures/career-17070-questionnaire.txt", import.meta.url);
const q = text => ({ pages: [{ text }] });

// Task 1: 경력 줄 찾기
const lines = findCareerLines(q(readFileSync(fixture, "utf8")));
assert.deepEqual(lines.map(l => [l.name, l.tense, l.career]), [
  ["강삼영", "현", "강원민주진보교육감단일후보(강삼영, 최승기 참여 단일화추진위선출)"],
  ["박현숙", "현", "한라대학교 조교수"],
  ["신경호", "현", "반전교조연대 단일후보(신경호,유대균,조백송,김익중 참여)"],
  ["최광익", "전", "강원도교육감직인수위원장"],
]);
assert.ok(lines.every(l => l.question === "문6" && /강원특별자치도교육감 선거/.test(l.election)), JSON.stringify(lines[0]));
assert.deepEqual(lines.map(l => l.id), ["career-1", "career-2", "career-3", "career-4"]);
assert.equal(findCareerLines(q("문8. 이번 태백시장 선거에\n 1) 더불어민주당 김동구\n 2) 국민의힘 이상호\n 98) 투표할 후보가 없다")).length, 0);
const two = findCareerLines(q("문3. 이번 ○○시장 선거에 다음 후보들이\n 1) 국민의힘 홍길동 현 ○○시의원, 전 ○○구청장"));
assert.deepEqual(two.map(l => [l.party, l.name, l.tense, l.career]), [["국민의힘", "홍길동", "현", "○○시의원"], ["국민의힘", "홍길동", "전", "○○구청장"]]);
assert.deepEqual(findCareerLines(q("문1. 정당 지지도\n 1) 더불어민주당\n 2) 국민의힘")), []);
assert.deepEqual(findCareerLines(null), []);
const many = findCareerLines(q("문2. 이번 ○○시장 선거에\n" + Array.from({ length: 31 }, (_, i) => ` ${i + 1}) 홍길${String.fromCharCode(44032 + i)} 현 ○○위원${i}`).join("\n")));
assert.equal(many.length, 31);
assert.ok(!many[29].overLimit && many[30].overLimit);
console.log("career_check_1206 task1 ok");
