// 2026-12-08 담당자 의견(디지털타임스·뉴스1·위키트리·매일신문, 여론조사꽃 17394·17395, 리얼미터 17393).
// 저장된 기사 글과 결과통계표(_3) 칸으로 판정을 다시 돌려, 의견이 가리킨 숫자가 바르게 나오는지 본다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewSources } from "../webservice/lib/review.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";
import { applyImageReadings, markSiblingImageValues } from "../webservice/lib/aiimages.mjs";
import { buildAiTables } from "../webservice/lib/aicells.mjs";

const dir = join(import.meta.dirname, "fixtures", "feedback-1208");
const load = name => JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
const review = (c, text = c.article) => reviewSources({ article: { text }, pdfs: c.pdfs, kind: "citation",
  siblings: c.sibling ? [surveyProfile(c.sibling)] : [] });
// near 다음에 처음 나오는 quote의 판정
const at = (findings, text, near, quote) => {
  const from = text.indexOf(near);
  assert.ok(from >= 0, `기사에서 '${near}'를 찾지 못함`);
  const f = findings.find(x => x.article?.start === text.indexOf(quote, from));
  assert.ok(f, `'${near}' 뒤 ${quote} 판정 없음`);
  return f;
};
const GREEN = "충족·일치", RED = "수치 불일치";
const bump = (text, near, quote, to) => { const i = text.indexOf(quote, text.indexOf(near)); return text.slice(0, i) + to + text.slice(i + quote.length); };

// 1) 집단이 바뀐 문장: "민주당 지지층에선 … 순, 혁신당 조국 46.9%" · "혁신당(70명)에선 조국 53.1%" · "국정 부정평가층(612명) 오세훈 24.8%"
{
  const c = load("dt17394"), f = review(c);
  for (const [q, row] of [["46.9%", "조국혁신당"], ["26.1%", "조국혁신당"], ["15.0%", "조국혁신당"]]) {
    const x = at(f, c.article, "혁신당 조국 46.9%", q);
    assert.equal(x.status, GREEN, `${q}: ${x.detail}`);
    assert.equal(x.pdf.row, row);
  }
  for (const q of ["24.8%", "19.5%", "15.6%", "8.2%"]) {
    const x = at(f, c.article, "국정 부정평가층(612명)", q);
    assert.equal(x.status, GREEN, `${q}: ${x.detail}`);
    assert.equal(x.pdf.row, "잘 못하고 있음");
  }
  // 숫자를 바꾸면 초록이 아니다(바뀐 정당 줄은 맞을 때만 초록, 빨강 금지)
  const t = bump(c.article, "혁신당 조국 46.9%", "26.1%", "27.1%");
  assert.notEqual(at(review(c, t), t, "혁신당 조국 46.9%", "27.1%").status, GREEN);
  assert.notEqual(at(review(c, t), t, "혁신당 조국 46.9%", "27.1%").status, RED);
  // '국정 부정평가층(612명)'은 줄 이름이 바로 앞에 있으므로 틀리면 빨강
  const t2 = bump(c.article, "국정 부정평가층(612명)", "19.5%", "20.5%");
  assert.equal(at(review(c, t2), t2, "국정 부정평가층(612명)", "20.5%").status, RED);
}
{
  const c = load("dt17395"), f = review(c);
  for (const q of ["53.1%", "11.3%", "10.2%"]) assert.equal(at(f, c.article, "혁신당(70명)에선", q).status, GREEN, q);
  // "민주당(8.0%)·혁신당(5.6%)": 앞 '국민의힘 지지층'으로 빨강 내지 않는다
  assert.notEqual(at(f, c.article, "민주당(8.0%)·혁신당(", "5.6%").status, RED);
  // 제목의 "與 36.1%"는 더불어민주당
  assert.equal(at(f, c.article, "국힘 36.6% 與", "36.1%").status, GREEN);
}

// 2) 제목 말줄임표: "호남 -11%p·TK -6.4%p…국힘 42.7%·민주 32.2%"의 숫자는 TK(대구·경북) 줄이 아니다
{
  const c = load("news1_17393"), f = review(c);
  const near = "TK -6.4%p…국힘";
  assert.equal(at(f, c.article, near, "42.7%").status, GREEN);
  assert.equal(at(f, c.article, near, "32.2%").status, GREEN);
  const t = bump(c.article, near, "42.7%", "43.7%");
  assert.equal(at(review(c, t), t, near, "43.7%").status !== GREEN, true);
}

