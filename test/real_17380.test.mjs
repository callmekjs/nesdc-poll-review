// 한국갤럽 데일리 오피니언 684호(17380)와 매일경제 기사 회귀 테스트(2026-11-27 담당자 의견 2건).
// 1) 매경 기사 끝 뒤에 붙은 'AI 해설'·추천기사·주요뉴스까지 본문으로 읽어, 추천기사의 다른 조사기관 이름(NBS 등) 때문에
//    본문 숫자 전체가 '어느 조사인지 모름'이 되었다.
// 2) 이 결과표는 이번 조사 줄 이름이 날짜('11월 24~26일')이고 지난 조사 줄이 같은 표에 있으며, 두 문항 표가 옆으로 붙어 있다.
// 3) 이유 나열 문장("부정 평가자는 그 이유로 … '부동산 정책'(14%)")이 직무 평가 '잘못하고 있다 50%'와 비교되어 거짓 빨강이 났다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { trimArticleTail } from "../webservice/lib/articletext.mjs";
import { ownPollNames, pollScope } from "../webservice/lib/pollscope.mjs";
import { segments } from "../webservice/lib/numbers.mjs";

const FIX = join(import.meta.dirname, "fixtures", "17380");
const raw = readFileSync(join(FIX, "17380_3.pdf"));
const result = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
  input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 100 * 1024 * 1024,
});
assert.equal(result.status, 0, result.stderr || result.stdout.slice(0, 300));
const statistics = JSON.parse(result.stdout);
const registration = JSON.parse(readFileSync(join(FIX, "registration.json"), "utf8"));
const mk = readFileSync(join(FIX, "mk_article.txt"), "utf8").replace(/\r\n/g, "\n");
const pdfs = { registration, questionnaire: { pages: [] }, statistics };
const review = text => reviewSources({ article: { text }, pdfs, kind: "citation" });
const RED = "수치 불일치";

// 이유 나열 문장: 직무 평가 칸(잘못하고 있다 50%)과 비교해 빨강을 내면 안 된다.
{
  const from = mk.indexOf("대통령 직무 수행 긍정 평가자에게");
  const to = mk.indexOf("등을 선택했다.") + "등을 선택했다.".length;
  const text = mk.slice(from, to);
  const findings = review(text);
  const red = findings.filter(f => f.status === RED);
  assert.equal(red.length, 0, red.map(f => `${f.article.quote}: ${f.detail}`).join("\n"));
  const at14 = findings.find(f => f.article?.quote === "14%");
  assert.notEqual(at14.pdf?.column, "잘못하고있다", at14.detail);
}

// 기사 끝 뒤에 붙은 'AI 해설'·추천기사·주요뉴스를 잘라 낸다(의견 1).
{
  const cut = trimArticleTail(mk);
  assert.ok(cut.text.endsWith("자세한 내용은 중앙여론조사심의위원회 홈페이지에서 확인할 수 있다."), cut.text.slice(-80));
  assert.ok(cut.cutAt > 1400 && cut.cutAt < 1600, `cutAt ${cut.cutAt}`);
  // 덧붙은 글의 다른 조사기관 이름(NBS 등)이 사라져 '이번 조사 하나만 다룬 기사'로 본다.
  assert.equal(pollScope(cut.text, segments(cut.text), ownPollNames({ registration })).multi, false);
  // 맨 위의 버튼 글('AI 해설')은 본문 앞이므로 자르지 않는다(Review Focus 1).
  const body = mk.slice(0, mk.indexOf("매일경제 AI 서비스"));
  assert.equal(trimArticleTail("제목\nAI 해설\n" + body).cutAt, null);
  // 문장 속에 섞인 문구는 자르지 않는다. 다음 줄의 'AI 해설'에서 잘린다(Review Focus 2).
  const inSentence = trimArticleTail(mk.replace("매일경제 AI 서비스", "매일경제 AI 서비스를 이용해 요약했다"));
  assert.ok(inSentence.text.includes("매일경제 AI 서비스를 이용해 요약했다"));
  assert.equal(inSentence.text.includes("에디터 픽"), false);
  // 문구가 없으면 그대로 둔다.
  assert.deepEqual(trimArticleTail("본문 40%였다."), { text: "본문 40%였다.", cutAt: null });
  // 잘린 전체 기사에서 수치 불일치(빨강)는 없다.
  const red = review(cut.text).filter(f => f.status === RED);
  assert.equal(red.length, 0, red.map(f => `${f.article.quote}: ${f.detail}`).join("\n"));
}

console.log("17380 Gallup 684 / mk article regression passed");
