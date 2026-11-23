// 결과통계표(_3) 표현·양식 차이(2026-11-23). 표와 기사는 시험용 가상 자료다.
// 원칙: 같은 뜻 단어는 그 문항 안에서, 값이 정확히 같을 때만 초록이고 빨강은 만들지 않는다.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reviewSources } from "../webservice/lib/review.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let box = 0;
const cell = (title, row, column, value, page = 1) => ({
  value, raw: value.toFixed(1), unit: "%", table_title: title, row_label: row, column_label: column, table_id: `t/${title}`,
  context: `${title} / ${row} / ${column}`, page, rect: [10, 10 + box, 40, 20 + box++], table_index: 0, source: "detected_table", verified: false,
});
const table = (title, columns, row = "전체") => Object.entries(columns).map(([column, value]) => cell(title, row, column, value));
const judge = (values, phrase, quote) => {
  const text = `이번 여론조사 결과, ${phrase} ${quote}로 나타났다. 이번 조사는 전국 만 18세 이상 남녀를 대상으로 실시했다.`;
  const pdfs = { registration: { pages: [] }, questionnaire: { pages: [] }, statistics: { pages: [], table_values: structuredClone(values) } };
  return reviewSources({ article: { text }, pdfs, kind: "citation" }).find(f => f.id.startsWith("number-") && f.article?.quote === quote);
};
const GREEN = "충족·일치", GRAY = "추가 확인 필요";

const evaluation = table("대통령 국정운영 평가", { 긍정평가: 34.4, 부정평가: 62.2, 매우잘한다: 20.1, 매우잘못한다: 51.8, 잘모름: 3.4 });
// "매우 잘못한다" 칸을 넓은 뜻의 "잘못한다"와 비교해 빨강을 내지 않는다.
for (const phrase of ["잘못한다는 응답은", "잘 못한다는 응답은", "못한다는 응답은", "잘못하고 있다는 응답은"]) {
  assert.equal(judge(evaluation, phrase, "62.2%").status, GREEN, phrase);
  assert.equal(judge(evaluation, phrase, "70.0%").status, GRAY, `${phrase}: 값이 달라도 빨강 금지`);
  assert.equal(judge(evaluation, phrase, "62.3%").status, GRAY, `${phrase}: 같은 뜻 단어는 정확히 같을 때만 초록`);
}
assert.equal(judge(evaluation, "잘한다는 응답은", "34.4%").status, GREEN);
assert.ok(judge(evaluation, "잘한다는 응답은", "34.4%").detail.includes("같은 뜻"), "판정 이유에 같은 뜻 연결을 밝힌다");
assert.equal(judge(evaluation, "매우 잘못한다는 응답은", "51.8%").status, GREEN, "강도 칸은 그대로");

const issue = table("특검법 찬반", { 찬성한다: 35.1, 반대한다: 54.1, 잘모름: 10.8 });
assert.equal(judge(issue, "동의한다는 응답은", "35.1%").status, GREEN);
assert.equal(judge(issue, "공감한다는 응답은", "35.1%").status, GREEN);
assert.equal(judge(issue, "동의하지 않는다는 응답은", "54.1%").status, GREEN, "'동의하지 않는다'는 찬성이 아니라 반대");
assert.equal(judge(issue, "동의하지 않는다는 응답은", "35.1%").status, GRAY);
assert.equal(judge(issue, "공감하지 못한다는 응답은", "35.1%").status, GRAY);
assert.equal(judge(issue, "공감하지 못한다는 응답은", "54.1%").pdf.column, "반대한다");

const outlook = table("김 대표 체제의 차기 총선 전망", { 높다: 24.7, 낮다: 60.6, 잘모름: 14.7 });
assert.equal(judge(outlook, "'승리할 것'이라는 응답은", "24.7%").status, GREEN);
assert.equal(judge(outlook, "'승리 불가능'이라는 응답은", "60.6%").status, GREEN);
assert.equal(judge(outlook, "승리할 수 없다는 응답은", "24.7%").status, GRAY);
assert.equal(judge(table("여당 패배 가능성", { 높다: 24.7, 낮다: 60.6 }), "승리할 것이라는 응답은", "24.7%").status, GRAY);

// 단어장은 해당 문항에서만 쓴다: 평가 문항이 아닌 표의 '높다'에 "어렵다"를 붙이지 않는다.
const notOutlook = table("물가 수준", { 높다: 24.7, 낮다: 60.6 });
assert.equal(judge(notOutlook, "살기 어렵다는 응답은", "60.6%").status, GRAY);

// 칸 이름이 그대로 나온 표가 있으면 단어장 표보다 먼저 쓴다.
const both = [...table("정당 지지도", { 국민의힘: 42.0, 더불어민주당: 35.0 }), ...evaluation];
assert.equal(judge(both, "국민의힘은 잘한다는 평가 속에", "42.0%").status, GREEN);

// ★무당층(없음+모름)과 지지정당없음: 어느 쪽이든 맞으면 초록, 둘 다 다르면 빨강이 아니다.
const party = table("정당지지도", { 국민의힘: 39.2, 지지정당없음: 15.1, 잘모름: 1.4, "★무당층": 16.5 });
assert.equal(judge(party, "무당층은", "16.5%").status, GREEN);
assert.equal(judge(party, "무당층은", "15.1%").status, GREEN);
assert.equal(judge(party, "무당층은", "25.0%").status, GRAY);

// 표기 양식이 다른 연령 행
const ages = [cell("정당 지지도", "전체", "국민의힘", 47.9), cell("정당 지지도", "만18세~만20대", "국민의힘", 50.2),
  cell("정당 지지도", "만30대", "국민의힘", 44.1), cell("정당 지지도", "전체", "민주당", 32.6), cell("정당 지지도", "만30대", "민주당", 30.6)];
