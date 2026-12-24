// 2026-12-24 담당자 의견(NBS 17424, 케이스탯리서치가 만든 결과표 양식): "의뢰자 제대로 읽었는데 왜 주황색이야", "회색이 너무 많다".
// ① 의뢰자: 등록현황 '(주)엠브레인퍼블릭, 케이스탯리서치, (주)코리아리서치인터내서널(오타), (주)한국리서치' — 쉼표로 나누고 오타 끝말도 뗀다.
// ② 조사기관: '…·코리아리서치·한국리서치 4개 조사회사가 … 실시한' — 목록 끝 이름 뒤 'N개 조사회사'도 소개 문장.
// ③ PDF 리더: '<표1>' 제목, 줄 이름이 아래 줄에 따로 있는 뭉친 칸, 칸 이름에 %가 없는 정수 비율, T2·B2 → 보기 이름, '▩전체▩'.
// ④ "지난해 12월 4주 차 조사와 비교하면 … 6%p 늘었다"는 지난 조사 대비 증감(앞 문장 14%·8% 차이로 맞춘 거짓 초록 막기).
// ⑤ 2차 의견(JIBS): "18~29세의 탄핵 기각 응답률이 65%"는 조사 응답률이 아니다, "국민의힘 지지층의 92%는 기각해야"는 앞 구절 '파면' 칸을 이어받지 않는다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";

const { pdfs, articles } = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/nbs-1224/case-17424.json.gz", import.meta.url))).toString());
const GREEN = "충족·일치", RED = ["수치 불일치", "내용 불일치"];
const run = id => { const f = reviewSources({ article: { text: articles[id] }, pdfs, kind: "citation", siblings: [] }); greenNamedCells(f, pdfs.statistics, articles[id]); return f; };
const item = (list, id) => list.find(f => f.id === id)?.status;

const lists = Object.fromEntries(Object.keys(articles).map(id => { const f = run(id); f.name = id; return [id, f]; }));
for (const [id, f] of Object.entries(lists)) {
  assert.equal(item(f, "check-requester"), GREEN, `${id} ① 공동 의뢰자 4곳`);
  assert.equal(item(f, "check-agency"), GREEN, `${id} ② 조사기관`);
  assert.equal(f.filter(x => x.article && RED.includes(x.status)).length, 0, `${id} 빨강 0`);
}
// ③ 리더: 전체 줄·집단 줄·긍정 합(T2) 칸이 결과표와 이어진다.
const cells = pdfs.statistics.table_values;
assert.ok(cells.length > 4000, `칸 ${cells.length}`);
const cell = (page, row, column) => cells.find(c => c.page === page && c.row_label.replace(/\s+/g, "") === row && c.column_label === column);
assert.equal(cell(8, "남자", "매우잘하고있다")?.value, 14);
assert.equal(cell(8, "여자", "매우잘하고있다")?.value, 15);
assert.equal(cell(8, "18-29세", "잘하고있다")?.value, 18);
assert.equal(cell(9, "▩전체▩", "올바른방향")?.value, 36, "방향 질문 T2는 '올바른방향'(긍정과 섞지 않음)");
assert.equal(cell(19, "▩전체▩", "호감")?.value, 60);
const bulkyo = lists.bulkyo, newsworks = lists.newsworks;
const at = (list, quote, page, column) => list.find(f => f.article?.quote === quote && f.status === GREEN && f.pdf?.page === page && f.pdf?.column === column);
assert.ok(at(bulkyo, "36%", 8, "잘하고있다"), "긍정 평가 36%");
assert.ok(at(bulkyo, "56%", 8, "잘못하고있다"), "부정 평가 56%");
assert.ok(at(bulkyo, "61%", 8, "잘못하고있다"), "18~29세 부정 61%");
assert.ok(at(newsworks, "36%", 8, "잘하고있다") && !newsworks.some(f => f.article?.quote === "36%" && f.pdf?.page === 9 && /잘하고 있다/.test(articles.newsworks.slice(f.article.start - 20, f.article.start))),
  "'잘하고 있다' 36%는 8쪽 국정운영 평가(9쪽 방향성 아님)");
// ④ 지난해 조사 대비 6%p는 증감(비해당), 초록 아님
const six = bulkyo.find(f => f.article?.quote === "6%p");
assert.equal(six.status, "비해당", "지난해 조사와 비교한 6%p");
// ⑤ 응답 이름 뒤 '응답률'·숫자 뒤 응답 이름: 빨강이 아니다
const jibs = lists.jibs;
assert.ok(!jibs.some(f => f.article?.quote === "65%" && RED.includes(f.status)), "기각 응답률 65%는 조사 응답률 아님");
assert.ok(!jibs.some(f => f.article?.quote === "92%" && RED.includes(f.status)), "92%는 기각 칸(파면 이어받기 아님)");
console.log("feedback_1224 ok");
