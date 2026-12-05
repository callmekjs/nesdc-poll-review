// 2026-12-05 기사 문장↔표 칸 잇기 개선 회귀 시험(남은 회색 중 표에 그럴듯한 짝이 있는 숫자 53개 분석에서 나온 규칙).
//  1) "18·20대 긍정률은 직전 34.4%에서 20.7%로" — 집단 뒤에 국정평가 낱말이 바로 붙어도 집단(리서치뷰 17388)
//  2) "내란에 해당한다고 본 응답층(497명)에서는 김민석 19.6%" — '○라고 본 응답층'도 그 응답 집단(꽃 17386)
//  3) "국민의힘 장동혁 대표는 각각 4%" — 정당 이름 + 사람 이름은 소속 표시일 수 있어 빨강 금지(갤럽 17392)
//  4) 빈칸 많은 갤럽 추이표(15쪽)를 잘못 읽은 표는 버림, '3개월 전과 비교하면 … 각각 2%p 상승'은 비해당
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";

const read = pdf => {
  const out = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
    input: JSON.stringify({ base64: readFileSync(pdf).toString("base64") }), encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};
const FIX = join(import.meta.dirname, "fixtures");
const sets = {
  "17388": { dir: join(FIX, "feedback-1202"), reg: "17388_registration.json", pdf: "17388_3.pdf" },
  "17386": { dir: join(FIX, "feedback-1202"), reg: "17386_registration.json", pdf: "17386_3.pdf" },
  "17392": { dir: join(FIX, "feedback-1204"), reg: "17392_registration.json", pdf: "17392_3.pdf" },
};
const stats = {}, cases = new Map();
function review(reg, id) {
  const key = `${reg}_${id}`;
  if (!cases.has(key)) {
    const s = sets[reg];
    stats[reg] ??= read(join(s.dir, s.pdf));
    const pdfs = { registration: JSON.parse(readFileSync(join(s.dir, s.reg), "utf8")), questionnaire: { pages: [] }, statistics: stats[reg] };
    const text = readFileSync(join(s.dir, `${key}.txt`), "utf8").split("\r\n").join("\n");
    cases.set(key, { text, findings: reviewSources({ article: { text }, pdfs, kind: "citation" }) });
  }
  return cases.get(key);
}
function number(reg, id, before, quote) {
  const { text, findings } = review(reg, id);
  const at = text.indexOf(before);
  assert.ok(at >= 0, `기사에 없음: ${before}`);
  const f = findings.find(x => x.id.startsWith("number-") && x.article?.quote === quote && x.article.start >= at + before.length && x.article.start <= at + before.length + 3);
  assert.ok(f, `숫자 없음: ${before}${quote}`);
  return f;
}
let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; };
const GREEN = "충족·일치";

// 1) 집단 + 긍정률/부정평가
const f1 = number("17388", "2a702bbc", "18·20대 긍정률은 직전 34.4%에서 ", "20.7%");
ok(f1.status === GREEN && f1.pdf.row === "18/20대", `18·20대 긍정률 20.7%: ${f1.status} ${f1.pdf?.row}`);
ok(number("17388", "2a702bbc", "18·20대 긍정률은 직전 ", "34.4%").status !== "수치 불일치", "직전 34.4%는 빨강 아님");
ok(number("17388", "41d7acd4", "중도층 긍정평가도 38.3%에서 ", "35.5%").status === GREEN, "중도층 긍정평가 35.5%");

// 2) '○라고 본 응답층'
for (const [before, quote] of [["응답층(497명)에서는 김민석 ", "19.6%"], ["오세훈 30.1%, 장동혁 26.6%, 한동훈 15.6%, 이진숙 ", "8.7%"]]) {
  const f = number("17386", "e60a38ab", before, quote);
  ok(f.status === GREEN && /^내란에해당/.test(f.pdf.row), `${before}${quote}: ${f.status} ${f.pdf?.row}`);
}

// 3) 정당 이름 + 사람 이름 = 소속(빨강 금지, 전체 줄 값이면 초록)
const f3 = number("17392", "80616677", "국민의힘 장동혁 대표는 각각 ", "4%");
ok(f3.status === GREEN && f3.pdf.row === "전체", `국민의힘 장동혁 각각 4%: ${f3.status} ${f3.pdf?.row}`);
ok(number("17392", "10849113", "개혁신당 이준석 의원은 각각 ", "1%").status === GREEN, "개혁신당 이준석 1%");

