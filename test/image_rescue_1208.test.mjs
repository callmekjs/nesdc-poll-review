// 그림 다시 읽기(2026-12-08): mini가 읽고 회색으로 남은 그림만 gpt-5로 다시 읽고, 초록이 된 숫자만 같은 그림·같은 값의 회색 숫자에 옮긴다.
import assert from "node:assert/strict";
import { imagesToRescue, mergeImageRescue } from "../webservice/lib/aiimages.mjs";
import { rescueModel } from "../webservice/lib/ai.mjs";

const pdf = (row, column) => ({ role: "statistics", page: 3, rect: [0, 0, 1, 1], quote: "x", tableId: "t1", row, column });
const f = (id, index, raw, status, extra = {}) => ({ id, item: `그림 ${index + 1} 수치`, status, article: null, pdf: null, image: { index, raw, label: extra.label || "" }, detail: "", ...extra });

const old = [
  f("a", 0, "42.7%", "추가 확인 필요", { label: "민주당 11월 4주" }),          // mini가 색을 바꿔 읽어 회색
  f("b", 0, "32.2%", "추가 확인 필요", { label: "국민의힘 11월 4주" }),
  f("c", 0, "10.0%", "충족·일치", { pdf: pdf("전체", "조국혁신당") }),           // 이미 초록: 그대로
  f("d", 0, "5.0%", "추가 확인 필요", { outsidePdf: true, changeKind: "prior" }), // 연보라: 그대로
  f("e", 1, "18.0%", "추가 확인 필요"),                                        // 다른 그림: 다시 읽어도 초록 아님
  f("g", 0, "7.0%", "추가 확인 필요"),                                         // 다시 읽은 결과에서 같은 값이 두 칸 → 모름
];
assert.deepEqual([...imagesToRescue(old)].sort(), [0, 1], "회색이 남은 그림만");
assert.deepEqual([...imagesToRescue([old[2], old[3]])], [], "초록·연보라만 있으면 다시 읽지 않음");
const again = [
  f("x1", 0, "42.7%", "충족·일치", { label: "더불어민주당", pdf: pdf("전체", "더불어민주당"), expected: "42.7", detail: "AI 그림 확인 일치: 민주당" }),
  f("x2", 0, "32.2%", "충족·일치", { label: "국민의힘", pdf: pdf("전체", "국민의힘"), expected: "32.2", detail: "AI 그림 확인 일치: 국힘" }),
  f("x3", 0, "10.0%", "충족·일치", { pdf: pdf("전체", "조국혁신당") }),
  f("x4", 0, "5.0%", "충족·일치", { pdf: pdf("전체", "개혁신당") }),
  f("x5", 1, "18.0%", "수치 불일치", { pdf: pdf("전체", "무당층") }),
  f("x6", 0, "7.0%", "충족·일치", { pdf: pdf("전체", "진보당") }),
  f("x7", 0, "7.0%", "충족·일치", { pdf: pdf("전체", "기타") }),
];
assert.equal(mergeImageRescue(old, again, "gpt-5"), 2);
assert.equal(old[0].status, "충족·일치"); assert.equal(old[0].pdf.column, "더불어민주당"); assert.equal(old[0].aiRescue, "gpt-5");
assert.match(old[0].detail, /gpt-5로 그림을 다시 읽었습니다/);
assert.equal(old[0].id, "a", "번호는 그대로");
assert.equal(old[1].pdf.column, "국민의힘");
assert.equal(old[2].pdf.column, "조국혁신당", "이미 초록은 그대로");
assert.equal(old[3].status, "추가 확인 필요"); assert.equal(old[3].outsidePdf, true, "연보라는 그대로");
assert.equal(old[4].status, "추가 확인 필요", "다시 읽어 빨강이어도 빨강을 만들지 않음");
assert.equal(old[5].status, "추가 확인 필요", "같은 값 두 칸이면 회색 그대로");
// 이미 초록 숫자가 가리키는 칸은 다시 쓰지 않는다.
{
  const before = [f("p", 0, "10.0%", "충족·일치", { pdf: pdf("전체", "조국혁신당") }), f("q", 0, "10.0%", "추가 확인 필요")];
  assert.equal(mergeImageRescue(before, [f("y", 0, "10.0%", "충족·일치", { pdf: pdf("전체", "조국혁신당") })], "gpt-5"), 0);
}
// 다시 읽기 모델: 12-13 끔(gpt-5 종료) → 12-15 기본 gpt-5.4로 다시 켬. mini 뒤에만 큰 모델로.
assert.equal(rescueModel("gpt-5.4-mini"), "gpt-5.4");
process.env.NESDC_AI_RESCUE_MODEL = "gpt-5.5";
assert.equal(rescueModel("gpt-5.4-mini"), "gpt-5.5");
assert.equal(rescueModel("gpt-5.5"), null);
delete process.env.NESDC_AI_RESCUE_MODEL;
console.log("image rescue 1208 ok");
