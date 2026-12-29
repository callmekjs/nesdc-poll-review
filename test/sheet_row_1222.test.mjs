// 2026-12-22 구글 시트 '공표' 탭 기록 — 미리보기 한 줄 만들기와 안전장치.
import { serverSource } from "./serversource.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sheetRow, checkSheetRow, cleanTitle, koreaDate, reviewCodes } from "../webservice/lib/sheetrow.mjs";

const article = { title: "국힘 지지율 50% 넘어선 조사 등장…장동혁 교체론에 변수 | 한국경제", outlet: "한국경제",
  url: "https://www.hankyung.com/article/202612176695H", published_at: "2026-12-17T20:00:04+09:00" };
const f = (id, status, extra = {}) => ({ id, status, ...extra });

// 인용 기사: 의뢰자·기관 누락 → M, N / 회색은 적지 않음 / 다른 조사 빨강은 적지 않음 / 숫자 빨강은 Q
{
  const result = { kind: "citation", article, findings: [
    f("check-requester", "누락 의심"), f("check-agency", "누락 의심"), f("check-date", "추가 확인 필요"),
    f("check-method", "충족·일치"), f("check-nesdc_reference", "누락 의심"),
    f("n1", "수치 불일치", { article: { quote: "44.1%" } }), f("n2", "수치 불일치", { outsidePdf: true }), f("n3", "추가 확인 필요")] };
  const row = sheetRow(result, { now: new Date("2026-12-22T01:00:00Z") });
  assert.deepEqual(row, { title: "국힘 지지율 50% 넘어선 조사 등장…장동혁 교체론에 변수", url: article.url, checker: "김주석", outlet: "한국경제",
    published: "2026-12-17", processed: "2026-12-22", registration: "", codes: "M, N, P, Q", note: "" });
}
// 최초 공표: 코드표 짝(피조사자 선정방법 H, 응답률 I, 무선 권고 V), 비고 "최초"
{
  const result = { kind: "initial", article, findings: [f("check-sampling_method", "누락 의심"), f("check-response_rate", "내용 불일치"), f("check-wireless_rate", "누락 의심"), f("check-region", "충족·일치")] };
  const row = sheetRow(result);
  assert.equal(row.codes, "H, I, V");
  assert.equal(row.note, "최초");
}
// 여러 조사 기사: 한 줄에 코드 합침, 같은 코드는 한 번
assert.equal(sheetRow([{ kind: "citation", article, findings: [f("check-method", "누락 의심")] },
  { kind: "citation", article, findings: [f("check-method", "누락 의심"), f("check-nesdc_reference", "누락 의심")] }]).codes, "W, P");
// 등록번호(2026-12-29 담당자): 검토한 조사 번호를 미리 채운다. 여러 조사는 "17409, 17410", 같은 번호는 한 번
assert.equal(sheetRow([{ kind: "citation", article, registration_number: "17409", findings: [] },
  { kind: "citation", article, registration_number: "17410", findings: [] }, { kind: "citation", article, registration_number: "17409", findings: [] }]).registration, "17409, 17410");
assert.equal(reviewCodes({ kind: "citation", findings: [f("check-agency", "누락 의심", { scope: "other" })] }).size, 0);

// 제목 꼬리·날짜
assert.equal(cleanTitle("李 지지율 29.3% - 연합뉴스", "연합뉴스"), "李 지지율 29.3%");
assert.equal(cleanTitle("與野 '3:2' 구도 - 여론 흐름", "동아일보"), "與野 '3:2' 구도 - 여론 흐름");
assert.equal(cleanTitle("민주당 35%…[NBS] :: 공감언론 뉴시스 ::", ""), "민주당 35%…[NBS]");
assert.equal(koreaDate("2026-12-21T16:30:00Z"), "2026-12-22");
assert.equal(koreaDate(""), "");

// 담당자가 고친 값 점검
assert.match(checkSheetRow({ title: "", url: "https://a.kr" }).error, /제목/);
assert.match(checkSheetRow({ title: "t", url: "javascript:alert(1)" }).error, /URL/);
assert.match(checkSheetRow({ title: "t", url: "https://a.kr", codes: "W P 누락" }).error, /코드/);
assert.match(checkSheetRow({ title: "t", url: "https://a.kr", published: "12/22" }).error, /날짜/);
assert.equal(checkSheetRow({ title: "=IMPORTXML(1)", url: "https://a.kr", codes: "W,P" }).row.title, "'=IMPORTXML(1)");
assert.equal(checkSheetRow({ title: "a\nb", url: "https://a.kr" }).row.title, "a b");

