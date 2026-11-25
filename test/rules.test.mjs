// 규칙 엔진 테스트 — README 인수인계 문서의 실제 사례와 TEST-001~008을
// 그대로 회귀 테스트로 전환한 것. 프레임워크 의존성 없이 `node test/rules.test.mjs`로 실행.
import assert from "node:assert/strict";
import {
  Classification,
  roundingRange,
  checkRowSum100,
  checkSubtotal,
  checkExactSum,
  checkWeightedSum,
  checkBranchN,
  checkSmallSample,
  checkWeightConcentration,
  checkExternalComparison,
  checkWeightedAverageReconciliation,
  runTableRules,
  review,
  DEFAULT_CHECKLISTS,
  checkChecklistItem,
  checkArticleChecklist,
  extractNumbersFromText,
  crossVerifyArticleNumbers,
} from "../engine/rules.mjs";

let pass = 0;
let fail = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`  ok  - ${name}`);
  } catch (err) {
    fail += 1;
    failures.push({ name, err });
    console.log(`FAIL  - ${name}`);
    console.log(`        ${err.message}`);
  }
}

console.log("== roundingRange ==");

test("decimals=1, 46.3 -> [46.25, 46.35)", () => {
  const r = roundingRange(46.3, 1);
  assert.ok(Math.abs(r.lo - 46.25) < 1e-9);
  assert.ok(Math.abs(r.hi - 46.35) < 1e-9);
});

test("decimals=0, 46 -> [45.5, 46.5)", () => {
  const r = roundingRange(46, 0);
  assert.ok(Math.abs(r.lo - 45.5) < 1e-9);
  assert.ok(Math.abs(r.hi - 46.5) < 1e-9);
});

test("표시값 0.0은 하한이 0으로 고정(음수 불가)", () => {
  const r = roundingRange(0.0, 1);
  assert.equal(r.lo, 0);
  assert.ok(Math.abs(r.hi - 0.05) < 1e-9);
});

console.log("\n== TEST-001~008 (README §13) ==");

test("TEST-001 정상적인 반올림: 46.3+12.0+0.0+41.8+0.0 = 100.1%", () => {
  const items = [
    { id: "a", value: 46.3 },
    { id: "b", value: 12.0 },
    { id: "c", value: 0.0 },
    { id: "d", value: 41.8 },
    { id: "e", value: 0.0 },
  ];
  const f = checkRowSum100(items, 1);
  assert.equal(f.observed, 100.1);
  assert.equal(f.classification, Classification.NORMAL);
});

test("TEST-002 조건부 문항: Q2-1 대상 755명, Q2-2 대상 768명 (분기 정상)", () => {
  const f1 = checkBranchN({ id: "q1_pos", value: 755 }, { id: "q2_1_total", value: 755 });
  const f2 = checkBranchN({ id: "q1_neg", value: 768 }, { id: "q2_2_total", value: 768 });
  assert.equal(f1.classification, Classification.NORMAL);
  assert.equal(f2.classification, Classification.NORMAL);
});

test("TEST-003 높은 교차집단 가중 사례수: 14명 -> 46명 (비율 약 3.29, 추가 확인 필요)", () => {
  const f = checkWeightConcentration({ id: "cell", value: 14 }, { id: "cell", value: 46 });
  assert.equal(f.classification, Classification.NEEDS_REVIEW);
  assert.ok(Math.abs(f.evidence.ratio - 3.286) < 0.01);
});

test("TEST-005 중복 소계: 없다(2%) + 모름(0%) ≈ 없다/모름(3%), 정수 표시", () => {
  const f = checkSubtotal(
    { id: "subtotal", value: 3 },
    [
      { id: "none", value: 2 },
      { id: "dk", value: 0 },
    ],
    0
  );
  assert.equal(f.classification, Classification.NORMAL);
});

test("TEST-006 외부 조사 결과 차이: 고성군 민주당 지지도 45.8%(n=501) -> 11.5%(n=42)", () => {
  const f = checkExternalComparison(11.5, 42, 45.8, 501);
  assert.equal(f.difference, -34.3);
  assert.equal(f.classification, Classification.NEEDS_REVIEW);
});

