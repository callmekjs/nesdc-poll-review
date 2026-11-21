// 웹 배포용 로그인 — 비밀번호가 설정되면 모든 화면·API에 HTTP Basic 로그인을 요구한다.
// 브라우저가 기본 로그인 창을 띄우고, 같은 사이트의 fetch 요청에는 입력한 값을 자동으로 붙인다.
import { createHash, timingSafeEqual } from "node:crypto";

const digest = value => createHash("sha256").update(String(value)).digest();

export function requirePassword(password, user = "nesdc") {
  if (!password) throw new Error("비밀번호가 비어 있습니다.");
  const expected = digest(`${user}:${password}`);
  return (req, res, next) => {
    const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(req.get("authorization") || "");
    const given = match ? Buffer.from(match[1], "base64").toString("utf8") : "";
    if (given && timingSafeEqual(digest(given), expected)) return next();
    res.set("WWW-Authenticate", 'Basic realm="NESDC review", charset="UTF-8"');
    res.status(401).type("text/plain; charset=utf-8").send("로그인이 필요합니다.");
  };
}

// 배포(NODE_ENV=production)에서는 비밀번호 없이 서버를 열지 않는다 — 주소만 알면 누구나 쓰는 상황을 막는다.
export function passwordProblem(env = process.env) {
  const password = env.APP_PASSWORD || "";
  if (env.NODE_ENV === "production" && password.length < 8) return "배포 환경에서는 APP_PASSWORD(8자 이상)를 설정해야 합니다.";
  return null;
}
