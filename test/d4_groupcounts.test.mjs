// D4(2026-12-03 담당자 결정): 기사의 집단 사람 수("중도층(390명)")를 결과통계표의 '가중값 적용 사례수'와 대조한다.
// 같으면 초록, 다르면 회색(빨강 금지). 담당자 의견: "중도층(390명),보수층(310명),진보층(199명),무당층(168명) 이런거 못잡네,
// 가중값 적용 사례수에 있는데 아쉽다" (올리서치 17386, 표마다 줄 끝에 "(조사완료) (가중값)" 괄호 사례수).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewSources } from "../webservice/lib/review.mjs";
import { groupCountRows } from "../webservice/lib/groupcounts.mjs";

const bundle = join(import.meta.dirname, "..", "feedback-inbox", "auto-20261202-194920-68824c80", "사례_17386_e60a38ab", "review.json");
let saved;
try { saved = JSON.parse(readFileSync(bundle, "utf8")); } catch { console.log("D4 시험: 의견 꾸러미가 없어 건너뜀"); process.exit(0); }

// 1) 괄호 사례수 줄 읽기
const rows = groupCountRows(saved.pdfs.statistics);
const find = label => rows.find(r => r.label === label);
assert.deepEqual([find("중도").completed, find("중도").weighted], [392, 390]);
assert.deepEqual([find("지지정당없음").completed, find("지지정당없음").weighted], [166, 168]);
assert.ok(find("중도").rect && find("중도").page, "가중값 숫자의 위치");

// 2) 실제 기사: 담당자가 말한 숫자 모두 초록
const text = saved.article.text;
const findings = reviewSources({ article: { text }, pdfs: saved.pdfs, kind: "citation" });
const at = (near, quote) => { const s = text.indexOf(quote, text.indexOf(near)); return findings.find(f => f.article?.start === s); };
for (const [near, quote] of [["중도층(390명)", "390명"], ["보수층(310명)", "310명"], ["진보층(199명)", "199명"], ["무당층(168명)", "168명"],
  ["내란에 해당한다고 본 응답층", "497명"], ["내란에 해당하지 않는다고 본 응답층", "461명"], ["가중값 적용 기준 544명", "544명"],
  ["'매우 잘하고 있다'는 응답층", "209명"], ["'잘하는 편'이라고 답한 응답층", "110명"], ["'잘못하는 편'이라는 응답층", "110명"]]) {
  const f = at(near, quote);
  assert.ok(f, `${near}: 숫자로 읽지 못함`);
  assert.equal(f.status, "충족·일치", `${near} ${quote}: ${f.status} ${f.detail}`);
  assert.match(f.detail, /가중값 적용 사례수/);
}
// "여야 정치인 10명"은 집단 사람 수가 아니다 → 그대로
assert.notEqual(at("여야 정치인 10명", "10명").status, "충족·일치");

// 3) 만든 기사: 다르면 회색(빨강 금지), 조사완료 사례수와만 같아도 회색
const fake = (sentence) => {
  const t = `${text}\n${sentence}`;
  const fs = reviewSources({ article: { text: t }, pdfs: saved.pdfs, kind: "citation" });
  return fs.find(f => f.article?.start === t.lastIndexOf(sentence.match(/\d+명/)[0]));
};
const wrong = fake("한편 중도층(395명)에서는 다른 결과가 나왔다.");
assert.equal(wrong.status, "추가 확인 필요");
assert.match(wrong.detail, /가중값 적용 사례수.*390/);
const completed = fake("한편 중도층(392명)에서는 다른 결과가 나왔다.");
assert.equal(completed.status, "추가 확인 필요");
assert.match(completed.detail, /조사완료 사례수/);
console.log("D4 집단 사람 수 시험 통과");
