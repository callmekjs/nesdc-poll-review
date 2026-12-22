// 2026-12-22 담당자 요청 — 기사 아래 다른 기사 목록의 숫자를 검토하지 않는다.
// 뉴시스 17399: "◎공감언론 뉴시스 ijoinon@newsis.com" 뒤 "관련기사 / 민주당 35%, 국민의힘 26%…[NBS]"가 남았다.
import assert from "node:assert/strict";
import { trimArticleTail } from "../webservice/lib/articletext.mjs";

const body = "엠브레인퍼블릭·케이스탯리서치·코리아리서치·한국리서치가 7~9일 전국 성인 1001명을 대상으로 실시한 전국지표조사 결과, 이재명 대통령 국정운영 긍정 평가는 43%, 부정 평가는 48%였다. ".repeat(3)
  + "이번 조사는 휴대전화 100% 면접조사로 진행됐고 응답률은 15.2%, 표본오차는 95% 신뢰수준에 ±3.1%p다. 자세한 내용은 중앙선거여론조사심의위원회 홈페이지를 참조하면 된다.";

// ① 뉴시스: 관련기사 목록은 잘린다
const newsis = `${body}\n\n\n◎공감언론 뉴시스 ijoinon@newsis.com\n\n관련기사\n\n민주당 35%, 국민의힘 26%…민주 동일, 국힘 3%p↑[NBS]`;
const cut = trimArticleTail(newsis).text;
assert.ok(!cut.includes("민주당 35%"), cut.slice(-80));
assert.ok(cut.includes("심의위원회 홈페이지를 참조하면 된다."));

// ② 다른 제목 줄도 같다
for (const head of ["관련 기사", "많이 본 기사", "이 시각 주요뉴스", "함께 볼만한 뉴스"]) {
  assert.ok(!trimArticleTail(`${body}\n\n${head}\n\n지지율 30% 붕괴…\n여야 격차 10%p`).text.includes("지지율 30% 붕괴"), head);
}

// ③ 본문 앞쪽 옆 칸의 관련기사(뒤에 법정 기재사항이 이어짐)는 자르지 않는다
const sidebar = `관련기사\n\n다른 조사 41%\n\n${body}`;
assert.equal(trimArticleTail(sidebar).text, sidebar);
const middle = `${body.slice(0, 400)}\n\n관련기사\n\n다른 조사 41%\n\n${body}`;
assert.equal(trimArticleTail(middle).text, middle);

// ④ 문장 속 '관련 기사'는 제목 줄이 아니다
const prose = `${body}\n\n관련 기사에서 밝혔듯 지지율은 40%대였다.`;
assert.equal(trimArticleTail(prose).text, prose);

console.log("related_tail_1222 ok");
