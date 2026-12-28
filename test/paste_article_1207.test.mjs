// 2026-12-07 담당자 의견: "실패: 기사 페이지를 불러오지 못했습니다 (HTTP 404)", "한국경제에서 가입하라고 해서 PDF도 못 만든다.
// 내가 가서 copy paste하게 만들어서 pdf1~3 비교가 가능하게". 기사 본문 붙여넣기 칸(누구나 보임)과 서버 처리를 확인한다.
import { serverSource, screenSource, squeezeCode } from "./serversource.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pastedArticle, PASTE_HINT } from "../webservice/lib/pastedarticle.mjs";
import { reviewSources } from "../webservice/lib/review.mjs";

const root = join(import.meta.dirname, "..");
const text = readFileSync(join(root, "test", "fixtures", "feedback-1207", "17393_tvchosun.txt"), "utf8");

// 1) 붙여 넣은 글 정리: 줄바꿈·특수 공백 정리, 제목은 첫 줄, 주소는 기록만
{
  const raw = "﻿" + text.replace(/\n/g, "\r\n").replace("리얼미터가", "리얼미터가 ");
  const a = pastedArticle(raw, "https://www.hankyung.com/article/1");
  assert.equal(a.source, "paste");
  assert.equal(a.url, "https://www.hankyung.com/article/1");
  assert.equal(a.title, "민주 32.2%·국힘 42.7% 4주 연속 오차 밖 [리얼미터]");
  assert.ok(!/[\r ﻿]/.test(a.text));
  assert.equal(pastedArticle(text).url, undefined);
  assert.equal(pastedArticle(""), null);
  assert.equal(pastedArticle("   \n "), null);
  assert.equal(pastedArticle(undefined), null);
  assert.throws(() => pastedArticle("국민의힘 42.7%"), /자뿐입니다/);
  assert.throws(() => pastedArticle("가".repeat(200_001)), /너무 깁니다/);
}
// 2) 붙여 넣은 글도 주소로 가져온 글과 똑같이 PDF와 대조된다
{
  const reg = JSON.parse(readFileSync(join(root, "test", "fixtures", "feedback-1207", "17393_registration.json"), "utf8"));
  const pdfs = { registration: reg, questionnaire: { pages: [] }, statistics: { pages: [], table_values: [] } };
  const key = list => list.map(f => `${f.id}|${f.status}|${f.article?.start}`).join("\n");
  const fromPaste = reviewSources({ article: { text: pastedArticle(text).text }, pdfs, kind: "citation" });
  assert.equal(key(fromPaste), key(reviewSources({ article: { text: text.trim() }, pdfs, kind: "citation" })));
  assert.equal(fromPaste.find(f => f.article?.quote === "2.7%").status, "충족·일치");
}
// 3) 서버·화면 연결: 붙여 넣은 글이 있으면 사이트에 접속하지 않고, 못 불러오면 붙여넣기 칸을 안내한다
{
  const server = serverSource();
  const html = screenSource(), code = screenSource({ compact: true });
  assert.match(server, /const pasted = pastedArticle\(req\.body\?\.articleText, articleUrl\)/);
  assert.match(server, /if \(pasted\) return pasted;\s*if \(articleUrl\)/);
  assert.match(server, /throw new Error\(`\$\{error\.message\} \$\{PASTE_HINT\}`\)/);
  assert.match(PASTE_HINT, /본문 붙여넣기/);
  const field = html.match(/<div class="field"[^>]*id="pasteField"[^>]*>/)?.[0];
  assert.ok(field && !/admin-only/.test(field), "붙여넣기 칸은 관리자 보기가 아니어도 보여야 한다");
  assert.match(html, /<label for="pasteText">기사 본문 붙여넣기/);
  // 2026-12-07 담당자 의견 "기사 복붙해서 넣었는데 왼쪽에 아무것도 안보여": 붙여넣기 칸 id가 왼쪽 기사 표시 칸 id(articleText)와
  // 같아서 기사가 붙여넣기 칸 안에 그려졌다. 화면의 id는 모두 하나씩만 있어야 한다.
  const ids = [...html.matchAll(/\sid="([^"$]+)"/g)].map(m => m[1]);
  const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  assert.deepEqual(twice, [], `같은 id가 두 번: ${twice.join(", ")}`);
  assert.match(html, /<pre id="articleText">/); // 왼쪽 기사 표시 칸
  assert.ok(code.includes("articleText:articleText||undefined"));
  assert.ok(code.includes(squeezeCode("$('pasteText').value='';")));
}
console.log("기사 본문 붙여넣기 시험 통과");