// 4) 잘못 읽힌 추이표 버림 + '3개월 전과 비교하면 … 각각 %p'
ok(!stats["17392"].table_values.some(v => v.page === 15), "갤럽 15쪽 추이표 칸 없음");
ok(number("17392", "d287c15c", "각각 1%p, 3%p, ", "2%p").status === "비해당", "3개월 전 대비 2%p는 비해당");
ok(number("17392", "2d16c07a", "지지하지 않는 유권자가 ", "38%").status === GREEN, "무당층 38%는 정당 표로 초록 유지");

console.log(`link_1205: ${passed}개 통과`);

// 5) 배포 뒤 확인(톱스타뉴스 17392, 2026-12-05 의견): 15쪽을 버리자 드러난 거짓 빨강 3개
ok(number("17392", "969edd05", "한동훈은 ", "9%").status === "비해당", "'9%에서 10%,'의 앞 값은 지난 값");
ok(number("17392", "969edd05", "오세훈은 ", "5%").status === "비해당", "'5%에서 8%,'의 앞 값은 지난 값");
for (const [before, quote, row] of [["약간 보수적인 응답자에서 ", "18%", "약간 보수적"], ["오세훈은 각각 ", "8%", "중도"], ["장동혁은 각각 ", "1%", "중도"], ["장동혁은 각각 1%, ", "9%", "약간 보수적"], ["장동혁은 각각 1%, 9%, ", "16%", "매우 보수적"]]) {
  const f = number("17392", "969edd05", before, quote);
  ok(f.status === GREEN && f.pdf.row === row, `${before}${quote}: ${f.status} ${f.pdf?.row}`);
}
ok(!review("17392", "969edd05").findings.some(f => f.status === "수치 불일치"), "톱스타뉴스 기사 빨강 0");
console.log(`link_1205(배포 뒤 확인 포함): ${passed}개 통과`);

// 6) 12-05 담당자 의견: PDF에 없는 지난 값은 연보라, '오세훈 서울시장은 8%'처럼 같은 줄 숫자도 읽기
const purple = f => f.outsidePdf === true && f.status !== "수치 불일치";
ok(purple(number("17392", "969edd05", "한동훈은 ", "9%")), "3개월 전 9%는 연보라");
ok(purple(number("17392", "969edd05", "오세훈은 ", "5%")), "3개월 전 5%는 연보라");
ok(purple(number("17392", "969edd05", "조국은 2026년 3월 9%, 김민석과 장동혁은 각각 ", "7%")), "2026년 3월 문장의 7%는 연보라");
ok(number("17392", "969edd05", "오세훈 서울시장은 ", "8%").status === GREEN, "서울시장의 '서울'은 지역 집단 아님");
ok(number("17392", "969edd05", "특정 인물을 답하지 않은 응답자는 ", "54%").status === GREEN, "정수 결과표의 '54%에 달했다'와 의견유보");
ok(number("17392", "969edd05", "기타 인물을 언급한 응답자는 ", "10%").status === GREEN, "기타 인물 = 이외 인물");
ok(number("17392", "d287c15c", "50%로 지난주와 동일한 수치로 집계됐다. ", "10%").status === GREEN, "국정평가 '10%는 의견을 유보'는 그대로 초록");
console.log(`link_1205(의견 반영 포함): ${passed}개 통과`);

// 7) 12-05 담당자 의견 "한 줄에서 하나만 읽고 같은 줄 나머지는 못 읽음": 뜻 단어(긍정평가 등)를 나열 전체가 이어받는다
for (const [before, quote, row] of [["전남광주·전북 70%, 대전·세종·충청 ", "42%", "대전/세종/충청"], ["인천·경기 40%, 서울 ", "36%", "서울"], ["부산·울산·경남 31%, 대구·경북 ", "25%", "대구/경북"]]) {
  const f = number("17392", "e418b7a4", before, quote);
  ok(f.status === GREEN && f.pdf.row === row, `권역별 긍정평가 ${quote}: ${f.status} ${f.pdf?.row}`);
}
ok(number("17392", "2d16c07a", "진보층에서 ", "65%").status === GREEN, "'더불어민주당 지지층에서 75%, 진보층에서 65%'");
ok(number("17392", "2d16c07a", "보수층에서 ", "75%").status === GREEN, "'국민의힘 지지층에서 88%, 보수층에서 75%'");
ok(number("17388", "9305e65a", "18·20대 20.7%, 30대 21.9%, 40대 ", "41.5%").status === GREEN, "연령 나열 40대 41.5%");
console.log(`link_1205(나열 이어받기 포함): ${passed}개 통과`);

