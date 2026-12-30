// 위키트리 17424 NBS(2026-12-30 담당자 "점검항목 5개 다 있는데 왜 하나도 못 읽는지"), 중앙일보 '없다+모름' 34%.
import assert from "node:assert/strict";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewSources } from "../webservice/lib/review.mjs";

const root = "feedback-inbox";
const dir = existsSync(root) && readdirSync(root).map(b => join(root, b, "사례_17424_a8f583e8")).find(d => existsSync(join(d, "review.json")));
if (!dir) { console.log("wikitree_items_1230: 사례 자료 없음 — 건너뜀"); process.exit(0); }
const r = JSON.parse(readFileSync(join(dir, "review.json"), "utf8"));
const f = reviewSources({ article: { text: r.article.text }, pdfs: r.pdfs, kind: r.kind || "citation", siblings: [] });
const st = id => f.find(x => x.id === id).status;
for (const id of ["check-requester", "check-agency", "check-date", "check-method", "check-nesdc_reference"]) assert.equal(st(id), "충족·일치", id);

// '등 N개사'의 N이 회사 수와 다르면 충족이 아니다
const wrong = reviewSources({ article: { text: r.article.text.replace("4개사", "3개사") }, pdfs: r.pdfs, kind: "citation", siblings: [] });
assert.notEqual(wrong.find(x => x.id === "check-requester").status, "충족·일치");
console.log("wikitree_items_1230: 통과");
