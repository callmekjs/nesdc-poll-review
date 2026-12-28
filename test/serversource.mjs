// 서버 코드 글자를 직접 확인하는 시험용(2026-12-28): server.mjs를 창구별 파일(webservice/routes/*.mjs)로 나눈 뒤에도
// "이 코드가 서버에 있다"를 그대로 확인할 수 있게 server.mjs와 routes/ 파일을 이어 붙여 돌려준다.
import { readFileSync, readdirSync, existsSync } from "node:fs";
const web = new URL("../webservice/", import.meta.url);
export function serverSource() {
  const routes = new URL("routes/", web);
  const parts = [readFileSync(new URL("server.mjs", web), "utf8")];
  if (existsSync(routes)) for (const f of readdirSync(routes).filter(f => f.endsWith(".mjs")).sort()) parts.push(readFileSync(new URL(f, routes), "utf8"));
  return parts.join("\n");
}

// 화면 코드 글자를 확인하는 시험용(2026-12-28): 주 코드가 index.html에서 public/review.js로 옮겨 가고 줄 정리(Prettier)가 되어
// index.html과 화면 스크립트를 이어 붙여 돌려준다. compact: 띄어쓰기·줄 바꿈·세미콜론을 모두 지운 글자(줄 정리와 상관없이 같은 코드인지 확인).
export function screenSource({ compact = false } = {}) {
  const pub = new URL("public/", web);
  const parts = ["index.html", "review.js", "automode.js", "sheetlog.js", "accuracy.js"].map(f => readFileSync(new URL(f, pub), "utf8"));
  const text = parts.join("\n");
  return compact ? squeezeCode(text) : text;
}
export const squeezeCode = text => String(text).replace(/[\s;]+/g, "");
