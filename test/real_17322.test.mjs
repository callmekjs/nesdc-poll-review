// 17322(미디어토마토) 결과통계표 원본 PDF 회귀 테스트(2026-11-22).
// 표 제목이 "교차표1_정당 지지도" 형식이라 예전에는 제목을 못 읽어 9쪽의 표가 한 표로 합쳐졌고,
// '잘 모름' 같은 열이 여러 표에서 겹쳐 맞는 값도 회색이 됐다.
// 아래 문장은 보도 문구를 본떠 짧게 만든 시험 문장이다(기사 원문 복사본이 아님).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compareNumbers } from "../webservice/lib/numbers.mjs";

const raw = readFileSync(join(import.meta.dirname, "fixtures", "17322", "17322_3.pdf"));
const result = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
  input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 50 * 1024 * 1024,
});
assert.equal(result.status, 0, result.stderr || result.stdout.slice(0, 300));
const statistics = JSON.parse(result.stdout);
const titles = Object.fromEntries(statistics.table_values.map(v => [v.page, v.table_title]));
assert.equal(titles[4], "정당 지지도");
assert.equal(titles[5], "이재명 대통령 국정운영 지지도");
assert.equal(titles[8], "검찰개혁 방향");

const pdfs = { statistics, registration: { pages: [] } };
const check = (text, expected) => {
  const findings = compareNumbers(text, pdfs);
  for (const [quote, status, page] of expected) {
    const f = findings.find(x => x.article?.quote === quote && (!page || x.pdf?.page === page)) || findings.find(x => x.article?.quote === quote);
    if (status === null) { assert.equal(f, undefined, `${quote} should be skipped`); continue; }
    assert.ok(f, `${quote} missing`);
    assert.equal(f.status, status, `${quote}: ${f.detail}`);
    if (page) assert.equal(f.pdf?.page, page, quote);
  }
  return findings;
};

// 여러 표에 같은 '잘 모름' 열이 있어도 문맥상 표(국정운영 지지도)를 골라 초록
check("이 대통령의 국정 운영에 대해 긍정 평가는 37.5%, 부정 평가는 58.5%였습니다. '잘 모르겠다'는 응답은 3.9%였습니다.",
  [["37.5%", "충족·일치", 5], ["58.5%", "충족·일치", 5], ["3.9%", "충족·일치", 5]]);
// "○%에서 ○%로": 앞 값은 지난 조사(비해당), 뒤 값은 이번 결과(초록), 그 차이(%p)도 비해당
check("2주 전 조사와 비교해 긍정 평가는 36.5%에서 37.5%로, 1.0%포인트 상승했습니다.",
  [["36.5%", "비해당"], ["37.5%", "충족·일치", 5], ["1.0%포인트", "비해당"]]);
check("'반대한다'는 응답은 42.4%에서 48.5%로, 6.1%포인트 올랐습니다.",
  [["42.4%", "비해당"], ["48.5%", "충족·일치", 6], ["6.1%포인트", "비해당"]]);
// 앞 숫자에 붙은 응답 이름('잘 모르겠다')을 뒤 숫자(30.1%)의 열로 쓰지 않는다 — 빨강 금지
check("검찰개혁 방향을 묻자 국민의힘 지지층에선 43.1%가 '잘 모르겠다'고 했고 30.1%는 '큰 차이가 없다'고 답했습니다.",
  [["43.1%", "충족·일치", 8], ["30.1%", "충족·일치", 8]]);
// 다른 표(국정운영)의 진보 행 값 — 정치성향 표 '진보' 열과 비교해 빨강 금지
check("진보층 지지율은 60.3%로 나타났습니다.", [["60.3%", "추가 확인 필요"]]);
// 문장에 다른 문항(검찰개혁 방향)이 나오면 대척점 인물 표의 '유시민'과 비교해 빨강 금지
check("누구의 검찰개혁 방향에 동의?…이 대통령 29.4% 대 유시민 26.6%", [["26.6%", "충족·일치", 8]]);
// 기사 끝 '관련기사'·'이 기자의 최신글' 목록의 다른 기사 제목 숫자는 대조하지 않는다
check([
  "정당 지지율은 국민의힘 37.2%, 민주당 36.2%로 집계됐습니다.",
  "관련기사",
  "(정기여론조사)③비거주 1주택 종부세 상향…\"반대\" 43.8% 대 \"찬성\" 38.0%",
  "이 기자의 최신글",
  "(정기여론조사)④신천지 책임 어떻게?…국민 51.6% \"사퇴해야\"",
].join("\n"), [["37.2%", "충족·일치", 4], ["43.8%", null], ["38.0%", null], ["51.6%", null]]);

