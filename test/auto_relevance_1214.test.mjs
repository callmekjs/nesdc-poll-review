// 2026-12-14 자동 모드 네이버 후보 거르기: 같은 기관의 다른 조사·책 소식·다른 날짜 조사는 빼고, 이번 조사를 인용한 기사는 남긴다.
import assert from "node:assert/strict";
import { naverCandidates, mergeArticles, searchNames } from "../webservice/lib/automode.mjs";

const facts = { agency: "한국리서치", requester: "코리아리서치인터내셔널/ 엠브레인퍼블릭", media: "NBS 홈페이지 (http://nbsurvey.kr/)",
  surveyDays: ["2026-12-07", "2026-12-08", "2026-12-09"], sample: 1001, designated: "2026-12-10 11:00" };
const names = searchNames(facts);
assert.deepEqual(names, ["한국리서치", "코리아리서치인터내셔널", "엠브레인퍼블릭", "NBS"]);
let n = 0;
const item = (title, description, pubDate = "Wed, 10 Dec 2026 11:30:00 +0900") => ({ title, description, pubDate, originallink: `https://news.example/${++n}` });
const keep = [
  item("이 대통령 국정지지율 43%…2주 전과 동일[NBS]", "엠브레인퍼블릭·케이스탯리서치·코리아리서치·한국리서치가 지난 7일부터 9일까지 만 18세 이상 1001명"),
  item("'가장 신뢰하는 국가기관은?' 국민 1001명에게 물었더니", "한국리서치 등 4개 기관 조사에서 헌법재판소 47%"),
  item("李 국정 지지율 35%, 정부 출범 이후 최저치", "한국갤럽이 8일부터 10일까지 … 코리아리서치, 한국리서치가 7일부터 9일까지 전국 유권자 1001명을 대상으로 조사해 10일 발표한", "Fri, 12 Dec 2026 01:42:00 +0900"),
];
const drop = [
  item("한국리서치, '여론 속의 여론' 시리즈 두 번째 책 공개", "김춘석 한국리서치 여론조사부문장은 \"이 책은 트렌드를 다루지만\""),
  item("국민 78% \"지방재정 어렵다\"", "이날 공개된 지방재정 관련 국민 여론조사는 ㈜엠브레인퍼블릭이 지난 4일부터 6일까지 전국 만 18세 이상 남녀 1000명을 대상으로"),
  item("\"동물학대 소싸움 예산 부활 막아야\"", "동물자유연대가 지난 4월 여론조사기관 엠브레인퍼블릭에 의뢰해 창원시 거주 성인 500명을 대상으로 조사한 결과 75%"),
  item("조희대 '탄핵 저지'서 '탄핵 기각'으로", "엠브레인퍼블릭·케이스탯리서치·코리아리서치·한국리서치가 지난달 23~25일 실시한 전국지표조사에서 반대 45%", "Sat, 13 Dec 2026 06:45:00 +0900"),
];
const out = naverCandidates([...keep, ...drop], facts, names);
const urls = new Set(out.map(a => a.url));
for (const it of keep) assert.ok(urls.has(it.originallink), `남겨야 함: ${it.title}`);
for (const it of drop) assert.ok(!urls.has(it.originallink), `빼야 함: ${it.title}`);
assert.equal(out.dropped, drop.length);
// 같은 사이트의 다른 기사 번호는 합치지 않고, 유입 표시·모바일 주소 차이는 합친다.
assert.equal(mergeArticles([{ url: "https://www.a.kr/news/articleView.html?idxno=1" }, { url: "https://a.kr/news/articleView.html?idxno=2" },
  { url: "https://m.a.kr/news/articleView.html?idxno=1&utm_source=naver" }]).length, 2);
console.log("auto_relevance_1214 ok");
