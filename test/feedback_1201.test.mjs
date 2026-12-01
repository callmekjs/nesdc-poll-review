// 2026-12-01 담당자 의견(17384·17385 뷰스앤뉴스, 17386 디지털타임스, 17387 TV조선)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trimArticleTail } from "../webservice/lib/articletext.mjs";
import { ANSWER_LIMITS, answerTargets, applyAnswerPicks, tagAnswerSheets } from "../webservice/lib/answersheet.mjs";
import { reviewSources } from "../webservice/lib/review.mjs";

const read = path => readFileSync(new URL(`fixtures/${path}`, import.meta.url), "utf8");
const json = path => JSON.parse(read(path));
const review = (number, text = read(`${number}/article.txt`)) => reviewSources({ article: { text }, pdfs: { registration: json(`${number}/registration.json`) }, kind: "citation" });

// 1) 기사 뒤의 댓글·BEST 클릭 기사·주요 기사까지 읽던 문제(뷰스앤뉴스)
{
  const source = read("17385/viewsnnews_article.txt");
  const { text, cutAt } = trimArticleTail(source);
  assert.equal(cutAt, source.indexOf("\n기능\n") + 1);
  assert.match(text, /홈페이지 참조\.\n최병성 기자$/, "기자 이름까지만 남긴다");
  for (const gone of ["URL복사", "관련기사", "리얼미터", "댓글", "BEST 클릭", "주요 기사"]) assert.ok(!text.includes(gone), `${gone} 은(는) 잘려야 함`);
  assert.equal(source.slice(0, text.length), text, "남은 글자 위치는 그대로다");

  const body = `${"여론조사 결과 국민의힘 41.8%, 민주당 36.6%로 나타났다. ".repeat(12)}\n`;
  const rest = "이번 조사의 표본오차는 95% 신뢰수준에 ±3.1%p다.";
  for (const keep of [
    `댓글쓰기\n${body}${rest}`,                           // 맨 위 댓글 버튼
    `${body}댓글쓰기\n${rest}`,                           // 뒤에 조사 개요
    `${body}댓글쓰기 기능이 바뀌었다는 응답은 10%였다.\n끝`, // 문장 속 낱말
  ]) assert.equal(trimArticleTail(keep).cutAt, null);
  // 맨 위 댓글 버튼이 있어도 본문 뒤의 댓글은 자른다.
  const both = `댓글쓰기\n${body}${rest}\n댓글쓰기\n독자 글`;
  assert.equal(trimArticleTail(both).text, `댓글쓰기\n${body}${rest}`);
  // '관련기사' 아래에 기사 문장이 있으면 그 문장은 남기고 댓글만 자른다.
  const prose = `${body}관련기사\n국민의힘 지지층의 절반 이상은 이번 조사에서 현 지도부를 지지한다고 답했다.\n댓글쓰기\n독자 글`;
  assert.ok(trimArticleTail(prose).text.endsWith("지지한다고 답했다."));
}

// 2) 거짓 빨강 3개: 정답지 "▲긍정(83.1%, 4.0%)"은 민주당·국민의힘 지지층 값인데 전체 긍정 32.0%와 비교했다.
{
  const sheets = json("17387/answersheet.json"), { numbers } = tagAnswerSheets(sheets);
  const article = read("17387/article.txt");
  const run = (text, picks) => { const findings = review("17387", text); applyAnswerPicks(findings, picks, sheets, numbers, text); return findings; };
  const findings = run(article, json("17387/picks.json"));
  assert.deepEqual(findings.filter(f => f.status === "수치 불일치").map(f => f.article.quote), []);
  for (const quote of ["32.0%", "64.9%", "3.1%"]) {
    const f = findings.find(item => item.article?.quote === quote);
    assert.equal(f.status, "추가 확인 필요");
    assert.match(f.detail, /어느 집단/);
  }
  assert.equal(findings.filter(f => f.answerConfirmed && f.status === "충족·일치").length, 10, "기존 초록 10개는 그대로");
  // 묶음이 아닌 숫자는 여전히 빨강을 낸다.
  const wrong = article.replace("조국혁신당 5.5%", "조국혁신당 5.9%");
  assert.deepEqual(run(wrong, json("17387/picks.json")).filter(f => f.status === "수치 불일치").map(f => f.article.quote), ["5.9%"]);
  // 기사 쪽이 이름 없는 묶음이어도 단정하지 않는다. 이름이 붙은 묶음은 이전처럼 비교한다.
  const one = (text, quote, sheetText) => {
    const sheet = [{ id: "a", title: "정답", parts: [{ origin: "text", text: sheetText }] }], start = text.indexOf(quote);
    const list = [{ id: "number-0", status: "추가 확인 필요", comparisonReason: "statistics_unavailable", detail: "", article: { start, end: start + quote.length, quote } }];
    applyAnswerPicks(list, [{ id: "number-0", ref: "r1" }], sheet, tagAnswerSheets(sheet).numbers, text);
    return list[0].status;
  };
  assert.equal(one("서울(27.4%, 50.0%)", "27.4%", "서울 31.2%였다."), "추가 확인 필요");
  assert.equal(one("서울(민주당 27.4%, 국민의힘 50.0%)", "27.4%", "서울 민주당 31.2%였다."), "수치 불일치");
  assert.equal(one("서울(27.4%)", "27.4%", "서울(31.2%)이었다."), "수치 불일치");
}