function cellsFor(text, expectations) {
  const findings = compareNumbers(text, pdfs);
  for (const [quote, page, row, column, status = "충족·일치"] of expectations) {
    const matches = findings.filter(f => f.article.quote === quote);
    assert.ok(matches.length, `${quote} missing in ${text}`);
    for (const match of matches) {
      const cell = statistics.table_values.find(v => v.page === page && v.row_label === row && v.column_label === column);
      assert.ok(cell?.rect, `${page}: ${row} / ${column}`);
      assert.equal(match.status, status, match.detail);
      assert.equal(match.pdf?.table, titles[page], match.detail);
      assert.equal(match.pdf?.page, page, match.detail);
      assert.equal(match.pdf?.row, row, match.detail);
      assert.equal(match.pdf?.column, column, match.detail);
      assert.deepEqual(match.pdf?.rect, cell.rect, match.detail);
    }
  }
}

// 여러 문항에 같은 '잘 모름' 열이 있어도 문항을 먼저 정한다. 다른 표의 일치값은 근거가 될 수 없다.
const impeachment = "조희대 대법원장의 탄핵 추진에 대해 찬반을 물었다. '잘 모르겠다'는 응답은 9.1%였다.";
cellsFor(impeachment, [["9.1%", 6, "전체", "잘모름"]]);
const borrowedValue = compareNumbers(impeachment.replace("9.1%", "3.9%"), pdfs).find(f => f.article.quote === "3.9%");
assert.equal(borrowedValue.pdf?.page, 6, borrowedValue.detail);
assert.notEqual(borrowedValue.status, "충족·일치", borrowedValue.detail);
const missingQuestion = compareNumbers("'잘 모르겠다'는 응답은 9.1%였다.", pdfs)[0];
assert.equal(missingQuestion.status, "추가 확인 필요");
assert.equal(missingQuestion.comparisonReason, "ambiguous_question");
assert.equal(missingQuestion.pdf, null);

cellsFor("국힘 37.2% 대 민주 36.2%\n정당 지지도에서 '그 외 정당' 응답은 2.7%였다.", [
  ["36.2%", 4, "전체", "더불어민주당"], ["2.7%", 4, "전체", "그외다른정당"],
]);
const regions = "정당 지지도에서 조국혁신당 지지율은 서울과 충청, 호남에서 각각 12.3%, 10.8%, 11.2%였다.";
cellsFor(regions, [
  ["12.3%", 4, "서울", "조국혁신당"], ["10.8%", 4, "대전/충청/세종", "조국혁신당"], ["11.2%", 4, "전남광주/전북", "조국혁신당"],
]);
cellsFor(regions.replace("12.3%", "19.3%"), [["19.3%", 4, "서울", "조국혁신당", "수치 불일치"]]);
const incomplete = compareNumbers(regions.replace(", 11.2%", ""), pdfs);
assert.equal(incomplete[0].comparisonReason, "ambiguous_group_list");

cellsFor("국정 운영 지지도 관련 조사에서 지역별로 차이가 있었다. 진보층 지지율은 60.3%로 집계됐다.\n정당 지지도에서 진보층의 민주 지지율은 61.2%였다.", [
  ["60.3%", 5, "진보", "긍정평가(1+2)"], ["61.2%", 4, "진보", "더불어민주당"],
]);
const prior = compareNumbers("국정운영 지지도에서 부정평가는 지난 조사 60.3%에서 58.5%로 바뀌었다. 진보층 지지율은 60.3%였다.", pdfs).filter(f => f.article.quote === "60.3%");
assert.deepEqual(prior.map(f => f.status), ["비해당", "충족·일치"]);
assert.equal(prior[1].pdf.row, "진보");

const opposing = "대통령 대척점 인물\n민주당 지지층에서 17.1%는 추미애 지사를 골랐다. 장동혁 국민의힘 대표 13.2%, 정청래 전 민주당 대표 7.9% 순이었다. 그 외 다른 인물은 7.0%였다.\n국민의힘 지지층에서는 장동혁 25.4%였다. 그 외 다른 인물은 4.4%였다.\n전체 응답자 중 17.8%는 장동혁 대표를 골랐고, 그 외 인물은 5.7%였다.";
cellsFor(opposing, [
  ["17.1%", 7, "더불어민주당", "추미애"], ["13.2%", 7, "더불어민주당", "장동혁"], ["7.9%", 7, "더불어민주당", "정청래"],
  ["7.0%", 7, "더불어민주당", "그외인물"], ["4.4%", 7, "국민의힘", "그외인물"],
  ["17.8%", 7, "전체", "장동혁"], ["5.7%", 7, "전체", "그외인물"],
]);

