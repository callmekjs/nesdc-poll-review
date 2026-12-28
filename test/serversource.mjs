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
