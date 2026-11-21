// 선거여론조사 결과통계표 자동 검산 엔진 (0단계)
//
// 의존성 없는 순수 ES 모듈. Node(`node --test` 불필요, 자체 러너 사용)와
// 브라우저(<script type="module">) 양쪽에서 그대로 동작한다.
//
// 이 모듈은 "구조화된 표 데이터(JSON)"를 입력으로 받아 산술 검증만 수행한다.
// PDF에서 표를 추출하는 작업(1단계)과, 질문지·등록현황과의 문구/구조 비교
// (RULE-006, RULE-007, RULE-012, RULE-013)는 범위 밖이며 docs/ROADMAP.md 참고.
//
// 핵심 원칙(README §15 금지사항 반영):
//   - AI/추측이 아니라 검증 가능한 계산으로만 판정한다.
//   - 반올림으로 설명되는 차이와 실제 오류를 구간(interval) 계산으로 구분한다.
//   - 확실성이 부족하면 무조건 "추가 확인 필요"로 분류한다(오류로 단정하지 않음).

// ---------------------------------------------------------------------------
// 판정 등급 (확실성 축) — README §10 A/B/C + "검사 불가" 상태 추가
// ---------------------------------------------------------------------------
export const Classification = Object.freeze({
  ERROR_CONFIRMED: "오류 확인", // 객관적 증거로 오류가 확인됨
  NEEDS_REVIEW: "추가 확인 필요", // 이상 징후는 있으나 문서만으로 확정 불가
  NORMAL: "정상 또는 설명 가능", // 반올림 등으로 정상 설명됨
  NOT_CHECKABLE: "검사 불가", // 입력 데이터가 부족해 판정 자체를 할 수 없음
});

// 영향도 축 — 결과 수치에 영향을 주는지, 표기 문제인지 구분
export const Impact = Object.freeze({
  VALUE: "결과 수치", // 집계된 숫자 자체가 틀렸거나 의심되는 경우
  DOCUMENT: "문서·표기", // 용어/번호 표기 등 수치와 무관한 문제
  INFO: "참고 정보", // 통계적 주의사항(소표본 등), 판정이 아닌 정보 제공
});

const EPS = 1e-9;

// ---------------------------------------------------------------------------
// 반올림 구간 계산
// ---------------------------------------------------------------------------
// 표시값(decimals 자리까지 반올림된 값)이 가질 수 있는 "참값"의 구간을 구한다.
// half-up(사사오입, 0.05 → 0.1쪽으로) 기준이 기본값이며, 표시값이 0인 경우는
// 음수가 될 수 없으므로 하한을 0으로 자른다(표시값이 음수인 경우는 다루지 않음).
//
// 예) decimals=1, displayed=46.3  → [46.25, 46.35)
//     decimals=0, displayed=46   → [45.5, 46.5)
//     decimals=1, displayed=0.0  → [0, 0.05)
export function roundingRange(displayed, decimals, { mode = "half-up" } = {}) {
  if (!Number.isFinite(displayed)) {
    throw new TypeError(`displayed 값이 숫자가 아님: ${displayed}`);
  }
  const step = Math.pow(10, -decimals);
  const half = step / 2;
  let lo = displayed - half;
  let hi = displayed + half;
  if (displayed <= EPS) lo = 0; // 0% 또는 0명은 음수가 될 수 없음
  if (mode === "half-up") {
    // half-up: 경계값(.05)은 위로 올라감 → 하한 포함, 상한 미포함
    return { lo, hi, displayed, decimals };
  }
  // half-even(은행원 반올림) 등 다른 규칙은 필요 시 확장
  return { lo, hi, displayed, decimals };
}

// 두 구간이 겹치는지(= 공통 참값이 존재하는지) 확인
function intervalsOverlap(aLo, aHi, bLo, bHi) {
  return aLo - EPS <= bHi && bLo <= aHi + EPS;
}

// 값 target이 [lo, hi) 구간에 포함되는지 (epsilon 허용)
function inRange(target, lo, hi) {
  return target >= lo - EPS && target < hi + EPS;
}

// 구간 안에서 target이 경계에 얼마나 가까운지(0~1, 0=정중앙, 1=경계에 닿음)
// margin이 작을수록 "반올림 전 값이 거의 끝까지 가야만 성립" → 경계값 주의
function boundaryTightness(target, lo, hi) {
  const half = (hi - lo) / 2;
  if (half <= EPS) return 1;
  const center = (lo + hi) / 2;
  const dist = Math.abs(target - center);
  return Math.min(1, dist / half);
}

function round(n, digits = 2) {
  const f = Math.pow(10, digits);
  return Math.round((n + Number.EPSILON) * f) / f;
}

// ---------------------------------------------------------------------------
// Finding(발견사항) 생성 helper — README §12 근거 JSON 구조를 따른다
// ---------------------------------------------------------------------------
let _findingSeq = 0;
function makeFinding(base) {
  _findingSeq += 1;
  return {
    finding_id: `F${String(_findingSeq).padStart(4, "0")}`,
    rule_id: null,
    survey_id: null,
    source_file: null,
    pdf_page: null,
    printed_page: null,
    table_number: null,
    table_title: null,
    row: null,
    column: null,
    observed: null,
    expected: null,
    difference: null,
    unit: null,
    classification: null,
    impact: null,
    requires_manual_review: true,
    explanation: "",
    evidence: null,
    ...base,
  };
}

function resetFindingSeq() {
  _findingSeq = 0;
}
export { resetFindingSeq as _resetFindingSeqForTests };

