// 2026-12-06 담당자 결정 "1번 2번 같이": ① 숫자 앞 '○~○일·○월 ○일'이 이번 조사 날짜가 아니면 지난 시점(연보라)
// ② 한 문장에 두 조사가 나란히 나와도 숫자 바로 앞 기관으로 이번 조사면 판정 ③ 리얼미터 '◈전체◈' 줄을 전체 줄로(초록만, 빨강 금지)
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { reviewSources } from "../webservice/lib/review.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";

const dir = new URL("../feedback-inbox/auto-20261206-120540-3921976b/", import.meta.url);
if (!existsSync(new URL("사례_17378_52d8c97f/review.json", dir))) { console.log("past_and_mixed_1206: 사례 자료 없음, 건너뜀"); process.exit(0); }
const load = name => JSON.parse(readFileSync(new URL(name + "/review.json", dir), "utf8"));
const kir = load("사례_17378_52d8c97f"), rm = load("사례_17383_b6ac1687");
const run = (r, other) => reviewSources({ article: { text: r.article.text }, pdfs: r.pdfs, kind: r.kind, siblings: [surveyProfile(other.pdfs)] });
const pick = (list, quote) => list.filter(f => f.id.startsWith("number-") && f.article?.quote === quote);

const k = run(kir, rm);
for (const q of ["32.7%", "53.0%", "12.5%p"]) assert.ok(pick(k, q).every(f => f.outsidePdf && f.changeKind === "prior"), q + " 지난 시점");
assert.ok(pick(k, "12.3%p").every(f => !f.outsidePdf), "'최근 조사에서도 12.3%p'는 이번 값");
assert.ok(pick(k, "6.5%").every(f => f.scope === "own"), "6.5%는 코리아정보리서치(이번 조사) 숫자");

const r = run(rm, kir);
for (const q of ["31.8%", "42.6%", "8.5%"]) assert.equal(pick(r, q)[0].status, "충족·일치", q + " 리얼미터 ◈전체◈ 줄");
assert.equal(r.filter(f => f.status === "수치 불일치").length, 0);

// 빨강 금지: ◈전체◈ 줄과 다른 값(다른 조사의 '잘 모름' 3.1%)
const text = "리얼미터가 아시아경제 의뢰로 지난 26~27일 전국 만 18세 이상 남녀 1003명을 대상으로 실시한 조사다. 국정수행 평가에서 '잘 모름'은 3.1%였다.";
const fake = reviewSources({ article: { text }, pdfs: rm.pdfs, kind: "citation" }).find(f => f.article?.quote === "3.1%");
assert.notEqual(fake.status, "수치 불일치");
// 발표일 '3일'은 조사 날짜가 아니다 / '비교하면 39.4%에서 38.5%로'의 38.5%는 이번 값
const t2 = "리얼미터가 지난 26~27일 1003명을 대상으로 실시한 조사다. 3일 공표된 정기 여론조사 결과에 따르면 민주당 31.8%였다. 2주 전 조사(11월 16~17일 조사)와 비교하면 국민의힘은 39.4%에서 42.6%로 올랐다.";
const f2 = reviewSources({ article: { text: t2 }, pdfs: rm.pdfs, kind: "citation" });
assert.equal(f2.find(f => f.article?.quote === "31.8%").status, "충족·일치");
assert.ok(!f2.find(f => f.article?.quote === "42.6%").outsidePdf);
console.log("past_and_mixed_1206 ok");