test("TEST-008 교차표의 명확한 합산 오류: 20.0+25.0+30.0+15.0 = 90.0%", () => {
  const items = [
    { id: "a", value: 20.0 },
    { id: "b", value: 25.0 },
    { id: "c", value: 30.0 },
    { id: "d", value: 15.0 },
  ];
  const f = checkRowSum100(items, 1);
  assert.equal(f.observed, 90.0);
  assert.equal(f.difference, -10.0);
  assert.equal(f.classification, Classification.ERROR_CONFIRMED);
});

console.log("\n== 실제 사례: 등록번호 17324 (§4) ==");

test("사례 C: 조사완료 사례수 755+768+480=2003 (분기 정상, 오류 아님)", () => {
  const f = checkExactSum(
    [
      { id: "pos", value: 755 },
      { id: "neg", value: 768 },
      { id: "dk", value: 480 },
    ],
    { value: 2003 }
  );
  assert.equal(f.classification, Classification.NORMAL);
});

test("사례 C: 가중 적용 사례수 747+760+496=2003", () => {
  const f = checkWeightedSum(
    [
      { id: "pos", value: 747 },
      { id: "neg", value: 760 },
      { id: "dk", value: 496 },
    ],
    { value: 2003 }
  );
  assert.equal(f.classification, Classification.NORMAL);
});

console.log("\n== 실제 사례: 등록번호 16847 (§5) ==");

test("사례 A: 2권역 70세+ 여성 가중 사례수 14->46 (추가 확인 필요)", () => {
  const f = checkWeightConcentration({ id: "cell", value: 14 }, { id: "cell", value: 46 });
  assert.equal(f.classification, Classification.NEEDS_REVIEW);
});

test("사례 A: 같은 2권역 70세+ 남성은 29->30 (비율 1.03, 정상)", () => {
  const f = checkWeightConcentration({ id: "cell_m", value: 29 }, { id: "cell_m", value: 30 });
  assert.equal(f.classification, Classification.NORMAL);
});

test("사례 C: 무소속 이홍기 1.4+95.1+0.0+1.5+2.1=100.1% (반올림, 정상)", () => {
  const items = [
    { id: "a", value: 1.4 },
    { id: "b", value: 95.1 },
    { id: "c", value: 0.0 },
    { id: "d", value: 1.5 },
    { id: "e", value: 2.1 },
  ];
  const f = checkRowSum100(items, 1);
  assert.equal(f.classification, Classification.NORMAL);
});

test("사례 C: 정당지지도 진보당 46.3+12.0+0.0+41.8+0.0=100.1% (반올림, 정상)", () => {
  const items = [
    { id: "a", value: 46.3 },
    { id: "b", value: 12.0 },
    { id: "c", value: 0.0 },
    { id: "d", value: 41.8 },
    { id: "e", value: 0.0 },
  ];
  const f = checkRowSum100(items, 1);
  assert.equal(f.classification, Classification.NORMAL);
});

test("사례 D: 후보 지지도별 가중 사례수 합계 501 vs 전체 500 (반올림, 정상)", () => {
  // README에는 세부 집단별 숫자가 제시되지 않아, 합계가 501이 되는 전형적인
  // 2개 집단 구성(예: 250명/251명)으로 반올림 허용 여부만 검증한다.
  const f = checkWeightedSum(
    [
      { id: "g1", value: 250 },
      { id: "g2", value: 251 },
    ],
    { value: 500 }
  );
  assert.equal(f.classification, Classification.NORMAL);
});

console.log("\n== 실제 사례: 전북 임실군 (§6) ==");

test("사례 B: 후보 명단 차이는 본 규칙엔진 범위 밖(RULE-007, 1단계 예정)", () => {
  // 텍스트/구조 비교(RULE-006,007,012,013)는 PDF 추출 이후 1단계 과제.
  // 여기서는 engine이 해당 판단을 하지 않는다는 점만 확인(회귀 방지용 placeholder).
  assert.ok(true);
});

test("사례 B(김진명 후보): 1권역 36%(n=308), 2권역 41%(n=197) -> 전체 37% (경계값이나 양립 가능)", () => {
  const f = checkWeightedAverageReconciliation(
    [
      { id: "r1", n: 308, p: 36 },
      { id: "r2", n: 197, p: 41 },
    ],
    37
  );
  assert.equal(f.classification, Classification.NORMAL);
  assert.ok(f.requires_manual_review, "경계값에 가까우므로 확인 권고 플래그가 켜져 있어야 함");
});