// 3) 숫자가 많은 기사(17386, 대조할 숫자 190개): 앞 80개만 AI에게 묻고 나머지는 묻지도 않았다.
// 80개 뒤의 숫자는 정답지에 같은 값이 있는 것만 더 묻고, 값이 같을 때만 초록이다(빨강 금지).
{
  const sheets = json("17386/answersheet.json"), { numbers } = tagAnswerSheets(sheets);
  const article = read("17386/article.txt");
  const findings = review("17386");
  const before = answerTargets(findings), targets = answerTargets(findings, numbers);
  assert.equal(before.length, ANSWER_LIMITS.targets);
  assert.deepEqual(targets.slice(0, before.length).map(f => f.id), before.map(f => f.id), "앞 80개는 그대로");
  const extra = targets.slice(before.length);
  assert.ok(extra.length > 0 && extra.length <= ANSWER_LIMITS.extraTargets, `더 묻는 숫자 ${extra.length}개`);
  assert.ok(extra.some(f => f.article.quote === "20.6%") && !extra.some(f => f.article.quote === "32.8%"), "정답지에 같은 값이 있는 숫자만");

  // "▲대구경북(TK) 오세훈 32.0%" ↔ 정답지 "대구.경북(32%)"
  const at = article.indexOf("오세훈 32.0%") + 4, tk = list => list.find(f => f.article?.start === at);
  const ref = numbers.find(n => n.raw === "32%").rid;
  const apply = (list, text) => applyAnswerPicks(list, [{ id: tk(list).id, ref }], sheets, numbers, text);
  apply(findings, article);
  assert.equal(tk(findings).status, "충족·일치");
  // 80개 뒤에서 AI가 맞게 고를 수 있는 숫자 10개가 초록이 되고, 하나씩 1을 더하면 초록도 빨강도 아니다.
  const refAfter = (phrase, raw) => { // 정답지에서 phrase 뒤에 처음 나오는 raw
    const text = sheets[0].parts[0].text, found = text.indexOf(phrase), from = found + phrase.length;
    assert.ok(found >= 0, phrase);
    return numbers.find(n => n.part === 0 && n.raw === raw && n.start >= from).rid;
  };
  const pairs = [["김민석 20.6%", "전남.광주.전북(", "20.6%"], ["오세훈 32.0%", "대구.경북(", "32%"], ["오세훈 17.2%", "경남(17.2%)에서 ", "17.2%"],
    ["한동훈 17.2%", "부산.울산.경남(", "17.2%"], ["오세훈 19.3%", "(19.3%)와 오세훈 시장(", "19.3%"], ["한동훈 19.3%", "중도층에서는 한동훈", "19.3%"],
    ["오세훈 28.8%", "보수층에서", "28.8%"], ["장동혁 23.3%", "보수층에서", "23.3%"], ["조국 19.3%", "진보층에서는", "19.3%"], ["김민석 18.3%", "진보층에서는", "18.3%"]];
  const pickFor = (list, text, [label, phrase, raw], at = article.indexOf(label)) => {
    const finding = list.find(f => f.article?.start === at + label.indexOf(" ") + 1);
    return { finding, pick: { id: finding.id, ref: refAfter(phrase, raw) } };
  };
  {
    const list = review("17386"), chosen = pairs.map(pair => pickFor(list, article, pair));
    applyAnswerPicks(list, chosen.map(c => c.pick), sheets, numbers, article);
    assert.deepEqual(chosen.map(c => c.finding.status), pairs.map(() => "충족·일치"));
    for (const pair of pairs) {
      const [name, value] = pair[0].split(" "), changed = article.replace(pair[0], `${name} ${(parseFloat(value) + 1).toFixed(1)}%`);
      const edited = review("17386", changed), { finding, pick } = pickFor(edited, changed, pair);
      applyAnswerPicks(edited, [pick], sheets, numbers, changed);
      assert.equal(finding.status, "추가 확인 필요", pair[0]);
    }
  }
  // 값은 같지만 다른 사람의 값이면("장동혁 21.4%" ↔ "오세훈 60대(21.4%)") AI가 잘못 골라도 초록이 아니다.
  {
    const list = review("17386"), { finding, pick } = pickFor(list, article, ["장동혁 21.4%", "연령대별로는", "21.4%"]);
    applyAnswerPicks(list, [pick], sheets, numbers, article);
    assert.equal(finding.status, "추가 확인 필요");
  }
  // 더 물은 숫자가 앞 80개의 초록을 회색으로 바꾸지 않는다.
  {
    const list = [...Array(ANSWER_LIMITS.targets + 1)].map((_, k) => ({ id: `number-${k}`, status: "추가 확인 필요", comparisonReason: "statistics_unavailable",
      detail: "", article: { start: 5, end: 10, quote: "41.5%" } }));
    const sheet = [{ id: "a", title: "정답", parts: [{ origin: "text", text: "국민의힘 41.5%였다." }] }], tag = tagAnswerSheets(sheet);
    const last = ANSWER_LIMITS.targets;
    applyAnswerPicks(list, [{ id: `number-${last - 1}`, ref: "r1" }, { id: `number-${last}`, ref: "r1" }], sheet, tag.numbers, "국민의힘 41.5%");
    assert.equal(list[last - 1].status, "충족·일치");
    assert.equal(list[last].status, "추가 확인 필요");
  }
  // 1을 더하면 초록도 빨강도 아니다: 같은 값이 정답지에 없어 대상이 아니거나(33.0%),
  // 다른 항목과 우연히 같은 값이라 물어봤어도(23.3%) 80개 뒤의 숫자는 빨강을 내지 않는다.
  for (const value of ["33.0%", "23.3%"]) {
    const changed = article.replace("오세훈 32.0%", `오세훈 ${value}`), list = review("17386", changed);
    apply(list, changed);
    assert.equal(tk(list).status, "추가 확인 필요", value);
  }
}

console.log("feedback_1201 tests passed");