// 8) 남은 같은 줄 회색 모양(2026-12-05): 긍정·부정 이유 표 고르기, '40%가 긍정, 50%가 부정', '무당층(긍정 26%·…)', 괄호 vs 나열
const reason = number("17392", "80616677", "이유로는 외교(", "25%");
ok(reason.status === GREEN && /긍정 평가 이유/.test(reason.pdf.table || reason.detail), `'잘하고 있다' 이유 외교 25%: ${reason.detail}`);
ok(number("17392", "80616677", "외교(25%), 경제·민생(", "13%").status === GREEN, "긍정 이유 경제·민생 13%");
ok(number("17392", "a18bb52f", "응답자의 40%가 긍정, ", "50%").status === GREEN, "'40%가 긍정, 50%가 부정'의 50%");
ok(number("17392", "d287c15c", "무당층(긍정 ", "26%").status === GREEN, "'무당층(긍정 26%·부정 52%)'의 26%");
for (const [id, before, quote] of [["2a702bbc", "경기·인천(", "30.7%"], ["2a702bbc", "경기·인천(30.7% vs ", "65.9%"], ["3fbac73d", "△30대(", "21.9%"], ["3fbac73d", "△30대(21.9% vs ", "76.9%"]])
  ok(number("17388", id, before, quote).status === GREEN, `괄호 vs 나열 ${quote}`);
console.log(`link_1205(남은 모양 포함): ${passed}개 통과`);

// 9) 같은 줄 회색 3차(2026-12-05): 지난 시점 나열 이어받기, 칸·행 이름 별칭, '(a%-b%-c%)' 집단 순서 나열
ok(number("17388", "68327c1c", "심판론 57.7%, 지원론 ", "34.0%").status === GREEN, "'직전 조사 결과(심판론 57.7%, 지원론 34.0%)'");
ok(number("17388", "68327c1c", "긍정 34.7%, 부정 ", "62.8%").status === GREEN, "'직전 조사에서 긍정 34.7%, 부정 62.8%'");
ok(number("17386", "e60a38ab", "기타 인물은 ", "2.3%").status === GREEN, "기타 인물 = 이외 다른 인물");
for (const [before, quote, row] of [["약보수자(", "18%", "약간 보수적"], ["극보수자(", "10%", "매우 보수적"], ["분포하고, 오세훈(", "8%", "중도"], ["분포하고, 오세훈(8%-", "13%", "약간 보수적"], ["장동혁(1%-9%-", "16%", "매우 보수적"]]) {
  const f = number("17392", "9c85708e", before, quote);
  ok(f.status === GREEN && f.pdf.row === row, `${before}${quote}: ${f.status} ${f.pdf?.row}`);
}
ok(number("17392", "9c85708e", "무당(無黨)층 ", "26%").status === GREEN, "무당(無黨)층 26%");
console.log(`link_1205(3차 포함): ${passed}개 통과`);

// 10) 4차(2026-12-05): '모름/기타' 칸(키 '모름기타') = 무응답, 지난 시점의 집단 값은 연보라
ok(number("17388", "3fbac73d", "무응답은 ", "2.8%").status === GREEN, "무응답 2.8% = 모름/기타");
console.log(`link_1205(4차 포함): ${passed}개 통과`);
{
  const f = number("17388", "41d7acd4", "직전 조사에서 긍정이 53.0%, 부정이 ", "43.7%");
  ok(f.outsidePdf === true && f.status !== "수치 불일치", `직전 호남 43.7%는 연보라: ${f.detail}`);
}

// 11) 담당자 시험(2026-12-05 알파경제 17392): '긍정 비율' = 잘하고 있다, '두 정당이 31%로 동률'은 그 줄의 같은 값 두 칸
ok(number("17392", "39ec20a4", "긍정 비율이 ", "40%").status === GREEN, "'직무에 대한 긍정 비율이 40%로'");
{
  const f = number("17392", "39ec20a4", "두 정당이 ", "31%");
  ok(f.status === GREEN && f.comparisonReason === "tie", `'부산·울산·경남에서는 두 정당이 31%로 동률': ${f.status} ${f.detail}`);
}
console.log(`link_1205(담당자 시험 포함): ${passed}개 통과`);