// ---------------------------------------------------------------------------
// RULE-003: 행별 백분율 합계 ≈ 100%  (반올림 구간 기반)
// ---------------------------------------------------------------------------
// items: [{ id, label, value }]  — 소계(subtotal)는 호출 전에 제외하고 넘길 것
// decimals: 표시 소수 자릿수 (1 = 소수1자리, 0 = 정수)
export function checkRowSum100(items, decimals, meta = {}) {
  if (!items || items.length === 0) {
    return makeFinding({
      rule_id: "RULE-003",
      classification: Classification.NOT_CHECKABLE,
      impact: Impact.VALUE,
      explanation: "검사할 응답항목이 없음(모두 소계로 제외되었거나 데이터 누락).",
      ...meta,
    });
  }
  let lo = 0;
  let hi = 0;
  let observedSum = 0;
  for (const it of items) {
    const r = roundingRange(it.value, decimals);
    lo += r.lo;
    hi += r.hi;
    observedSum += it.value;
  }
  observedSum = round(observedSum, 4);
  const diff = round(observedSum - 100, 4);
  const overlaps = inRange(100, lo, hi);
  const tightness = overlaps ? boundaryTightness(100, lo, hi) : null;

  let classification;
  let explanation;
  if (!overlaps) {
    classification = Classification.ERROR_CONFIRMED;
    explanation =
      `표시값 합계 ${observedSum}% (차이 ${diff > 0 ? "+" : ""}${diff}%p)가 ` +
      `반올림 허용구간 [${round(lo, 3)}, ${round(hi, 3)}) 밖에 있어 반올림으로 설명되지 않음.`;
  } else if (tightness !== null && tightness > 0.8) {
    classification = Classification.NORMAL;
    explanation =
      `표시값 합계 ${observedSum}%는 반올림 허용구간 [${round(lo, 3)}, ${round(hi, 3)})에 ` +
      `포함되나 경계값에 가까움(100%는 하한/상한 근처에서만 성립). 반올림 전 수치 확인 권고.`;
  } else {
    classification = Classification.NORMAL;
    explanation =
      `표시값 합계 ${observedSum}%는 소수점 ${decimals}자리 반올림으로 설명 가능 ` +
      `(허용구간 [${round(lo, 3)}, ${round(hi, 3)})).`;
  }

  return makeFinding({
    rule_id: "RULE-003",
    observed: observedSum,
    expected: 100,
    difference: diff,
    unit: "%p",
    classification,
    impact: Impact.VALUE,
    requires_manual_review: classification !== Classification.NORMAL,
    explanation,
    evidence: { lo: round(lo, 4), hi: round(hi, 4), items: items.map((i) => ({ id: i.id, value: i.value })) },
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// RULE-004: 소계 검산 (소계 = 구성항목의 합)
// ---------------------------------------------------------------------------
export function checkSubtotal(subtotal, components, decimals, meta = {}) {
  const subR = roundingRange(subtotal.value, decimals);
  let compLo = 0;
  let compHi = 0;
  let compSum = 0;
  for (const c of components) {
    const r = roundingRange(c.value, decimals);
    compLo += r.lo;
    compHi += r.hi;
    compSum += c.value;
  }
  compSum = round(compSum, 4);
  const overlap = intervalsOverlap(subR.lo, subR.hi, compLo, compHi);
  const diff = round(subtotal.value - compSum, 4);

  const classification = overlap ? Classification.NORMAL : Classification.ERROR_CONFIRMED;
  const explanation = overlap
    ? `소계 표시값 ${subtotal.value}%와 구성항목 합 ${compSum}%는 반올림으로 설명 가능 ` +
      `(소계 구간 [${round(subR.lo, 3)}, ${round(subR.hi, 3)}), 구성항목 합 구간 [${round(compLo, 3)}, ${round(compHi, 3)})).`
    : `소계 표시값 ${subtotal.value}%와 구성항목 합 ${compSum}%(차이 ${diff}%p)가 반올림으로 설명되지 않음.`;

  return makeFinding({
    rule_id: "RULE-004",
    row: meta.row,
    column: subtotal.id,
    observed: subtotal.value,
    expected: compSum,
    difference: diff,
    unit: "%p",
    classification,
    impact: Impact.VALUE,
    requires_manual_review: classification !== Classification.NORMAL,
    explanation,
    evidence: {
      subtotal_range: [round(subR.lo, 4), round(subR.hi, 4)],
      components_range: [round(compLo, 4), round(compHi, 4)],
      components: components.map((c) => ({ id: c.id, value: c.value })),
    },
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// RULE-001: 조사완료 사례수(원사례수) 합계 — 정수 실측값이므로 정확히 일치해야 함
// ---------------------------------------------------------------------------
export function checkExactSum(parts, total, meta = {}) {
  const sum = parts.reduce((s, p) => s + p.value, 0);
  const diff = total.value - sum;
  const classification = diff === 0 ? Classification.NORMAL : Classification.ERROR_CONFIRMED;
  const explanation =
    diff === 0
      ? `${parts.map((p) => `${p.label ?? p.id}(${p.value})`).join(" + ")} = ${sum} = 전체(${total.value}명). 정상.`
      : `${parts.map((p) => `${p.label ?? p.id}(${p.value})`).join(" + ")} = ${sum} ≠ 전체(${total.value}명). ` +
        `조사완료 사례수는 반올림 대상이 아닌 실측값이므로 정확히 일치해야 함.`;

  return makeFinding({
    rule_id: "RULE-001",
    observed: sum,
    expected: total.value,
    difference: diff,
    unit: "명",
    classification,
    impact: Impact.VALUE,
    requires_manual_review: classification !== Classification.NORMAL,
    explanation,
    evidence: { parts: parts.map((p) => ({ id: p.id, value: p.value })) },
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// RULE-002: 가중 적용 사례수 합계 — 정수로 "표시"된 값이므로 반올림 구간으로 검사
// ---------------------------------------------------------------------------
export function checkWeightedSum(parts, total, meta = {}) {
  let lo = 0;
  let hi = 0;
  let sum = 0;
  for (const p of parts) {
    const r = roundingRange(p.value, 0); // 가중 사례수는 정수로 표시됨
    lo += r.lo;
    hi += r.hi;
    sum += p.value;
  }
  const overlap = inRange(total.value, lo, hi);
  const diff = total.value - sum;
  const classification = overlap ? Classification.NORMAL : Classification.ERROR_CONFIRMED;
  const explanation = overlap
    ? `표시 사례수 합계 ${sum}명과 전체 ${total.value}명의 차이(${diff}명)는 ` +
      `정수 반올림으로 설명 가능(허용구간 [${round(lo, 2)}, ${round(hi, 2)})).`
    : `표시 사례수 합계 ${sum}명과 전체 ${total.value}명의 차이(${diff}명)는 ` +
      `반올림 허용구간 [${round(lo, 2)}, ${round(hi, 2)}) 밖에 있어 설명되지 않음.`;

  return makeFinding({
    rule_id: "RULE-002",
    observed: sum,
    expected: total.value,
    difference: diff,
    unit: "명",
    classification,
    impact: Impact.VALUE,
    requires_manual_review: classification !== Classification.NORMAL,
    explanation,
    evidence: { lo: round(lo, 2), hi: round(hi, 2), parts: parts.map((p) => ({ id: p.id, value: p.value })) },
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// RULE-005: 조건부 문항(분기) 사례수 검증
// ---------------------------------------------------------------------------
// parentN: 분기 조건을 만족하는 상위 문항의 사례수 (예: Q1 긍정평가 755명)
// childN: 후속 문항(Q2-1 등)에 표시된 전체 사례수
// weighted: true면 반올림 구간으로, false(기본)면 정확히 일치해야 함
export function checkBranchN(parentN, childN, meta = {}, { weighted = false } = {}) {
  let classification;
  let explanation;
  let diff = childN.value - parentN.value;

  if (!weighted) {
    classification = diff === 0 ? Classification.NORMAL : Classification.NEEDS_REVIEW;
    explanation =
      diff === 0
        ? `${childN.label ?? childN.id}의 사례수(${childN.value}명)가 분기 조건 ` +
          `${parentN.label ?? parentN.id}(${parentN.value}명)과 정확히 일치. 정상 분기 처리.`
        : `${childN.label ?? childN.id}의 사례수(${childN.value}명)가 분기 조건 ` +
          `${parentN.label ?? parentN.id}(${parentN.value}명)과 다름(차이 ${diff}명). ` +
          `분기 구조를 다시 확인 필요(조건부 문항의 보기 중 일부 무응답 처리 가능성 등).`;
  } else {
    const r = roundingRange(parentN.value, 0);
    const overlap = inRange(childN.value, r.lo, r.hi);
    classification = overlap ? Classification.NORMAL : Classification.NEEDS_REVIEW;
    explanation = overlap
      ? `가중 사례수 기준으로도 반올림 범위 내에서 분기 조건과 일치.`
      : `가중 사례수 기준으로 분기 조건(허용구간 [${round(r.lo, 2)}, ${round(r.hi, 2)}))과 차이(${diff}명).`;
  }

  return makeFinding({
    rule_id: "RULE-005",
    observed: childN.value,
    expected: parentN.value,
    difference: diff,
    unit: "명",
    classification,
    impact: Impact.VALUE,
    requires_manual_review: classification !== Classification.NORMAL,
    explanation,
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// RULE-009: 소표본 경고 (법적 기준이 아닌 통계적 주의 기준)
// ---------------------------------------------------------------------------
export function checkSmallSample(nCompleted, meta = {}, { threshold = 30 } = {}) {
  const flagged = nCompleted.value < threshold;
  return makeFinding({
    rule_id: "RULE-009",
    observed: nCompleted.value,
    expected: `≥ ${threshold}`,
    difference: nCompleted.value - threshold,
    unit: "명",
    classification: flagged ? Classification.NEEDS_REVIEW : Classification.NORMAL,
    impact: Impact.INFO,
    requires_manual_review: flagged,
    explanation: flagged
      ? `${nCompleted.label ?? nCompleted.id}의 조사완료 사례수(${nCompleted.value}명)가 ` +
        `통계적 소표본 주의 기준(n<${threshold})에 해당. 법령 위반 기준이 아니라 결과 해석 시 주의가 필요함을 의미.`
      : `조사완료 사례수(${nCompleted.value}명)는 소표본 주의 기준 이상.`,
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// RULE-010: 가중치 집중도
// ---------------------------------------------------------------------------
// nCompleted/nWeighted: 교차집단의 조사완료/가중적용 사례수
// declaredWeightRange: _1.pdf 등록현황에 기재된 가중값 허용 범위(선택) {min, max}
export function checkWeightConcentration(
  nCompleted,
  nWeighted,
  meta = {},
  { warnRatioHigh = 2.0, warnRatioLow = 0.5, declaredWeightRange = null } = {}
) {
  const ratio = nWeighted.value / nCompleted.value;
  const roundedRatio = round(ratio, 3);

  // 교차 셀이 가중 셀 정의와 정확히 일치하는 경우, ratio는 실제 적용 가중값 그 자체다.
  // 표시값(정수)의 반올림을 고려해 가능한 가중값 구간을 함께 계산한다.
  const compR = roundingRange(nCompleted.value, 0);
  const weightR = roundingRange(nWeighted.value, 0);
  const ratioLo = compR.hi > 0 ? weightR.lo / compR.hi : ratio;
  const ratioHi = compR.lo > 0 ? weightR.hi / compR.lo : ratio;

  let classification;
  let explanation;
  if (declaredWeightRange) {
    const withinDeclared = intervalsOverlap(ratioLo, ratioHi, declaredWeightRange.min, declaredWeightRange.max);
    classification = withinDeclared ? Classification.NORMAL : Classification.ERROR_CONFIRMED;
    explanation = withinDeclared
      ? `가중값 추정 구간 [${round(ratioLo, 3)}, ${round(ratioHi, 3)})이 등록현황에 기재된 ` +
        `허용 범위 [${declaredWeightRange.min}, ${declaredWeightRange.max}] 안에 있음.`
      : `가중값 추정 구간 [${round(ratioLo, 3)}, ${round(ratioHi, 3)})이 등록현황에 기재된 ` +
        `허용 범위 [${declaredWeightRange.min}, ${declaredWeightRange.max}]를 벗어남.`;
  } else {
    const flagged = ratio > warnRatioHigh || ratio < warnRatioLow;
    classification = flagged ? Classification.NEEDS_REVIEW : Classification.NORMAL;
    explanation = flagged
      ? `표시 사례수 비율(가중/완료 = ${roundedRatio})이 점검 기준(> ${warnRatioHigh} 또는 < ${warnRatioLow})을 초과. ` +
        `가중치 편중 여부 확인 필요(법적 허용 범위 위반과는 별도 판단 사항).`
      : `표시 사례수 비율(가중/완료 = ${roundedRatio})은 점검 기준 이내.`;
  }

  return makeFinding({
    rule_id: "RULE-010",
    observed: nWeighted.value,
    expected: nCompleted.value,
    difference: round(nWeighted.value - nCompleted.value, 2),
    unit: "명",
    classification,
    impact: declaredWeightRange ? Impact.VALUE : Impact.INFO,
    requires_manual_review: classification !== Classification.NORMAL,
    explanation,
    evidence: { ratio: roundedRatio, estimated_weight_range: [round(ratioLo, 3), round(ratioHi, 3)] },
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// RULE-011: 외부 조사와의 비교 (이표본 비율 z검정)
// ---------------------------------------------------------------------------
// p1, n1: 이번 조사 비율(%)과 사례수 / p2, n2: 외부 조사 비율(%)과 사례수
// designEffect: 가중의 영향으로 유효표본이 줄어드는 것을 보수적으로 반영(기본 1 = 미반영)
export function checkExternalComparison(
  p1,
  n1,
  p2,
  n2,
  meta = {},
  { zThresholdReview = 1.96, zThresholdConfirmed = 3.29, designEffect = 1 } = {}
) {
  const P1 = p1 / 100;
  const P2 = p2 / 100;
  const se = Math.sqrt(((P1 * (1 - P1)) / n1 + (P2 * (1 - P2)) / n2) * designEffect);
  const diff = round(p1 - p2, 2);
  const z = se > 0 ? Math.abs((P1 - P2) / se) : Infinity;

  let classification;
  let explanation;
  if (!Number.isFinite(z) || z >= zThresholdConfirmed) {
    classification = Classification.NEEDS_REVIEW; // z값이 커도 "이상 징후"로만 표시(§5.6/§7 교훈5)
    explanation =
      `차이 ${diff}%p, z≈${Number.isFinite(z) ? round(z, 2) : "∞"} (표본오차 감안해도 매우 큰 차이). ` +
      `서로 다른 시점·조사방식일 수 있으므로 오류로 단정하지 않고 "외부 조사와 큰 차이"로 분류. ` +
      `조사일자·조사기관·조사방법·표본수·질문문구·가중방식을 추가 확인 필요.`;
  } else if (z >= zThresholdReview) {
    classification = Classification.NEEDS_REVIEW;
    explanation = `차이 ${diff}%p, z≈${round(z, 2)} (표본오차를 감안해도 통계적으로 유의한 차이). 추가 확인 필요.`;
  } else {
    classification = Classification.NORMAL;
    explanation = `차이 ${diff}%p, z≈${round(z, 2)}는 두 조사의 표본오차 범위 내에서 설명 가능.`;
  }

  return makeFinding({
    rule_id: "RULE-011",
    observed: p1,
    expected: p2,
    difference: diff,
    unit: "%p",
    classification,
    impact: Impact.INFO,
    requires_manual_review: classification !== Classification.NORMAL,
    explanation,
    evidence: { z: Number.isFinite(z) ? round(z, 3) : null, n1, n2, designEffect },
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// RULE-014: 전체·권역(소그룹)별 가중평균 역산 검증 (README §6.3, §9.4 교훈)
// ---------------------------------------------------------------------------
// 소그룹별 가중 사례수(n)와 응답비율(p, %)이 각각 반올림되어 표시된 상태에서,
// "전체 표시값"이 소그룹 가중평균과 반올림 범위 내에서 양립 가능한지를 검사한다.
//
// 주의: n과 p 양쪽 모두 반올림된 값이라 구간×구간 연산은 폭이 넓어질 수밖에 없다.
// 이 때문에 구간을 벗어나도 "오류 확인"으로 단정하지 않고 항상 "추가 확인 필요"로만
// 분류한다 — README §6.3 개발 원칙("표시된 정수 비율로 계산한 가중평균과 전체
// 표시값이 다르다는 이유만으로 오류라고 단정하면 안 된다")을 그대로 반영.
//
// subgroups: [{ id, label, n, p }]  (n=가중 사례수 표시값, p=응답비율 표시값 %)
export function checkWeightedAverageReconciliation(
  subgroups,
  overallDisplayed,
  meta = {},
  { decimalsN = 0, decimalsP = 0 } = {}
) {
  let numLo = 0;
  let numHi = 0;
  let denLo = 0;
  let denHi = 0;
  for (const g of subgroups) {
    const nR = roundingRange(g.n, decimalsN);
    const pR = roundingRange(g.p, decimalsP);
    numLo += nR.lo * pR.lo;
    numHi += nR.hi * pR.hi;
    denLo += nR.lo;
    denHi += nR.hi;
  }
  const estLo = denHi > 0 ? numLo / denHi : 0;
  const estHi = denLo > 0 ? numHi / denLo : Infinity;
  const overallR = roundingRange(overallDisplayed, decimalsP);
  const overlap = intervalsOverlap(overallR.lo, overallR.hi, estLo, estHi);
  const overlapLo = Math.max(overallR.lo, estLo);
  const overlapHi = Math.min(overallR.hi, estHi);
  const overlapWidth = overlap ? overlapHi - overlapLo : 0;
  const totalWidth = estHi - estLo;
  const tight = overlap && totalWidth > EPS ? overlapWidth / totalWidth < 0.3 : false;

  const classification = overlap ? Classification.NORMAL : Classification.NEEDS_REVIEW;
  let explanation;
  if (!overlap) {
    explanation =
      `소그룹별 가중평균 역산 결과 가능구간 [${round(estLo, 2)}, ${round(estHi, 2)})이 ` +
      `전체 표시값 ${overallDisplayed}%(허용구간 [${round(overallR.lo, 2)}, ${round(overallR.hi, 2)}))과 ` +
      `겹치지 않음. 다만 n과 비율 모두 반올림된 값이므로 이 자체로 오류를 단정하지 않고 ` +
      `반올림 전 원자료 확인이 필요함.`;
  } else if (tight) {
    explanation =
      `전체 표시값 ${overallDisplayed}%는 소그룹 가중평균 가능구간 [${round(estLo, 2)}, ${round(estHi, 2)})과 ` +
      `겹치나 경계값에 가까움(반올림 전 수치가 구간 끝 쪽일 때만 양립). 확인 권고.`;
  } else {
    explanation =
      `전체 표시값 ${overallDisplayed}%는 소그룹별 가중평균 역산 결과(가능구간 [${round(estLo, 2)}, ${round(estHi, 2)}))와 ` +
      `양립 가능.`;
  }

  return makeFinding({
    rule_id: "RULE-014",
    observed: overallDisplayed,
    expected: round((estLo + estHi) / 2, 2),
    difference: round(overallDisplayed - (estLo + estHi) / 2, 2),
    unit: "%p",
    classification,
    impact: Impact.VALUE,
    requires_manual_review: classification !== Classification.NORMAL || tight,
    explanation,
    evidence: {
      estimate_range: [round(estLo, 3), round(estHi, 3)],
      subgroups: subgroups.map((g) => ({ id: g.id, n: g.n, p: g.p })),
    },
    ...meta,
  });
}

// ---------------------------------------------------------------------------
// 표(table) 단위 일괄 검증
// ---------------------------------------------------------------------------
// table 스키마는 docs/SCHEMA.md 참고. 핵심 필드:
//   columns: [{id,label,role:'item'|'subtotal', components?:[id,...]}]
//   decimals: 0 | 1
//   rows: [{id,label,n_completed?,n_weighted?,values:{colId:number}}]
export function runTableRules(table, options = {}) {
  const findings = [];
  const meta0 = {
    survey_id: table.survey_id ?? null,
    source_file: table.source_file ?? null,
    pdf_page: table.pdf_page ?? null,
    printed_page: table.printed_page ?? null,
    table_number: table.table_number ?? null,
    table_title: table.table_title ?? null,
  };

  const itemCols = (table.columns || []).filter((c) => c.role !== "subtotal");
  const subtotalCols = (table.columns || []).filter((c) => c.role === "subtotal");
  const decimals = table.decimals ?? 1;

  for (const row of table.rows || []) {
    const rowMeta = { ...meta0, row: row.label ?? row.id };

    // RULE-003: 행별 백분율 합계
    if (row.values) {
      const items = itemCols
        .filter((c) => row.values[c.id] !== undefined && row.values[c.id] !== null)
        .map((c) => ({ id: c.id, label: c.label, value: row.values[c.id] }));
      if (items.length > 0) {
        findings.push(checkRowSum100(items, decimals, { ...rowMeta, column: "전체 응답항목" }));
      }

      // RULE-004: 소계 검산
      for (const sub of subtotalCols) {
        if (row.values[sub.id] === undefined || row.values[sub.id] === null) continue;
        const comps = (sub.components || [])
          .filter((cid) => row.values[cid] !== undefined && row.values[cid] !== null)
          .map((cid) => {
            const col = itemCols.find((c) => c.id === cid) || { id: cid };
            return { id: cid, label: col.label, value: row.values[cid] };
          });
        if (comps.length > 0) {
          findings.push(checkSubtotal({ id: sub.id, value: row.values[sub.id] }, comps, decimals, rowMeta));
        }
      }
    }

    // RULE-009: 소표본 경고
    if (row.n_completed !== undefined && row.n_completed !== null) {
      findings.push(
        checkSmallSample(
          { id: row.id, label: row.label, value: row.n_completed },
          { ...rowMeta, column: "조사완료 사례수" },
          { threshold: options.smallSampleThreshold ?? 30 }
        )
      );
    }

    // RULE-010: 가중치 집중도
    if (row.n_completed && row.n_weighted !== undefined && row.n_weighted !== null) {
      findings.push(
        checkWeightConcentration(
          { id: row.id, label: row.label, value: row.n_completed },
          { id: row.id, label: row.label, value: row.n_weighted },
          { ...rowMeta, column: "가중 적용 사례수" },
          {
            warnRatioHigh: options.weightRatioHigh ?? 2.0,
            warnRatioLow: options.weightRatioLow ?? 0.5,
            declaredWeightRange: row.declared_weight_range ?? table.declared_weight_range ?? null,
          }
        )
      );
    }
  }

  // RULE-001 / RULE-002: 교차분석 집단별 사례수 합계(= 전체)
  if (table.group_total) {
    const parts = (table.rows || [])
      .filter((r) => r.n_completed !== undefined && r.n_completed !== null)
      .map((r) => ({ id: r.id, label: r.label, value: r.n_completed }));
    if (parts.length > 0 && table.group_total.n_completed !== undefined) {
      findings.push(
        checkExactSum(parts, { value: table.group_total.n_completed }, {
          ...meta0,
          column: table.group_label ?? "교차분석 집단",
          row: "조사완료 사례수 합계",
        })
      );
    }

    const wparts = (table.rows || [])
      .filter((r) => r.n_weighted !== undefined && r.n_weighted !== null)
      .map((r) => ({ id: r.id, label: r.label, value: r.n_weighted }));
    if (wparts.length > 0 && table.group_total.n_weighted !== undefined) {
      findings.push(
        checkWeightedSum(wparts, { value: table.group_total.n_weighted }, {
          ...meta0,
          column: table.group_label ?? "교차분석 집단",
          row: "가중 적용 사례수 합계",
        })
      );
    }
  }

  return findings;
}

// ---------------------------------------------------------------------------
// 입력 묶음(bundle) 전체 검증: 여러 표 + 분기 + 외부비교
// ---------------------------------------------------------------------------
// bundle: { tables: [...], branches: [...], external_comparisons: [...] }
export function review(bundle, options = {}) {
  const findings = [];

  for (const table of bundle.tables || []) {
    findings.push(...runTableRules(table, options));
  }

  for (const b of bundle.branches || []) {
    findings.push(
      checkBranchN(
        { id: b.parent_id, label: b.parent_label, value: b.parent_n },
        { id: b.child_id, label: b.child_label, value: b.child_n },
        {
          survey_id: b.survey_id,
          source_file: b.source_file,
          pdf_page: b.pdf_page,
          printed_page: b.printed_page,
          table_title: b.table_title,
          row: b.child_label ?? b.child_id,
          column: "분기 사례수",
        },
        { weighted: !!b.weighted }
      )
    );
  }

  for (const ext of bundle.external_comparisons || []) {
    findings.push(
      checkExternalComparison(
        ext.p1,
        ext.n1,
        ext.p2,
        ext.n2,
        {
          survey_id: ext.survey_id,
          source_file: ext.source_file,
          table_title: ext.label ?? "외부 조사 비교",
          row: ext.region ?? null,
          column: ext.item ?? null,
        },
        {
          zThresholdReview: options.zThresholdReview ?? 1.96,
          zThresholdConfirmed: options.zThresholdConfirmed ?? 3.29,
          designEffect: ext.designEffect ?? options.designEffect ?? 1,
        }
      )
    );
  }

  for (const w of bundle.weighted_average_checks || []) {
    findings.push(
      checkWeightedAverageReconciliation(
        w.subgroups,
        w.overall,
        {
          survey_id: w.survey_id,
          source_file: w.source_file,
          pdf_page: w.pdf_page,
          printed_page: w.printed_page,
          table_number: w.table_number,
          table_title: w.table_title,
          row: w.item ?? null,
          column: "전체·권역 가중평균 역산",
        },
        { decimalsN: w.decimalsN ?? 0, decimalsP: w.decimalsP ?? 0 }
      )
    );
  }

  const summary = {
    total: findings.length,
    by_classification: countBy(findings, (f) => f.classification),
    by_rule: countBy(findings, (f) => f.rule_id),
    needs_manual_review: findings.filter((f) => f.requires_manual_review).length,
  };

  return { findings, summary };
}

function countBy(arr, keyFn) {
  const out = {};
  for (const item of arr) {
    const k = keyFn(item);
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

// ===========================================================================
// 보도기사 검토: 법정 기재사항 점검 + 기사 수치 교차검증 (RULE-101, RULE-102)
// ===========================================================================
//
// 법적 근거: 선거여론조사기준(중앙선거여론조사심의위원회 규칙) 제18조 제1항(최초
// 공표·보도, 12개 항목) · 제3항(인용 공표·보도, 5개 항목) — 2026-11-19 사용자(여심위
// 실무자)가 조문 그대로 확인해줌. 번호·항목명은 조문과 동일하게 유지하고, keywords만
// "이 키워드가 실제 기사 문장에 보통 어떻게 나타나는지"를 보고 보강한 것이다.
//
// 12번(권고 무선 응답비율)은 조건부 항목이다 — 전화조사이면서 무선 응답비율이 70%
// 미만인 경우에만 기재 의무가 있다. 무선 100%(또는 70% 이상)인 조사에서는 누락이어도
// 정상이므로, checkChecklistItem에 조사의 무선 응답비율(context.wirelessPercentage)을
// 넘겨주면 자동으로 "해당 없음"으로 처리한다. 모르면(값을 안 넘기면) 평소처럼 키워드
// 존재 여부만 확인한다(모른다고 건너뛰면 진짜 누락을 놓칠 수 있어서).
//
// 이 점검 방식 자체의 한계도 분명히 알아야 한다: 키워드가 "본문에 있는지
// 없는지"만 보는 단순 대조이므로, 다른 표현을 썼거나 다른 기사에 링크로
// 안내한 경우까지는 판단하지 못한다. 그래서 이 모듈의 판정은 ERROR_CONFIRMED를
// 절대 쓰지 않는다 — 키워드가 없다고 해서 법정 기재사항을 실제로 빠뜨렸다고
// 단정할 수 없기 때문이다(README §15의 "의심 사항을 법령 위반으로 단정 금지"
// 원칙을 그대로 적용).
export const DEFAULT_CHECKLISTS = {
  initial: {
    label: "최초 공표·보도 (선거여론조사기준 제18조 제1항)",
    items: [
      { id: "requester", label: "① 조사의뢰자", keywords: ["의뢰"] },
      { id: "agency", label: "② 선거여론조사기관", keywords: ["여론조사기관", "여론조사전문기관", "조사기관"] },
      { id: "region", label: "③ 조사지역", keywords: ["조사지역", "전국", "지역"] },
      { id: "date", label: "④ 조사일자", keywords: ["조사일", "조사기간", "조사 기간", "양일간"] },
      { id: "target", label: "⑤ 조사대상", keywords: ["조사대상", "대상으로", "세 이상"] },
      { id: "method", label: "⑥ 조사방법", keywords: ["조사방법", "전화면접", "ARS", "면접조사", "웹조사", "모바일조사"] },
      { id: "sample_size", label: "⑦ 표본의 크기", keywords: ["명을 대상", "응답자 수", "표본수", "표본 수", "표본"] },
      { id: "sampling_method", label: "⑧ 피조사자 선정방법", keywords: ["피조사자 선정", "RDD", "표본추출", "가상번호", "유·무선", "유무선"] },
      { id: "response_rate", label: "⑨ 응답률", keywords: ["응답률"] },
      { id: "margin_of_error", label: "⑩ 표본오차", keywords: ["표본오차", "신뢰수준"] },
      {
        id: "questions",
        label: "⑪ 질문내용(공표한 결과에 해당하는 질문)",
        keywords: ["질문내용", "질문은", "문항"],
        alwaysManual: true, // 기사는 설문지 문항을 원문 그대로 인용하지 않는 게 보통이라 키워드 대조로 판단 불가(아래 참고)
      },
      {
        id: "wireless_rate",
        label: "⑫ 권고 무선 응답비율 (전화조사·무선 응답비율 70% 미만일 때만 적용)",
        keywords: ["무선 응답", "무선 비율", "무선 100%", "유선"],
        conditional: true,
      },
    ],
  },
  citation: {
    label: "인용 공표·보도 (선거여론조사기준 제18조 제3항)",
    items: [
      { id: "requester", label: "① 조사의뢰자", keywords: ["의뢰"] },
      { id: "agency", label: "② 선거여론조사기관", keywords: ["여론조사기관", "여론조사전문기관", "조사기관"] },
      { id: "date", label: "③ 조사일자", keywords: ["조사일", "조사기간", "조사 기간", "양일간"] },
      { id: "method", label: "④ 조사방법", keywords: ["조사방법", "전화면접", "ARS", "면접조사", "웹조사", "모바일조사"] },
      { id: "nesdc_reference", label: "⑤ 그 밖의 사항은 중앙선거여론조사심의위원회 홈페이지 참조 안내", keywords: ["선거여론조사심의위원회", "여심위", "참조"] },
    ],
  },
};

// 본문(text)에서 item.keywords 중 하나라도 찾으면 "발견", 없으면 "확인 필요"로
// 분류한다. 찾은 경우 어떤 키워드로, 어느 위치에서 찾았는지 근거로 남긴다.
// context.wirelessPercentage: 해당 조사의 전화조사 무선 응답비율(%, _1.pdf에서 확인).
// 12번(권고 무선 응답비율) 항목에만 쓰인다 — 70 이상이면 기재 의무가 없어 자동으로
// "해당 없음(정상)"으로 처리한다.
export function checkChecklistItem(articleText, item, meta = {}, context = {}) {
  if (item.conditional && item.id === "wireless_rate" && typeof context.wirelessPercentage === "number") {
    if (context.wirelessPercentage >= 70) {
      return makeFinding({
        rule_id: "RULE-101",
        column: item.label,
        classification: Classification.NORMAL,
        impact: Impact.DOCUMENT,
        observed: "해당 없음",
        expected: "-",
        requires_manual_review: false,
        explanation: `이 조사의 무선 응답비율이 ${context.wirelessPercentage}%(70% 이상)라서 이 항목은 기재 의무가 없음 — 본문에 없어도 정상(누락 아님).`,
        evidence: { wirelessPercentage: context.wirelessPercentage },
        ...meta,
      });
    }
  }

  const text = String(articleText || "");
  let matched = null;
  let index = -1;
  for (const kw of item.keywords || []) {
    const idx = text.indexOf(kw);
    if (idx !== -1) {
      matched = kw;
      index = idx;
      break;
    }
  }
  const found = matched !== null;
  const snippet = found ? text.slice(Math.max(0, index - 15), index + matched.length + 15) : null;

  // ⑪ 질문내용처럼, 기사가 설문지 문항을 원문 그대로 인용하지 않고 취지만 전달하는 게
  // 보통인 항목은 "키워드가 없다" ≠ "누락됐다"라서 found/not-found 이분법 자체가 부적절하다
  // (실무자 확인, 2026-11-19: "질문은 정확하게 설문지처럼 나오진 않아... 어느정도 비슷하게
  // 나올 거야"). 이런 항목은 키워드 매칭 결과와 무관하게 항상 "검사 불가"로 분류하고,
  // 사람이 설문지(_2.pdf) 원문과 기사 내용을 직접 비교해 취지가 전달됐는지 판단하게 한다.
  if (item.alwaysManual) {
    return makeFinding({
      rule_id: "RULE-101",
      column: item.label,
      classification: Classification.NOT_CHECKABLE,
      impact: Impact.DOCUMENT,
      observed: found ? `참고: "${matched}" 발견` : "참고: 키워드 없음",
      expected: "설문지(_2.pdf)의 해당 문항 원문과 직접 비교 필요",
      requires_manual_review: true,
      explanation:
        `이 항목은 기사가 설문지 문항을 원문 그대로 인용하지 않고 취지만 전달하는 경우가 ` +
        `일반적이라 키워드 대조로 판단할 수 없음. 설문지(_2.pdf)에서 이 결과에 해당하는 질문의 ` +
        `실제 문항을 찾아, 기사 내용이 그 취지를 전달하는지 사람이 직접 비교해야 함.` +
        (found ? ` (참고로 "${matched}" 키워드는 본문에 있었음: "...${snippet}...")` : ""),
      evidence: { matched_keyword: matched, snippet },
      ...meta,
    });
  }

  return makeFinding({
    rule_id: "RULE-101",
    column: item.label,
    classification: found ? Classification.NORMAL : Classification.NEEDS_REVIEW,
    impact: Impact.DOCUMENT,
    observed: found ? `"${matched}" 발견` : "키워드 없음",
    expected: (item.keywords || []).join(" / "),
    requires_manual_review: true, // 키워드 매칭일 뿐이므로 항상 사람 확인 권고
    explanation: found
      ? `본문에서 "${item.label}"와 관련된 키워드("${matched}")를 찾음: "...${snippet}...". ` +
        `실제로 내용이 올바르고 충분한지는 사람이 확인해야 함(키워드 매칭일 뿐 의미 검증 아님).`
      : `본문에서 "${item.label}"와 관련된 키워드(${(item.keywords || []).join(", ")})를 찾지 못함. ` +
        `누락됐거나 다른 표현을 썼을 수 있음 — 반드시 사람이 원문을 직접 확인할 것. 이 결과만으로 법정 기재사항 누락을 단정하지 않음.`,
    evidence: { matched_keyword: matched, snippet },
    ...meta,
  });
}

// 기사 하나에 체크리스트 전체를 적용
export function checkArticleChecklist(articleText, checklistItems, meta = {}, context = {}) {
  return checklistItems.map((item) => checkChecklistItem(articleText, item, meta, context));
}

// ---------------------------------------------------------------------------
// 기사 본문의 수치(% , 명)를 추출해 결과표 값과 대조
// ---------------------------------------------------------------------------
// "45.8%", "45.8 %", "501명", "2,003명", "3.8%p" 형태를 인식한다. 날짜·페이지 번호 등
// 무관한 숫자도 섞여 나올 수 있으므로, 추출 자체는 참고용이고 최종 판단은 사람이 한다.
//
// "%p"(퍼센트포인트 — 증감폭·격차를 나타내는 단위, 예: "3.8%p 하락", "격차는 14.3%p")는
// 단위가 "%"와 다르게 별도로 인식한다. 이건 결과표의 단일 시점 값과 절대 비교할 수 없는
// "차이값"이기 때문이다(실제 17358 사례에서 "6.9%p 상승"이 우연히 표의 다른 셀과 비슷해
// 엉뚱하게 "일치"로 오판정된 적이 있음 — 교차검증 대상에서 반드시 제외해야 함).
//
// "%대"(예: "20%대로 하락" = "20%대 어딘가로") 도 마찬가지로 별도 단위("%대")로 뺀다.
// 이건 정확한 수치가 아니라 "그 구간 어딘가"라는 뭉뚱그린 표현이라, 특정 셀과 정확히
// 비교하면 안 된다(17358 사례: "40대와 50대 지지율이 20%대로"의 "20%"가 "50대" 행과
// 우연히 문맥이 맞아떨어져 엉뚱하게 ±4 이상 "오류 확인"으로 잘못 뜬 적이 있음).
export function extractNumbersFromText(text) {
  const t = String(text || "");
  const out = [];
  // 참고: "대"는 한글이라 정규식 \b(단어 경계)가 뒤에 바로 붙는 다른 한글 앞에서는
  // 작동하지 않는다(\b는 기본적으로 ASCII 단어문자 기준이라, 한글-한글 사이는 "경계"로
  // 안 침). 그래서 "p"는 \b로, "대"는 \b 없이 그냥 바로 뒤에 오는지만 본다.
  const pctRe = /(\d+(?:\.\d+)?)\s*%(p\b)?(대)?/g;
  let m;
  while ((m = pctRe.exec(t)) !== null) {
    const unit = m[2] ? "%p" : m[3] ? "%대" : "%";
    out.push({ raw: m[0], value: Number(m[1]), unit, index: m.index });
  }
  // 앞에 숫자가 더 붙은 경우("1002명"의 "002명")를 잘못 잘라 읽지 않도록 숫자 경계를 확인한다.
  const nRe = /(?<![\d,.])(\d{1,3}(?:,\d{3})+|\d+)\s*명/g;
  while ((m = nRe.exec(t)) !== null) {
    out.push({ raw: m[0], value: Number(m[1].replace(/,/g, "")), unit: "명", index: m.index });
  }
  return out.sort((a, b) => a.index - b.index);
}

// context 문자열("표 제목 / 행 라벨 / 열 라벨")에서 식별에 쓸 토큰(행·열 라벨)만 뽑는다.
// 표 제목은 같은 표의 모든 셀에 공통이라 식별력이 없어 제외한다.
function contextLabelTokens(context) {
  return String(context || "")
    .split(" / ")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(1);
}

// label을 공백 기준으로 단어로 나눈 뒤, 각 단어의 "끝부분(suffix)"이 text에 있으면 true.
// 꼬리만 보는 이유: "더불어민주당"(표의 열 라벨)을 기사는 "민주당"(뒤쪽만 남긴 줄임말)
// 으로 쓰는 경우가 많기 때문. 단어 전체가 아니라 아무 위치의 부분 문자열까지 허용하면
// "70세 이상"과 "18세 이상"처럼 서로 무관한 라벨이 공통 단어("이상") 하나 때문에
// 엉뚱하게 "같은 항목"으로 잘못 묶이는 사례가 실제로 나왔다 — 그래서 단어의 뒤쪽만,
// 그것도 공백으로 나눈 한 단어 안에서만 본다(여러 단어에 걸친 부분 문자열은 안 봄).
// (지역 별칭처럼 아예 다른 단어를 쓰는 경우—"호남" vs "전남광주/전북"—는 여전히 못
// 잡는다. 알려진 한계로 남겨둔다.)
function sharesSubstring(label, text, minLen = 3) {
  if (!label || !text) return false;
  const words = String(label).split(/\s+/).filter((w) => w.length >= minLen);
  return words.some((w) => {
    for (let len = w.length; len >= minLen; len--) {
      if (text.includes(w.slice(w.length - len))) return true;
    }
    return false;
  });
}

const NORMAL_TOLERANCE = { "%": 0.05, "명": 0 }; // 이 이내 차이는 반올림으로 보고 무시

// allValues: 케이스의 모든 표에서 모은 {value, unit, context} 목록
// (뷰어 쪽에서 table.rows[].values / n_completed / n_weighted를 모아 전달)
//
// 판정은 3단계다(실무자 요청, 2026-11-19: "0.01 같은 라운딩 에러는 무시하고, ±4 이상이면
// 빨간색으로"):
//   1) 본문에서 수치 주변 문맥(앞뒤 글자)에 표의 행/열 라벨(정당명·지역명 등)이 있으면
//      "같은 항목을 가리킨다"고 보고(문맥 매칭), 그 항목 값과 직접 비교한다.
//      - 차이가 반올림 수준(NORMAL_TOLERANCE) 이내 → 정상
//      - 차이가 errorThreshold(기본 ±4) 이상 → **오류 확인**(반올림으로 설명 안 되는 큰 차이)
//      - 그 사이 → 추가 확인 필요(오류로 단정하기엔 애매함)
//   2) 문맥 매칭이 안 되면(표에 수십 개 셀이 있어 아무 셀과 우연히 가까울 위험이 있으므로)
//      반올림 수준 오차 안에서만 "정상"으로 인정하고, 그렇지 않으면 "추가 확인 필요"로만
//      분류한다(오류 확인은 절대 안 씀 — 어느 항목을 가리키는지도 모르는데 틀렸다고 할 수
//      없기 때문). 17358 사례에서 허용오차를 느슨하게 뒀다가 전혀 무관한 셀과 우연히
//      가까워서 "일치"로 잘못 판정된 적이 있어, 이 구분을 꼭 지킨다.
export function crossVerifyArticleNumbers(
  articleText,
  allValues,
  meta = {},
  { pctTolerance, errorThreshold = 4 } = {}
) {
  const text = String(articleText || "");
  const extracted = extractNumbersFromText(text);
  return extracted.map((n) => {
    const snippet = text.slice(Math.max(0, n.index - 20), n.index + n.raw.length + 20);

    if (n.unit === "%p" || n.unit === "%대") {
      const reason =
        n.unit === "%p"
          ? "증감폭·격차(퍼센트포인트) 값으로 보여 결과표의 단일 시점 값과 직접 비교하지 않음(계산 과정을 사람이 별도로 확인해야 함)"
          : `"그 구간 어딘가"라는 뭉뚱그린 표현("${n.value}%대")이라 특정 셀의 정확한 값과 직접 비교하지 않음`;
      return makeFinding({
        rule_id: "RULE-102",
        column: n.unit === "%p" ? "기사 수치(증감·격차)" : "기사 수치(범위 표현)",
        observed: n.raw,
        expected: "-",
        unit: n.unit,
        classification: Classification.NOT_CHECKABLE,
        impact: Impact.INFO,
        requires_manual_review: false,
        explanation: `기사의 "${n.raw}"(본문: "...${snippet}...")는 ${reason}.`,
        evidence: { extracted: n, snippet },
        ...meta,
      });
    }

    const tol = pctTolerance !== undefined && n.unit === "%" ? pctTolerance : NORMAL_TOLERANCE[n.unit] ?? 0;
    const window = text.slice(Math.max(0, n.index - 50), n.index + n.raw.length + 30);
    const candidates = allValues.filter((v) => v.unit === n.unit);

    // 행 라벨(지역·연령 등)과 열 라벨(정당명 등)을 "둘 다" 본문 근처에서 찾은 후보를
    // 더 쳐준다 — 단서 하나만 맞는 것(예: "민주당"은 모든 지역 행에 공통이라 흔함)보다
    // 둘 다 맞는 것(예: "전남광주/전북"도 같이 언급됨)이 훨씬 신뢰할 만한 매칭이다.
    // (17358 사례: "전남광주/전북 지역에서 민주당 36.9%"에서 "민주당"만 보면 16개 지역의
    // 더불어민주당 열이 전부 후보가 돼버려서, 지역명까지 맞춰야 정확한 행을 고를 수 있다.)
    const scored = candidates
      .map((v) => ({ v, score: contextLabelTokens(v.context).filter((tok) => sharesSubstring(tok, window)).length }))
      .filter((x) => x.score > 0);
    const maxScore = scored.reduce((m, x) => Math.max(m, x.score), 0);
    const contextCandidates = scored.filter((x) => x.score === maxScore).map((x) => x.v);

    let match = null;
    let bestDiff = Infinity;
    let contextMatched = false;

    // 우선순위: ① 문맥 후보 중 반올림 범위 안(거의 정확히 일치) → ② 문맥과 무관하게
    // 전체 후보 중 반올림 범위 안(거의 정확히 일치) → ③ 문맥 후보 중 가장 가까운 값
    // (오류 확인/추가 확인 필요 판정용) → ④ 없음.
    // ②를 ③보다 먼저 보는 이유: 소계처럼 라벨이 짧은 열(예: "기타 정당", "지지 정당
    // 없음")은 단어가 다 2글자 이하라 문맥 매칭에 걸리지 않는데, 쉼표로 나열된 문장에서는
    // 그 옆에 있던 다른 정당 이름이 창(window)에 끼어들어 엉뚱한 문맥 후보가 잡히기
    // 쉽다. 그런 상황에서 "정확히 일치하는 값이 어딘가에 있다"는 사실이 "문맥상
    // 가까워 보이지만 부정확한 값"보다 더 믿을 만한 증거다.
    const exactInContext = contextCandidates.find((v) => Math.abs(v.value - n.value) <= tol);
    const exactAnywhere = candidates.find((v) => Math.abs(v.value - n.value) <= tol);

    if (exactInContext) {
      match = exactInContext;
      bestDiff = Math.abs(exactInContext.value - n.value);
      contextMatched = true;
    } else if (exactAnywhere) {
      match = exactAnywhere;
      bestDiff = Math.abs(exactAnywhere.value - n.value);
      contextMatched = false; // 문맥으로 확정한 게 아니므로 오류 확인 판정에는 못 씀
    } else if (contextCandidates.length > 0) {
      for (const v of contextCandidates) {
        const diff = Math.abs(v.value - n.value);
        if (diff < bestDiff) {
          match = v;
          bestDiff = diff;
        }
      }
      contextMatched = true;
    }

    let classification;
    let explanation;
    if (!match) {
      classification = Classification.NEEDS_REVIEW;
      explanation =
        `기사의 "${n.raw}"(본문: "...${snippet}...")와 일치하는 값을 현재 입력된 결과표에서 찾지 못함. ` +
        `기사가 결과표에 없는 다른 수치(표본오차, 응답률, 과거 조사 등)를 인용했거나, 오기재일 수 있음 — 원문 대조 필요.`;
    } else if (!contextMatched) {
      // 문맥 매칭 없이 반올림 범위 안에서만 우연히 맞은 경우 — 조심스럽게 정상으로만 처리
      classification = Classification.NORMAL;
      explanation =
        `기사의 "${n.raw}"(본문: "...${snippet}...")는 결과표의 ${match.context} 값(${match.value}${n.unit})과 ` +
        `반올림 범위 이내로 일치(어느 항목을 가리키는지 본문 문맥만으로는 특정하지 못해 참고용).`;
    } else if (bestDiff <= tol) {
      classification = Classification.NORMAL;
      explanation =
        `기사의 "${n.raw}"(본문: "...${snippet}...")는 같은 항목으로 보이는 결과표의 ${match.context} 값` +
        `(${match.value}${n.unit})과 반올림 범위 이내로 일치.`;
    } else if (bestDiff >= errorThreshold) {
      classification = Classification.ERROR_CONFIRMED;
      explanation =
        `기사의 "${n.raw}"(본문: "...${snippet}...")가 같은 항목(${match.context})의 결과표 값(${match.value}${n.unit})과 ` +
        `${round(bestDiff, 2)}${n.unit} 차이남 — 반올림(허용 ±${tol}${n.unit})으로 설명되지 않는 큰 차이. ` +
        `기사 오기재이거나 결과표 쪽 입력 오류일 수 있음 — 원문 재확인 필요(이유까지 단정하지 않음).`;
    } else {
      classification = Classification.NEEDS_REVIEW;
      explanation =
        `기사의 "${n.raw}"(본문: "...${snippet}...")가 같은 항목(${match.context})의 결과표 값(${match.value}${n.unit})과 ` +
        `${round(bestDiff, 2)}${n.unit} 차이남 — 반올림 범위(±${tol})는 넘지만 오류 확정 기준(±${errorThreshold}) 미만이라 확인만 필요.`;
    }

    return makeFinding({
      rule_id: "RULE-102",
      column: "기사 수치",
      observed: n.raw,
      expected: match ? `${match.value}${n.unit} (${match.context})` : "결과표에서 일치값 없음",
      difference: match ? round(n.value - match.value, 2) : null,
      unit: n.unit,
      classification,
      impact: Impact.VALUE,
      requires_manual_review: classification !== Classification.NORMAL,
      explanation,
      evidence: { extracted: n, snippet, contextMatched },
      ...meta,
    });
  });
}
