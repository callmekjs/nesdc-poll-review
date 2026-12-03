// 앞 집단 숫자를 그대로 베껴 쓴 기사 오류(2026-12-03 MBN 17383): "▲대전·세종·충청 민주31.3%·국힘46.4% … ▲부산·울산·경남 민주 31.3%·국힘 46.4%"
// PDF 부산/울산/경남은 31.8·47.2. 결과표 쪽이 그림이라 AI가 표 구조를 읽은 칸(ai_page, 값은 PDF 글자)이다.
// 규칙: ① ▲ 항목 안에 줄 이름이 직접 있으면, 다른 ▲ 항목 집단과 값이 같은 것은 의심하지 않는다.
//       ② AI가 구조를 읽은 표는 같은 문단의 같은 표·같은 열 다른 줄 2개 이상이 정확히 맞아야 빨강. 아니면 회색.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewSources } from "../webservice/lib/review.mjs";

const registration = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "feedback-1203", "17383_registration.json"), "utf8"));
let y = 0;
const cell = (row, column, value) => ({ value, unit: "%", raw: String(value), table_title: "정당 지지도", row_label: row, column_label: column,
  page: 5, rect: [100, (y += 12), 120, y + 8], table_index: 900, table_id: "ai5:0", source: "ai_page", verified: false,
  context: `정당 지지도 / ${row} / ${column}` });
const ROWS = [["전체", 31.8, 42.6], ["서울", 27.9, 49.0], ["인천/경기", 33.3, 38.8], ["대전/세종/충청", 31.3, 46.4], ["대구/경북", 20.4, 50.5],
  ["전남광주/전북", 50.4, 25.8], ["부산/울산/경남", 31.8, 47.2]];
const statistics = { pages: [], table_values: ROWS.flatMap(([r, d, k]) => [cell(r, "더불어민주당", d), cell(r, "국민의힘", k)]) };
const review = text => reviewSources({ article: { text }, pdfs: { registration, questionnaire: { pages: [] }, statistics }, kind: "citation" });
const status = (findings, text, near, quote) => { const s = text.indexOf(quote, text.indexOf(near)); return findings.find(f => f.article?.start === s)?.status; };

// 실제 기사 모양 → 부울경 두 숫자 빨강
{
  const text = "리얼미터 정당 지지도 조사 결과입니다. 지역별로 보면 ▲서울은 민주 27.9%·국힘 49.0% ▲경기·인천 민주33.3%·국힘38.8% ▲대전·세종·충청 민주31.3%·국힘46.4% ▲대구·경북 민주 20.4%·국힘50.5% ▲전남광주·전북 민주 50.4%·국힘 25.8% ▲부산·울산·경남 민주 31.3%·국힘 46.4%를 기록했습니다.";
  const f = review(text);
  assert.equal(status(f, text, "▲부산", "31.3%"), "수치 불일치");
  assert.equal(status(f, text, "▲부산", "46.4%"), "수치 불일치");
  assert.equal(status(f, text, "▲대전", "46.4%"), "충족·일치");
  assert.match(f.find(x => x.article?.start === text.indexOf("46.4%", text.indexOf("▲부산"))).detail, /정확히 일치해 표 구조가 맞다/);
}
// 맞춰 볼 다른 지역이 하나뿐이면(표 구조 증거 부족) → 회색
{
  const text = "리얼미터 정당 지지도 조사 결과입니다. 지역별로 보면 ▲대전·세종·충청 민주31.3% ▲부산·울산·경남 민주 31.3%를 기록했습니다.";
  assert.equal(status(review(text), text, "▲부산", "31.3%"), "추가 확인 필요");
}
// 같은 ▲ 항목 안에 다른 지역 이름이 함께 있으면(어느 지역 숫자인지 애매) → 회색
{
  const text = "리얼미터 정당 지지도 조사 결과입니다. 지역별로 보면 ▲서울은 민주 27.9%·국힘 49.0% ▲경기·인천 민주33.3%·국힘38.8% ▲대구·경북 민주 20.4%·국힘50.5% ▲부산·울산·경남은 대전·세종·충청과 같은 민주 31.3%를 기록했습니다.";
  assert.notEqual(status(review(text), text, "▲부산", "31.3%"), "수치 불일치");
}
console.log("베껴 쓴 집단 숫자(기사 오류) 시험 통과");