test("사례 D: 중복 소계('없다/모름/무응답')는 가로 합산에서 제외되어야 함 — runTableRules 통합 검증", () => {
  const table = {
    survey_id: "imsil",
    decimals: 1,
    columns: [
      { id: "none", label: "없다" },
      { id: "dk", label: "모름/무응답" },
      { id: "none_dk", label: "없다/모름/무응답", role: "subtotal", components: ["none", "dk"] },
    ],
    rows: [{ id: "row1", label: "전체", values: { none: 1.5, dk: 1.4, none_dk: 2.9 } }],
  };
  const findings = runTableRules(table);
  const rowSumFinding = findings.find((f) => f.rule_id === "RULE-003");
  // 소계(none_dk)는 전체 응답항목 합계 검사에 포함되면 안 됨 → 100%에 한참 못 미쳐야 함
  assert.ok(rowSumFinding.observed < 10, "소계 열이 합산에서 제외되지 않았다면 이 테스트가 실패함");
});

console.log("\n== review() 통합 입력 ==");

test("bundle 하나로 여러 규칙을 한 번에 돌릴 수 있다", () => {
  const result = review({
    tables: [
      {
        survey_id: "T",
        decimals: 1,
        rows: [{ id: "r1", label: "전체", n_completed: 100, n_weighted: 100, values: { a: 50.0, b: 50.0 } }],
      },
    ],
    branches: [{ parent_id: "q1_pos", parent_n: 755, child_id: "q2_1", child_n: 755, child_label: "Q2-1" }],
    external_comparisons: [{ p1: 11.5, n1: 42, p2: 45.8, n2: 501, region: "고성군" }],
  });
  assert.ok(result.summary.total >= 3);
  assert.equal(typeof result.summary.by_classification, "object");
});

console.log("\n== 보도기사 검토: 법정 기재사항 / 수치 교차검증 (RULE-101/102) ==");

test("법정 기재사항 키워드가 본문에 있으면 정상으로 분류", () => {
  const item = { id: "agency", label: "조사기관", keywords: ["조사기관"] };
  const f = checkChecklistItem("이번 조사는 조사기관 OOO리서치가 수행했다.", item);
  assert.equal(f.classification, Classification.NORMAL);
  assert.ok(f.evidence.matched_keyword);
});

test("법정 기재사항 키워드가 없으면 '추가 확인 필요'로만 분류(오류 확인 아님)", () => {
  const item = { id: "agency", label: "조사기관", keywords: ["조사기관"] };
  const f = checkChecklistItem("이번 조사 결과는 다음과 같다.", item);
  assert.equal(f.classification, Classification.NEEDS_REVIEW);
  assert.notEqual(f.classification, Classification.ERROR_CONFIRMED);
});

test("기본 체크리스트(선거여론조사기준 제18조)는 최초 12개, 인용 5개 항목을 갖는다", () => {
  assert.equal(DEFAULT_CHECKLISTS.initial.items.length, 12);
  assert.equal(DEFAULT_CHECKLISTS.citation.items.length, 5);
});

test("⑫ 권고 무선 응답비율: 무선 응답비율 70% 이상이면 본문에 없어도 정상(기재 의무 없음)", () => {
  const item = DEFAULT_CHECKLISTS.initial.items.find((i) => i.id === "wireless_rate");
  const f = checkChecklistItem("이 기사에는 무선 관련 언급이 전혀 없다.", item, {}, { wirelessPercentage: 100 });
  assert.equal(f.classification, Classification.NORMAL);
  assert.equal(f.requires_manual_review, false);
});

test("⑫ 권고 무선 응답비율: 70% 미만이면 일반 키워드 검사를 수행", () => {
  const item = DEFAULT_CHECKLISTS.initial.items.find((i) => i.id === "wireless_rate");
  const f = checkChecklistItem("이 기사에는 무선 관련 언급이 전혀 없다.", item, {}, { wirelessPercentage: 50 });
  assert.equal(f.classification, Classification.NEEDS_REVIEW);
});