// 서버: 담당자 확인(confirmed) 없이는 쓰지 않고, 자동 도구(열쇠)로는 쓸 수 없다. 시트 쪽 코드에는 지우기·고치기가 없다.
const server = serverSource();
assert.ok(server.includes("if (answer.outlet) row.outlet = answer.outlet"));
const script = readFileSync(new URL("../docs/sheet-apps-script.gs", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
assert.doesNotMatch(script, /deleteRows|clear\(|clearContent|deleteColumn|insertRow|getRange\([^)]*\)\.setValue\(/);
// 지우기는 remove() 안에서 한 번뿐: A열 이름이 있고 URL·확인자·제목이 방금 쓴 것과 같을 때만
assert.equal(script.match(/deleteRow\(/g).length, 1);
const removeFn = script.slice(script.indexOf("function remove("), script.indexOf("function lastDataRow("));
assert.ok(removeFn.includes("deleteRow(row)") && removeFn.indexOf("A열에 이름이 없어") < removeFn.indexOf("deleteRow(row)") && removeFn.indexOf("방금 쓴 내용과 달라") < removeFn.indexOf("deleteRow(row)"));
for (const path of ['app.post("/api/sheet/write"', 'app.post("/api/sheet/remove"', 'app.post("/api/reviews/:id/sheet-row"'])
  assert.match(server.slice(server.indexOf(path), server.indexOf(path) + 200), /if \(!humanOnly\(req, res\)\) return;/, path);
const human = server.slice(server.indexOf("const humanOnly"), server.indexOf("const humanOnly") + 500);
assert.ok(human.includes("req.feedbackAgent") && human.includes("confirmed !== true"));
const removeRoute = server.slice(server.indexOf('app.post("/api/sheet/remove"'));
assert.match(removeRoute.slice(0, 500), /status='written'[\s\S]*!mine\.already/, "이 서버가 쓴 줄 + A열 이름 있을 때만");
assert.match(script, /current\.some\(v => String\(v\)\.trim\(\) !== ""\)/);
console.log("sheet_row_1222 ok");

// 골든룰(2026-12-22): 동료가 어느 열에든 적어 둔 줄이 있으면 그 아래에 쓴다. 가짜 시트로 Apps Script의 append를 돌려 본다.
{
  const src = readFileSync(new URL("../docs/sheet-apps-script.gs", import.meta.url), "utf8");
  const make = new Function("SpreadsheetApp", src.slice(src.indexOf("function append("), src.indexOf("function reply(")) + "; return { append, remove };");
  const grid = [["", "기사 제목", "URL", "확인자", "", "", "", "", "", ""], ["", "남의 기사", "https://x.kr/1", "강미선", "", "", "", "17400", "", ""],
    ["", "", "", "", "", "", "", "17401", "", ""], // 동료가 등록번호(H)만 먼저 적고 있는 줄
    ["", "", "", "", "", "", "", "", "", ""]];
  const sheet = { getLastRow: () => grid.reduce((n, r, i) => r.some(v => v !== "") ? i + 1 : n, 0), getLastColumn: () => 10,
    getRange: (row, col, rows = 1, cols = 1) => ({
      getValues: () => Array.from({ length: rows }, (_, i) => (grid[row - 1 + i] || Array(10).fill("")).slice(col - 1, col - 1 + cols)),
      getDisplayValues() { return this.getValues().map(r => r.map(String)); }, getDisplayValue: () => String((grid[row - 1] || [])[col - 1] ?? ""),
      setValues: v => v.forEach((r, i) => { grid[row - 1 + i] ??= Array(10).fill(""); r.forEach((x, j) => grid[row - 1 + i][col - 1 + j] = x); }) }),
    deleteRow: r => grid.splice(r - 1, 1) };
  const { append } = make({ flush() {} });
  const out = append(sheet, { title: "새 기사", url: "https://y.kr/2", checker: "김주석", outlet: "y", published: "2026-12-22", processed: "2026-12-22", registration: "17420", codes: "W", note: "최초" });
  assert.equal(out.row, 4, "동료가 H열만 적은 3번째 줄 아래에 써야 함");
  assert.deepEqual(grid[2], ["", "", "", "", "", "", "", "17401", "", ""], "동료 줄은 그대로");
  assert.equal(grid[3][1], "새 기사");
  assert.deepEqual(grid[3].slice(1, 10), ["새 기사", "https://y.kr/2", "김주석", "y", "2026-12-22", "2026-12-22", "17420", "W", "최초"], "B~J, H는 등록번호(2026-12-29)");
  assert.equal(grid[3][0], "", "A열은 건드리지 않음");
  assert.equal(out.registration, true, "새 코드는 H열을 쓴다고 알려 줌");
  assert.equal(append(sheet, { title: "또", url: "http://m.y.kr/2/", checker: "김주석" }).ok, false, "같은 기사(m.·http 차이)는 다시 안 씀");
}
console.log("sheet_row_1222 golden ok");

// 담당자 결정(2026-12-22 최종): 검토가 끝나도 저절로 쓰지 않는다. [작성] 단추 + 확인 창(confirmed:true)을 거친 요청만 쓴다.
{
  const server2 = serverSource();
  assert.doesNotMatch(server2, /autoSheetWrite|NESDC_SHEET_AUTO/);
  const appendCalls = [...server2.matchAll(/action: "append"/g)].length;
  assert.equal(appendCalls, 1, "시트에 쓰는 곳은 writeSheetRow 한 곳뿐");
  const callers = [...server2.matchAll(/writeSheetRow\(/g)].length;
  assert.equal(callers, 3, "정의 1 + 단추 경로 2(/api/sheet/write, /api/reviews/:id/sheet-row)");
}
console.log("sheet_row_1222 button-only ok");
