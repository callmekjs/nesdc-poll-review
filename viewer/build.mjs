// 뷰어용 단일 HTML 빌드 스크립트 (의존성 없음)
//
// engine/rules.mjs(ES 모듈)의 코드를 그대로 viewer/template.html에 끼워 넣어
// viewer/index.html 하나로 완성한다. file:// 로 더블클릭해서 열어도 동작해야
// 하므로 <script type="module">을 쓰지 않는다 — Chrome/Edge는 file:// 에서
// 모듈 import를 CORS로 차단하지만, 일반 <script>는 그대로 동작하기 때문이다.
//
// 실행: node viewer/build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const enginePath = join(__dirname, "..", "engine", "rules.mjs");
const templatePath = join(__dirname, "template.html");
const outPath = join(__dirname, "index.html");

let src = readFileSync(enginePath, "utf8");

// 1) "export { resetFindingSeq as _resetFindingSeqForTests };" 같은 재명명 export 줄 제거
//    (테스트 전용이라 브라우저 뷰어에는 필요 없음)
src = src.replace(/^export\s*\{[^}]*\};\s*$/gm, "");

// 2) export된 이름 수집 (`export function NAME` / `export const NAME`)
const exported = [];
for (const m of src.matchAll(/^export\s+(?:function|const)\s+([A-Za-z0-9_]+)/gm)) {
  exported.push(m[1]);
}
if (exported.length === 0) {
  throw new Error("engine/rules.mjs에서 export된 이름을 찾지 못함 — 빌드 스크립트의 정규식을 확인하세요.");
}

// 3) ESM 전용 키워드 제거 (classic script로 변환)
src = src.replace(/^export\s+(function|const)\s/gm, "$1 ");

const namespaceName = "PollRules";
const wrapped = `// 이 블록은 engine/rules.mjs에서 viewer/build.mjs로 자동 생성됨. 직접 수정하지 말 것.
const ${namespaceName} = (function () {
"use strict";
${src}
return { ${exported.join(", ")} };
})();
`;

const template = readFileSync(templatePath, "utf8");
if (!template.includes("/*__ENGINE_CODE__*/")) {
  throw new Error("template.html에 /*__ENGINE_CODE__*/ 자리표시자가 없음");
}
const finalHtml = template.replace("/*__ENGINE_CODE__*/", wrapped);
writeFileSync(outPath, finalHtml, "utf8");
console.log(`빌드 완료: ${outPath} (engine 함수 ${exported.length}개 포함: ${exported.join(", ")})`);