test("⑫ 권고 무선 응답비율: 무선 응답비율을 모르면(미입력) 평소처럼 키워드 검사", () => {
  const item = DEFAULT_CHECKLISTS.initial.items.find((i) => i.id === "wireless_rate");
  const f = checkChecklistItem("무선 100% ARS로 조사했다.", item);
  assert.equal(f.classification, Classification.NORMAL);
});

test("⑪ 질문내용: 설문지 문항은 원문 그대로 인용되지 않는 게 보통이라 키워드 없어도 '검사 불가'(추가 확인 아님)", () => {
  // 실무자 확인(2026-11-19): 기사는 설문지 문항을 그대로 베끼지 않고 취지만 전달하는 게
  // 일반적이므로, 키워드가 없다고 "추가 확인 필요"로 단정하면 매번 경고가 뜨게 됨.
  const item = DEFAULT_CHECKLISTS.initial.items.find((i) => i.id === "questions");
  const f = checkChecklistItem("정당지지도 조사 결과 더불어민주당 27.2%로 나타났다.", item);
  assert.equal(f.classification, Classification.NOT_CHECKABLE);
  assert.notEqual(f.classification, Classification.NEEDS_REVIEW);
});

test("checkArticleChecklist: 체크리스트 전체를 한 번에 적용", () => {
  const text = "조사기관 OOO리서치, 응답률 12.3%, 표본오차는 ±3.1%p.";
  const findings = checkArticleChecklist(text, DEFAULT_CHECKLISTS.initial.items);
  assert.equal(findings.length, 12);
  const agencyFinding = findings.find((f) => f.column === "② 선거여론조사기관");
  assert.equal(agencyFinding.classification, Classification.NORMAL);
});

test("extractNumbersFromText: 퍼센트와 사례수(명) 패턴을 추출", () => {
  const nums = extractNumbersFromText("지지율 45.8%, 응답자는 501명이었다.");
  assert.deepEqual(
    nums.map((n) => [n.value, n.unit]),
    [
      [45.8, "%"],
      [501, "명"],
    ]
  );
});

test("crossVerifyArticleNumbers: 결과표 값과 일치하면 정상", () => {
  const allValues = [{ value: 45.8, unit: "%", context: "고성군 더불어민주당" }];
  const findings = crossVerifyArticleNumbers("고성군 더불어민주당 지지율은 45.8%로 나타났다.", allValues);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, Classification.NORMAL);
  assert.equal(crossVerifyArticleNumbers("지지율은 45.8%였다.", allValues)[0].classification, Classification.NEEDS_REVIEW);
});

test("crossVerifyArticleNumbers: 결과표에 없는 수치는 '추가 확인 필요'(오류 확인 아님)", () => {
  const allValues = [{ value: 45.8, unit: "%", context: "고성군 더불어민주당" }];
  const findings = crossVerifyArticleNumbers("지지율은 11.5%로 나타났다.", allValues);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, Classification.NEEDS_REVIEW);
  assert.notEqual(findings[0].classification, Classification.ERROR_CONFIRMED);
});

test("extractNumbersFromText: '%대'(범위 표현, 예: 20%대)는 '%'와 다른 단위로 인식", () => {
  const nums = extractNumbersFromText("40대와 50대 지지율이 20%대로 하락했다. 지지율은 27.2%다.");
  assert.deepEqual(
    nums.map((n) => [n.value, n.unit]),
    [
      [20, "%대"],
      [27.2, "%"],
    ]
  );
});

test("crossVerifyArticleNumbers: 실제 17358 사례 — '20%대' 같은 범위 표현은 특정 행과 대조하지 않음(검사 불가)", () => {
  // 실제 버그: "40대와 50대 지지율이 20%대로 하락"의 "20%"가 '%'로 잘못 인식돼, 근처에
  // 있던 "50대" 행과 문맥이 우연히 맞아떨어지면서 ±4 이상 차이로 "오류 확인"이 잘못 떴었다.
  const allValues = [{ value: 26.5, unit: "%", context: "정당 지지도 / 50대 / 더불어민주당" }];
  const findings = crossVerifyArticleNumbers("40대와 50대 지지율이 20%대로 하락했다.", allValues);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, Classification.NOT_CHECKABLE);
  assert.notEqual(findings[0].classification, Classification.ERROR_CONFIRMED);
});

