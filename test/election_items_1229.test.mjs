// 2026-12-29 담당자 결정(상사 지적): 선거 문항(정당 지지도·차기 대선·국회의원 선거·지방선거 후보 등)이 없는 기사는 모니터링 대상이 아니다.
// JTBC "대통령 지지율, 조사마다 '최저치'"는 국정수행 평가·조희대 탄핵·장관 임명 찬반만 다뤄 대상 아님.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { electionItems } from "../webservice/lib/electionitems.mjs";

const jtbc = readFileSync(new URL("./fixtures/election-1229/jtbc-NB12333468.txt", import.meta.url), "utf8");
const no = electionItems(jtbc, [], "대통령 지지율, 조사마다 '최저치'...4050 핵심 지지층도 떠나");
assert.equal(no.found, false, `JTBC 선거 문항 없음: ${no.words}`);
assert.equal(no.decided, true, "JTBC는 본문을 읽었으므로 판단함");

// 선거 문항이 있는 기사는 대상
const cases = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/flower-1229/cases.json.gz", import.meta.url))).toString());
for (const k of ["c27", "w26", "k27"]) assert.equal(electionItems(cases[k].text).found, true, `${k} 선거 문항 있음`);
for (const text of [
  "리얼미터 조사에서 민주 31.8%·국힘 42.6%로 나타났다. 전국 1000명 조사, 표본오차 ±3.1%p.",
  "정당 지지도는 더불어민주당 41.2%, 국민의힘 30.1%였다.",
  "차기 대선 후보 적합도에서 A 후보가 25%로 1위였다.",
  "내일이 총선이라면 어느 정당 후보에게 투표하겠느냐는 질문에 40%가 …",
]) assert.equal(electionItems(text).found, true, text);
// 선거 문항 표의 칸과 맞은 초록 숫자가 있으면 낱말이 없어도 대상
assert.equal(electionItems("조사 결과 41.2%가 응답했다. 국정 평가는 30%였다.".repeat(5), [{ status: "충족·일치", pdf: { role: "statistics", table: "정당지지도" } }]).found, true);
// 국정 평가만 → 대상 아님
const approvalOnly = "한국갤럽이 지난 9~11일 전국 1000명에게 조사한 결과 대통령 직무 긍정률은 29%, 부정률은 63%였다. 조희대 대법원장 탄핵에는 반대 54%, 찬성 38%였다. ".repeat(3);
assert.deepEqual([electionItems(approvalOnly).found, electionItems(approvalOnly).decided], [false, true]);
// 본문을 못 읽은 기사(목록·광고만)는 판단하지 않는다(대상으로 둠)
assert.equal(electionItems("이슈 맨 위로").decided, false);
// YTN 대담 녹취록(2026-12-29 상사 지적): 결과 보도 없이 끝의 '[여론조사 고지] ○ 정당 지지도 조사기관: …'만 있음 → 대상 아님.
// "전남대 선배"(대선), "대통령 선거법"(대통령 선거)도 선거 문항이 아니다.
const ytn = readFileSync(new URL("./fixtures/election-1229/ytn-0134_202612281346360369.txt", import.meta.url), "utf8");
assert.deepEqual([electionItems(ytn).found, electionItems(ytn).decided], [false, true], `YTN: ${electionItems(ytn).words}`);
assert.equal(electionItems("전남대 선배로서 그렇게 얘기하면 안 되죠. 이재명 대통령 선거법 위반 관련 법관만 15명입니다.").found, false);
// 고지가 있어도 본문에 정당 지지도 결과가 있으면 대상
assert.equal(electionItems("정당 지지도는 민주당 41.2%, 국민의힘 30.1%였다.\n[여론조사 고지]\n○ 정당 지지도\n조사기관: 리얼미터 의뢰기관: 아시아경제").found, true);
// 선거 문항은 3가지뿐(12-29 담당자, 비선거 기간): 지방선거·교육감 후보는 선거 문항으로 보지 않는다.
for (const text of ["서울시장 후보 적합도 조사에서 A 30.2%, B 28.1%였다.", "교육감 선거 지지도 조사 결과 A 후보 22% …"]) assert.equal(electionItems(text).found, false, text);
console.log("election_items_1229 ok");
