// 결과통계표 읽기 정답 시험(2026-12-04 PDF 리더 정교화). 쪽마다 PDF를 그림으로 열어 직접 확인한 칸을 적었다.
// 한 칸이라도 다르게(밀려) 읽으면 실패한다. 칸이 밀리면 멀쩡한 기사에 빨강이 뜨기 때문이다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const FIX = join(import.meta.dirname, "fixtures");
function extract(file) {
  const out = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
    input: JSON.stringify({ base64: readFileSync(join(FIX, file)).toString("base64") }), encoding: "utf8", maxBuffer: 400 * 1024 * 1024 });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}
const sq = s => String(s || "").replace(/[\s◈]/g, "");
let passed = 0;
function cell(st, page, row, column, value, title) {
  const hits = st.table_values.filter(v => v.page === page && v.unit === "%" && sq(v.row_label) === sq(row) && sq(v.column_label) === sq(column)
    && (!title || sq(v.table_title).includes(sq(title))));
  assert.equal(hits.length, 1, `${page}쪽 ${row}/${column}: 칸 ${hits.length}개 (${hits.map(h => h.raw).join(",")})`);
  assert.equal(hits[0].value, value, `${page}쪽 ${row}/${column}: ${hits[0].raw} ≠ ${value}`);
  assert.ok(hits[0].rect, `${page}쪽 ${row}/${column}: 위치 없음`);
  passed++;
  return hits[0];
}
function count(st, page, min) {
  const n = st.table_values.filter(v => v.page === page && v.unit === "%").length;
  assert.ok(n >= min, `${page}쪽 % 칸 ${n}개 < ${min}`);
  passed++;
}

// 리얼미터 17383 5쪽 정당 지지도: 점선으로 나뉜 줄이 한 칸에 뭉쳐 잡히던 표(앞 0 생략 '.3'·'.8' 포함)
const RM = extract("feedback-1202/17383_3.pdf");
cell(RM, 5, "전체", "더불어민주당", 31.8, "정당 지지도");
cell(RM, 5, "전체", "무당층", 9.8);
cell(RM, 5, "서울", "국민의힘", 49.0);
cell(RM, 5, "서울", "잘모름", 0.3);
cell(RM, 5, "강원", "조국혁신당", 17.3);
cell(RM, 5, "부산/울산/경남", "개혁신당", 0.8);
cell(RM, 5, "제주", "무당층", 31.4);
cell(RM, 5, "진보", "조국혁신당", 21.5);
cell(RM, 5, "70세 이상", "무당층", 6.3);
cell(RM, 5, "무직/은퇴/기타", "무당층", 9.4);
const rmSeoul = cell(RM, 5, "서울", "더불어민주당", 27.9);
const rmIncheon = cell(RM, 5, "인천/경기", "더불어민주당", 33.3);
assert.ok(rmSeoul.rect[1] < rmIncheon.rect[1], "서울 칸이 인천/경기 칸보다 위"); passed++;
count(RM, 5, 279); // 31줄 × 9칸(전체·지역8·성별2·연령6·국정평가3·이념4·직업7)

// 여론조사꽃 179차(17385) 10·14쪽 '조사 결과 추이': 점선 때문에 숫자가 가로·세로로 한 칸에 뭉치던 표.
// 줄 이름은 날짜가 든 시점 이름(지난주·지난달 값 비교용). 가장 최근(179차) 줄은 본 교차표와 겹쳐 버린다.
// 11·15쪽 '지난 조사 대비 비교'는 이번 묶음이 교차표 반복, 나머지는 지난 값·격차라 칸으로 읽지 않는다.
const FL = extract("feedback-1202/17385_3.pdf");
cell(FL, 10, "2026년 9월(09/18~09/19) 170차", "국민의힘", 42.6, "조사 결과 추이");
cell(FL, 10, "2026년 11월(11/20~11/21) 178차", "더불어민주당", 41.7);
cell(FL, 10, "2026년 11월(11/20~11/21) 178차", "잘모름", 0.2);
cell(FL, 10, "2026년 10월(10/09~10/10) 172차", "지지정당없음", 4.2);
cell(FL, 10, "2026년 10월(10/16~10/17) 173차", "조국혁신당", 8.4);
count(FL, 10, 72); // 9줄 × 8칸
assert.ok(!FL.table_values.some(v => [10, 14].includes(v.page) && /179차$/.test(v.row_label)), "추이표에 이번(179차) 줄이 남음"); passed++;
assert.ok(!FL.table_values.some(v => [11, 15].includes(v.page)), "지난 조사 대비 쪽을 칸으로 읽음"); passed++;
// 14쪽: 아래 머리글이 ⓐ·ⓐ+ⓑ 기호뿐이라 위 머리글을 칸 이름으로.
cell(FL, 14, "2026년 11월(11/20~11/21) 178차", "잘하고있다", 41.8, "국정운영 평가");
cell(FL, 14, "2026년 11월(11/20~11/21) 178차", "잘못하고있다", 57.3);
cell(FL, 14, "2026년 11월(11/20~11/21) 178차", "매우잘하고있다", 26.8);
cell(FL, 14, "2026년 11월(11/20~11/21) 178차", "매우잘못하고있다", 44.8);
cell(FL, 14, "2026년 11월(11/20~11/21) 178차", "잘모름", 0.9);
cell(FL, 14, "2026년 9월(09/18~09/19) 170차", "잘하고있다", 40.7);
count(FL, 14, 63); // 9줄 × 7칸
// 여론조사꽃 186차 CATI(17384): 같은 양식의 다른 결과표(규칙이 특정 파일용이 아님을 확인)
const FC = extract("feedback-1202/17384_3.pdf");
assert.ok(FC.table_values.some(v => v.page === 10 && /185차$/.test(v.row_label)) && !FC.table_values.some(v => /186차$/.test(v.row_label)), "186차 추이표: 185차 남고 186차 버림"); passed++;
assert.ok(!FC.table_values.some(v => [11, 15].includes(v.page)), "186차 지난 조사 대비 쪽을 칸으로 읽음"); passed++;

console.log(`reader_accuracy: ${passed}개 통과`);