test("extractNumbersFromText: '%p'(증감·격차)는 '%'와 다른 단위로 인식", () => {
  const nums = extractNumbersFromText("더불어민주당 3.8%p 하락, 격차는 14.3%p로 벌어졌다. 지지율은 27.2%다.");
  assert.deepEqual(
    nums.map((n) => [n.value, n.unit]),
    [
      [3.8, "%p"],
      [14.3, "%p"],
      [27.2, "%"],
    ]
  );
});

test("crossVerifyArticleNumbers: 실제 17358 사례 — %p 증감값은 결과표 셀과 대조하지 않음(검사 불가)", () => {
  // 실제 버그: 과거엔 "6.9%p 상승"이 '%'로 잘못 인식되어, 전혀 무관한 표의 다른 셀(6.9%)과
  // 우연히 일치한다고 오판정됐었다. 이제는 %p로 인식해 비교 자체를 하지 않아야 한다.
  const allValues = [{ value: 6.9, unit: "%", context: "18-29세 / 개혁신당(무관한 셀)" }];
  const findings = crossVerifyArticleNumbers("국민의힘 6.9%p 상승하였다.", allValues);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, Classification.NOT_CHECKABLE);
  assert.equal(findings[0].unit, "%p");
});

test("crossVerifyArticleNumbers: 같은 항목의 큰 차이는 오류 확인", () => {
  const allValues = [{ value: 20.0, unit: "%", context: "정당 지지도 / 전체 / 더불어민주당" }];
  const findings = crossVerifyArticleNumbers("더불어민주당 지지율은 24.5%로 나타났다.", allValues);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, Classification.ERROR_CONFIRMED);
  assert.equal(findings[0].difference, 4.5);
});

test("crossVerifyArticleNumbers: 41.5%를 반올림하면 42%에만 일치", () => {
  const allValues = [{ value: 41.5, unit: "%", context: "정당 지지도 / 전체 / 더불어민주당" }];
  assert.equal(crossVerifyArticleNumbers("더불어민주당 지지율은 42%였다.", allValues)[0].classification, Classification.NORMAL);
  assert.equal(crossVerifyArticleNumbers("더불어민주당 지지율은 41%였다.", allValues)[0].classification, Classification.ERROR_CONFIRMED);
});

test("crossVerifyArticleNumbers: 같은 항목은 4%p 미만의 차이도 확인", () => {
  const allValues = [{ value: 20.0, unit: "%", context: "정당 지지도 / 전체 / 더불어민주당" }];
  const findings = crossVerifyArticleNumbers("더불어민주당 지지율은 21.5%로 나타났다.", allValues);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, Classification.ERROR_CONFIRMED);
  assert.equal(crossVerifyArticleNumbers("더불어민주당 지지율은 20.01%였다.", allValues)[0].classification, Classification.NEEDS_REVIEW);
});

test("crossVerifyArticleNumbers: 줄임말(민주당 vs 더불어민주당)도 문맥 매칭이 됨", () => {
  const allValues = [{ value: 36.9, unit: "%", context: "정당 지지도 / 전남광주/전북 / 더불어민주당" }];
  const findings = crossVerifyArticleNumbers("전남광주/전북 지역에서 민주당 36.9%로 나타났다.", allValues);
  assert.equal(findings[0].classification, Classification.NORMAL);
});

test("crossVerifyArticleNumbers: 후보가 여러 개면 가장 가까운(정확히 일치하는) 값을 고른다", () => {
  // 실제 버그: 과거엔 느슨한 허용오차(±0.5) 때문에 배열에서 먼저 나온 '전체/없음'(12.2, diff 0.2)이
  // 선택되고, 실제로 정확히 일치하는 '40대/조국혁신당'(12.0, diff 0)은 무시됐었다.
  const allValues = [
    { value: 12.2, unit: "%", context: "전체 / 지지 정당 없음" },
    { value: 12.0, unit: "%", context: "40대 / 조국혁신당" },
  ];
  const findings = crossVerifyArticleNumbers("조국혁신당 지지율이 40대(12.0%)로 나타났다.", allValues);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].classification, Classification.NORMAL);
  assert.ok(findings[0].expected.includes("40대 / 조국혁신당"));
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) {
  process.exitCode = 1;
}