// 3) "국민의힘은 1.3%p 내린 25.8%": 이름과 숫자 사이가 증감 값뿐이면 확실한 연결 → PDF 27.1이므로 빨강. "與 32.2%"는 초록
{
  const c = load("dtrm_17393"), f = review(c);
  const x = at(f, c.article, "국민의힘은 1.3%p 내린", "25.8%");
  assert.equal(x.status, RED, x.detail);
  assert.equal(x.expected, "27.1");
  const t = bump(c.article, "국민의힘은 1.3%p 내린", "25.8%", "27.1%");
  assert.equal(at(review(c, t), t, "국민의힘은 1.3%p 내린", "27.1%").status, GREEN);
  assert.equal(at(f, c.article, "국힘 42.7% 與", "32.2%").status, GREEN);
}

// 4) 지난 시점 값은 연보라: "10월 조사의 … 김 대표가 20.4%, 조 원장이 10.3%", 세 시점 나열 "11.1%, 14.0%, 18.5%", 앞 문장의 "지난달 조사에서"
{
  const c = load("wiki1140_17395"), f = review(c);
  for (const [near, q] of [["10월 조사의 민주당 지지층", "10.3%"], ["10월 조사의 진보층", "11.1%"], ["10월 조사의 국민의힘 지지층", "24.0%"],
    ["10월 조사에서 범야권", "12.3%"], ["10월 조사에서 범야권", "1.9%"]]) {
    const x = at(f, c.article, near, q);
    assert.notEqual(x.status, RED, `${q}: ${x.detail}`);
    assert.equal(x.outsidePdf, true, `${q} 연보라`);
  }
  // 이번 조사 문장은 그대로 초록
  assert.equal(at(f, c.article, "이번 조사의 민주당 지지층", "12.8%").status, GREEN);
}
{
  const c = load("wiki1315_17395"), f = review(c);
  for (const [near, q] of [["진보층에서 조 원장은", "11.1%"], ["지난달 조사에서 이재명", "14.4%"], ["같은 응답층에서 강 전 실장", "10.9%"],
    ["중도층에서는 강 전 실장", "8.5%"], ["중도층에서는 강 전 실장", "8.4%"]]) {
    const x = at(f, c.article, near, q);
    assert.notEqual(x.status, RED, `${q}: ${x.detail}`);
    assert.equal(x.outsidePdf, true, `${q} 연보라`);
  }
}

