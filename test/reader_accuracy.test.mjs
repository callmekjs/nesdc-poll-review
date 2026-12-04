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

console.log(`reader_accuracy: ${passed}개 통과`);