const directions = "검찰개혁 방향…이 대통령 29.4%, 유시민 26.6%\n전체 응답자의 29.4%는 이 대통령의 방향에 동의했다. 반면 26.6%는 유 작가 등 강경파의 방향에 동의했다. 국민의힘 지지층에서 30.1%는 '큰 차이가 없다'고 했다.";
const directionFindings = compareNumbers(directions, pdfs);
assert.equal(directionFindings.filter(f => f.article.quote === "29.4%").length, 2);
assert.equal(directionFindings.filter(f => f.article.quote === "26.6%").length, 2);
cellsFor(directions, [
  ["29.4%", 8, "전체", "이재명대통령방향에동의"], ["26.6%", 8, "전체", "유시민작가등강경파방향에동의"],
  ["30.1%", 8, "국민의힘", "두방향에큰차이없음"],
]);

// ④ 기사 문구를 본뜬 문장: '유시민 등 강경파'는 대척점 인물 표의 '유시민'이 아니라 검찰개혁 방향의 긴 응답 이름이다.
// 빨강 금지, 맞으면 검찰개혁 방향 표(8쪽) 칸으로 초록(2026-11-22 운영에서 거짓 빨강 12건).
{
  const text = [
    "40대, 이 대통령 35.1% 대 유시민 등 강경파 28.8%…50대는 '팽팽'",
    "검찰개혁 방향을 연령별로 보면 50대에선 '이 대통령' 34.6% 대 '유시민 등 강경파' 31.8%로, 두 응답이 팽팽했습니다.",
    "이 밖에 서울 '유시민 등 강경파' 30.1% 대 '이 대통령' 27.6%로 조사됐습니다.",
  ].join("\n");
  const found = compareNumbers(text, pdfs).filter(f => f.article && /%$/.test(f.article.quote));
  assert.ok(found.length >= 5);
  for (const f of found) {
    assert.notEqual(f.status, "수치 불일치", `${f.article.quote}: ${f.detail}`);
    if (f.status === "충족·일치") assert.equal(f.pdf.page, 8, `${f.article.quote}: ${f.detail}`);
  }
  for (const quote of ["31.8%", "30.1%", "27.6%"]) assert.equal(found.find(f => f.article.quote === quote)?.status, "충족·일치", quote);
  // 같은 문장에서 값을 틀리게 바꾸면 초록이 되면 안 된다(약한 연결이라 회색).
  const wrong = compareNumbers(text.replace("31.8%", "41.8%"), pdfs).find(f => f.article?.quote === "41.8%");
  assert.notEqual(wrong.status, "충족·일치", wrong.detail);
}

const sample = compareNumbers("전국 1,033명 / 오차범위 ±3.0%포인트 / 응답률 2.2%", {
  ...pdfs, registration: { pages: [{ text: "표본의 크기 조사완료 사례수 전체 1033 표본오차 ±3.0%p 전체 응답률 2.2%" }] },
}, (quote, role) => ({ role, page: 2, quote }))[0];
assert.equal(sample.status, "충족·일치", sample.detail);
assert.equal(sample.registrationField, "sample");
assert.equal(sample.pdf.role, "registration");

const tableIdentity = spawnSync(process.env.PYTHON || "python", ["-c", `
import runpy, sys
identify = runpy.run_path(sys.argv[1])["identify_tables"]
def block(page, index, title, total):
    return [dict(page=page, table_index=index, table_title=title, row_label=row,
                 column_label=col, unit="%", value=value)
            for row, col, value in [("전체", "찬성", total), ("전체", "잘 모름", 9.1), ("여성", "찬성", 10.0)]]
values = (block(1, 0, "조사", 40.0) + block(2, 0, "조사", 40.0)
          + block(3, 0, "조사", 45.0) + block(3, 1, "", 45.0) + block(4, 0, "", 45.0))
identify(values)
assert [v["table_id"] for v in values[::3]] == ["1:0", "1:0", "3:0", "3:1", "4:0"]
`, join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], { encoding: "utf8" });
assert.equal(tableIdentity.status, 0, tableIdentity.stderr);

console.log("17322 original PDF regression passed");