// 5) 정당 지지도만 등록된 조사(리얼미터 17393 1007명)에서 함께 발표된 국정수행 조사(2510명)의 숫자는 연보라(다른 조사)
{
  const c = load("imaeil_17393"), f = review(c);
  for (const [near, q] of [["전남·광주·전북의 이재명", "48.6%"], ["부정평가는 48.0%", "48.0%"], ["국정수행 긍정평가도 20대에서는", "28.7%"]]) {
    const x = at(f, c.article, near, q);
    assert.equal(x.comparisonReason, "other_survey", `${q}: ${x.detail}`);
    assert.equal(x.outsidePdf, true);
  }
  // 정당 숫자는 그대로 초록
  assert.equal(at(f, c.article, "같은 지역의 민주당 지지도는", "37.4%").status, GREEN);
  // 그림: 국정 평가 그래프 값은 연보라, 정당 그래프 이번 값은 초록
  const images = [{ index: 0, caption: "리얼미터 주간 집계", alt: "" }];
  const answers = [{ index: 0, state: "ok", poll: "own", values: [
    { raw: "35.3", label: "긍정 12월 1주", row: "12월 1주", column: "긍정", table_id: -1 },
    { raw: "61.5", label: "부정 12월 1주", row: "12월 1주", column: "부정", table_id: -1 },
    { raw: "42.7", label: "12월 1주 국민의힘", row: "12월 1주", column: "국민의힘", table_id: -1 },
  ] }];
  const { findings } = applyImageReadings(images, answers, c.pdfs, c.article);
  assert.equal(findings[0].outsidePdf, true);
  assert.equal(findings[0].comparisonReason, "other_survey");
  assert.equal(findings[1].outsidePdf, true);
  assert.equal(findings[2].status, GREEN, findings[2].detail);
}
// 국정 평가 문항이 결과표에 있는 조사(여론조사꽃 17395)는 국정 숫자를 다른 조사로 넘기지 않는다
{
  const c = load("dt17395"), f = review(c);
  assert.equal(at(f, c.article, "‘잘하고 있다’가 지난주(186차)보다", "43.5%").status, GREEN);
}
// 5) "여론조사꽃의 이번 조사에서" 단락부터 다시 이번 조사(앞 갤럽 단락의 '다른 조사'를 잇지 않음), 뜻 단어 나열 이어받기
{
  const c = load("wiki1140_17395"), f = review(c);
  for (const [near, q] of [["인천·경기는 55.1%", "55.1%"], ["대구·경북은 69.9%", "69.9%"], ["부산·울산·경남은 61.0%", "61.0%"], ["30대가 63.9%", "63.9%"], ["70세 이상이 60.3%", "60.3%"]]) {
    const x = at(f, c.article, near, q);
    assert.equal(x.status, GREEN, `${q}: ${x.detail}`);
    assert.equal(x.pdf.column, "잘못하고있다");
    // 숫자를 바꾸면 초록도 빨강도 아니다(이어받은 연결은 맞을 때만 초록)
    const t = bump(c.article, near, q, (parseFloat(q) + 1).toFixed(1) + "%");
    const y = at(review(c, t), t, near.replace(q, (parseFloat(q) + 1).toFixed(1) + "%"), (parseFloat(q) + 1).toFixed(1) + "%");
    assert.notEqual(y.status, GREEN, q); assert.notEqual(y.status, RED, q);
  }
}
// 6) 그림: 표를 못 고르고 줄·칸을 뒤바꿔 적은 이번 주 값(뉴스1 리얼미터), 두 조사를 나란히 실은 그림(디지털타임스 여론조사꽃)
{
  const c = load("news1_17393");
  const images = [{ index: 0, caption: "정당 지지도 추이", alt: "" }];
  const v = (raw, party, week) => ({ raw, label: `${party} ${week}`, row: party, column: week, table_id: -1, poll_name: "" });
  const answers = [{ index: 0, state: "ok", poll: "own", values: [v("32.2%", "더불어민주당", "12월 1주"), v("42.7%", "국민의힘", "12월 1주"),
    v("31.8%", "더불어민주당", "11월 4주"), v("11.1%", "무당층", "12월 1주")] }];
  const { findings } = applyImageReadings(images, answers, c.pdfs, c.article);
  assert.equal(findings[0].status, GREEN, findings[0].detail);
  assert.equal(findings[1].status, GREEN, findings[1].detail);
  assert.equal(findings[2].outsidePdf, true, findings[2].detail);        // 지난주 값은 연보라
  assert.notEqual(findings[3].status, GREEN); assert.notEqual(findings[3].status, RED);  // 값이 다르면 회색(그림은 빨강 없음)
}
{
  const c = load("dt17395");
  const images = [{ index: 0, caption: "여론조사꽃 7일자 공표 자료 중 국정수행 평가 그래프", alt: "" }];
  const cols = ["매우잘하고있다", "잘하는편이다", "잘못하는편이다", "매우잘못하고있다", "잘하고있다", "잘못하고있다", "모름·무응답"];
  const tableId = buildAiTables(c.pdfs).findIndex(t => /국정운영/.test(t.title));
  assert.ok(tableId >= 0);
  const set = (raws, poll) => raws.map((raw, k) => ({ raw, label: `전체 ${cols[k]}`, row: "전체", column: cols[k], table_id: tableId, poll_name: poll }));
  const own = ["15.1", "28.4", "24.5", "31.3", "43.5", "55.8", "0.7"], ars = ["24.8", "13.0", "11.9", "49.1", "37.9", "61.1", "1.1"];
  const run = (a, b) => applyImageReadings(images.map(i => ({ ...i })), [{ index: 0, state: "ok", poll: "own", values: [...set(a, "여론조사꽃"), ...set(b, "여론조사꽃")] }], c.pdfs, c.article).findings;
  const f = run(own, ars);
  assert.equal(f.slice(0, 7).filter(x => x.status === GREEN).length, 7, f[0].detail);
  assert.equal(f.slice(7).filter(x => x.outsidePdf && x.status !== GREEN && x.status !== RED).length, 7, f[7].detail);
  // 한 칸이라도 이번 조사 값이 어긋나면(변조) 묶음 규칙을 쓰지 않는다: 초록 0
  const g = run(["15.1", "28.4", "24.5", "31.3", "43.5", "55.8", "0.8"], ars);
  assert.equal(g.filter(x => x.status === GREEN).length, 0);
  assert.equal(g.filter(x => x.status === RED).length, 0);
}
// 7) 한 기사·두 조사 검토(그림이 '불분명'): 같은 표 서로 다른 칸 4개 이상이 정확히 같으면 그 숫자만 초록, 3개 이하면 회색
{
  const c = load("dt17395");
  const tableId = buildAiTables(c.pdfs).findIndex(t => /국정운영/.test(t.title));
  const cols = ["매우잘하고있다", "잘하는편이다", "잘못하는편이다", "매우잘못하고있다", "잘하고있다", "잘못하고있다", "모름·무응답"];
  const surveys = { active: true, identify: () => null };
  const run = (raws, extra = []) => {
    const images = [{ index: 0, caption: "여론조사꽃 7일자 공표 자료 중 국정수행 평가 그래프", alt: "" }];
    const values = [...raws.map((raw, k) => ({ raw, label: `전체 ${cols[k]}`, row: "전체", column: cols[k], table_id: tableId, poll_name: "" })), ...extra];
    const out = applyImageReadings(images, [{ index: 0, state: "ok", values }], c.pdfs, c.article, surveys);
    assert.equal(images[0].pollScope, "unclear");
    return out.findings;
  };
  const f = run(["15.1", "28.4", "24.5", "31.3", "43.5", "55.8", "0.7"], [{ raw: "24.8", label: "ARS 매우잘하고있다", row: "ARS", column: "매우잘하고있다", table_id: -1, poll_name: "" }]);
  assert.equal(f.slice(0, 7).filter(x => x.status === GREEN).length, 7, f[0].detail);
  assert.notEqual(f[7].status, GREEN);
  const g = run(["15.1", "28.4", "24.5"]);                      // 3개뿐이면 그대로 회색
  assert.equal(g.filter(x => x.status === GREEN).length, 0);
  const h = run(["15.1", "28.4", "24.5", "31.3", "44.5"]);       // 하나 틀리면 맞는 4개만 초록, 틀린 것은 회색(빨강 없음)
  assert.equal(h.filter(x => x.status === GREEN).length, 4);
  assert.equal(h.filter(x => x.status === RED).length, 0);
}
// 8) 한 기사·여러 조사: 다른 조사 탭에서 초록인 같은 그림 숫자는 이 탭에서 연보라(어느 조사 값인지 적음). 초록은 그대로.
{
  const img = (i, status, label, raw) => ({ id: `image-0-${i}`, status, image: { index: 0, label, raw }, detail: "" });
  const a = { number: "17394", findings: [img(0, "추가 확인 필요", "CATI 매우잘하고있다", "15.1"), img(1, "충족·일치", "전체 매우잘하고있다", "24.8"), img(2, "추가 확인 필요", "CATI 기타", "99.9")] };
  const b = { number: "17395", findings: [img(0, "충족·일치", "전체 매우잘하고있다", "15.1"), img(1, "추가 확인 필요", "ARS 매우잘하고있다", "24.8")] };
  markSiblingImageValues([a, b]);
  assert.equal(a.findings[0].outsidePdf, true); assert.match(a.findings[0].detail, /17395/);
  assert.equal(a.findings[1].status, GREEN); assert.equal(a.findings[1].outsidePdf, undefined);
  assert.equal(a.findings[2].outsidePdf, undefined);           // 다른 탭에서도 확인 안 된 숫자는 회색 그대로
  assert.equal(b.findings[1].outsidePdf, true); assert.match(b.findings[1].detail, /17394/);
}
console.log("feedback_1208 ok");