assert.equal(judge(ages, "20대 이하에서 국민의힘은", "50.2%").status, GREEN);
assert.equal(judge(ages, "30대에서 국민의힘은", "44.1%").status, GREEN);

// ---------------------------------------------------------------- 표 양식 읽기(PDF 추출 쪽)
const script = String.raw`
import json, sys
from types import SimpleNamespace as NS
sys.path.insert(0, sys.argv[1])
import extract_pdf as x
out = {}
out["title"] = x.title_cell([["", None, None, ""], ["", "1. 정당지지도", "", None], ["", None, None, None]])
out["chapter"] = x.title_cell([["", None, None], ["", "제 3 장. 문항별 결과", ""], ["", None, None]])
out["chart"] = x.is_bar_chart([["", "56.7", ""], ["23.8", None, "1.3"], ["민주당", "국민의힘", "기타"]])
out["not_chart"] = x.is_bar_chart([["구분", "찬성", "반대"], ["전체", "40.0", "50.0"]])
grid = [["", None, "질문", None, None, None, None], [None, None, "조사완료", "지역경제·", "", "", "가중값적용"],
        [None, None, None, None, "기타", "잘모름", None], [None, None, "사례수", "민생회복", None, None, "사례수"],
        ["합 계", None, "701", "34.6%", "3.3%", "4.0%", "701"]]
out["stacked"] = x.stacked_columns(grid)
out["old_format"] = x.stacked_columns([["구분", "사례수", "찬성", "반대", "모름"], ["전체", "1000", "40.0", "50.0", "10.0"], ["남", "500", "41.0", "49.0", "10.0"], ["여", "500", "39.0", "51.0", "10.0"]])
out["continues"] = x.is_stacked_continuation([["", "잘모름", "84", "18.2%", "53.0%", "2.2%", "100"]])
out["no_continue"] = x.is_stacked_continuation([["전체", "1000", "40.0", "50.0", "10.0"]])
head = NS(col_count=4, rows=[NS(cells=[(0, 0, 60, 9), (60, 0, 120, 9), None, (120, 0, 150, 9)]), NS(cells=[None, (60, 9, 90, 20), (90, 9, 120, 20), None])])
columns = x.split_header_labels(head, [["구분", "사례수", None, "①+②\n긍정평가"], [None, "조사\n완료", "가중값\n적용", None]])
body = NS(rows=[NS(cells=[(0, 0, 25, 9), (25, 0, 60, 9), (60, 0, 90, 9), (90, 0, 120, 9), (120, 0, 150, 9)])])
labels, samples = x.align_split_header(columns, body)
out["split"] = labels
cells = x.labelled_cells(body, [["연령", "20대", "80", "119", "40.0"]], 0, labels, samples, "국정운영 평가", 1, 1)
out["split_values"] = [(v["column_label"], v["value"], v["unit"]) for v in cells]
base = {"unit": "%", "value": 1.0, "raw": "1.0", "row_label": "남성", "context": "", "source": "detected_table", "verified": False, "rect": [0, 0, 1, 1]}
values = [{**base, "page": 8, "table_index": 3, "table_title": "정당지지도", "column_label": "국민의힘", "_layout": {"column": 3, "width": 7}},
          {**base, "page": 9, "table_index": 0, "table_title": "", "column_label": "", "_layout": {"column": 3, "width": 7, "continues": True}},
          {**base, "page": 20, "table_index": 0, "table_title": "", "column_label": "", "_layout": {"column": 3, "width": 7, "continues": True}}]
x.resolve_continuations(values)
out["continued"] = [(v["page"], v["table_title"], v["column_label"]) for v in values]
mark = {"_layout": {"column": 3, "width": 7}}
repeat = [{**base, **mark, "table_id": "8:3", "table_title": "T", "column_label": "A"},
          {**base, **mark, "table_id": "15:2", "table_title": "T", "column_label": "A"},
          {**base, **mark, "table_id": "15:2", "table_title": "T", "column_label": "B"}]
x.drop_repeated_tables(repeat)
out["kept"] = sorted({v["table_id"] for v in repeat})
print(json.dumps(out, ensure_ascii=False))
`;
const run = spawnSync("python", ["-c", script, join(ROOT, "webservice")], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
assert.equal(run.status, 0, run.stderr);
const out = JSON.parse(run.stdout);
assert.equal(out.title, "정당지지도");
assert.equal(out.chapter, null, "장 제목은 문항 제목이 아니다");
assert.equal(out.chart, true);
assert.equal(out.not_chart, false);
assert.equal(out.stacked[0]["3"], "지역경제·민생회복", "여러 줄로 나뉜 응답 이름을 잇는다");
assert.equal(out.stacked[0]["5"], "잘모름");
assert.equal(out.stacked[1], 4);
assert.equal(out.old_format, null, "기존 양식에는 작동하지 않는다");
assert.equal(out.continues, true);
assert.equal(out.no_continue, false);
assert.deepEqual(out.split, { 2: "조사완료", 3: "가중값적용", 4: "긍정평가" }, "머리글과 본문 칸 수가 달라도 위치로 맞춘다");
assert.deepEqual(out.split_values, [["조사완료", 80, "명"], ["가중값적용", 119, "명"], ["긍정평가", 40, "%"]]);
assert.deepEqual(out.continued, [[8, "정당지지도", "국민의힘"], [9, "정당지지도", "국민의힘"]], "바로 다음 쪽만 잇고, 떨어진 쪽의 값은 지어내지 않는다");
assert.deepEqual(out.kept, ["15:2"], "같은 값의 요약표는 더 큰 교차표로 합친다");

console.log("stats format tests passed");
