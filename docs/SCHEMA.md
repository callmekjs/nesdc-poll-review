# 입력 데이터 스키마 (0단계)

이 문서는 규칙 엔진(`engine/rules.mjs`)에 넣는 "구조화된 표 데이터" JSON의 형식을 정의한다.
PDF에서 이 JSON을 만들어내는 작업(추출)은 **1단계**이며, 지금은 사람이 직접 입력하거나
스프레드시트에서 변환해 사용한다.

## 최상위 구조 (bundle)

```jsonc
{
  "tables": [ /* Table[] — 교차표/빈도표 단위 */ ],
  "branches": [ /* Branch[] — 조건부 문항(분기) 사례수 검증 */ ],
  "external_comparisons": [ /* ExternalComparison[] — 외부 조사와 비교 */ ],
  "weighted_average_checks": [ /* WeightedAverageCheck[] — 전체·권역 가중평균 역산 검증 */ ]
}
```

`cli.mjs`에 이 형태의 JSON 파일 경로를 넘기면 해당하는 모든 규칙을 한 번에 실행한다.

## Table

```jsonc
{
  "survey_id": "17324",
  "source_file": "17324_3.pdf",
  "pdf_page": 24,            // PDF 실제 페이지(1부터)
  "printed_page": 22,        // 보고서에 인쇄된 페이지 번호(다를 수 있음)
  "table_number": "표 24",
  "table_title": "정당 지지도",
  "decimals": 1,              // 응답비율 표시 소수 자릿수 (0=정수, 1=소수1자리)
  "declared_weight_range": { "min": 0.3, "max": 3.0 }, // _1.pdf에 기재된 가중값 허용범위(선택)
  "group_label": "시·군별",   // group_total 검증 시 표시용 라벨(선택)
  "group_total": {            // RULE-001/002: rows의 n_completed/n_weighted 합이 이 값과 같아야 함
    "n_completed": 2003,
    "n_weighted": 2003
  },
  "columns": [
    { "id": "dpk", "label": "더불어민주당" },
    { "id": "ppp", "label": "국민의힘" },
    { "id": "etc", "label": "기타" },
    { "id": "none", "label": "없음" },
    { "id": "dk", "label": "모름/무응답" },
    {
      "id": "none_dk",
      "label": "없다/모름/무응답",
      "role": "subtotal",       // "item"(기본, 생략 가능) | "subtotal"
      "components": ["none", "dk"]
    }
  ],
  "rows": [
    {
      "id": "goseong",
      "label": "고성군",
      "n_completed": 42,         // RULE-009(소표본), RULE-001 group_total 집계에 사용
      "n_weighted": 42,          // RULE-010(가중치 집중도), RULE-002 group_total 집계에 사용
      "declared_weight_range": { "min": 0.3, "max": 3.0 }, // 행 단위로 다르면 여기 지정(선택, table 값 덮어씀)
      "values": { "dpk": 11.5, "ppp": 43.4, "etc": 2.4, "none": 1.2, "dk": 41.5 }
    }
  ]
}
```

- `role: "subtotal"` 열은 RULE-003(행 합계 100%) 검사에서 자동으로 제외되고, 대신
  RULE-004(소계 검산)로 `components`에 적힌 열들의 합과 비교된다.
- `n_completed`/`n_weighted`가 있는 행이 쌓이면 `group_total`과 비교해
  RULE-001(원사례수 합계)·RULE-002(가중 사례수 합계)를 자동 실행한다.

## Branch (RULE-005, 조건부 문항)

```jsonc
{
  "survey_id": "17324",
  "source_file": "17324_3.pdf",
  "table_title": "Q2-1 도정 긍정평가 이유",
  "parent_id": "q1_positive",
  "parent_label": "Q1 긍정평가",
  "parent_n": 755,
  "child_id": "q2_1_total",
  "child_label": "Q2-1 전체",
  "child_n": 755,
  "weighted": false   // true면 가중 사례수 기준 반올림 허용(기본 false=정확히 일치해야 함)
}
```

## ExternalComparison (RULE-011)

```jsonc
{
  "survey_id": "17324",
  "label": "고성군 더불어민주당 지지도 비교 (10월 vs 5월)",
  "region": "고성군",
  "item": "더불어민주당 지지도",
  "p1": 11.5, "n1": 42,   // 이번 조사
  "p2": 45.8, "n2": 501,  // 외부/과거 조사
  "designEffect": 1        // 가중에 따른 유효표본 감소를 보수적으로 반영(선택, 기본 1)
}
```

## WeightedAverageCheck (RULE-014)

```jsonc
{
  "survey_id": "imsil",
  "table_title": "표 6 더불어민주당 후보 선호도",
  "item": "김진명",
  "subgroups": [
    { "id": "region1", "n": 308, "p": 36 },
    { "id": "region2", "n": 197, "p": 41 }
  ],
  "overall": 37,
  "decimalsN": 0,
  "decimalsP": 0
}
```

## 아직 구현하지 않은 규칙 (1단계 예정)

문구/구조 비교가 필요한 RULE-006(문항 일치), RULE-007(누락 문항 탐지),
RULE-012(지역 코드 검증), RULE-013(외부 결과 교차검증 중 선거결과 비교)는
PDF에서 문항·지역 목록을 안정적으로 추출한 뒤에 구현한다. `docs/ROADMAP.md` 참고.
