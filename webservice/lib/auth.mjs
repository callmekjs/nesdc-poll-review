// 웹 배포용 로그인 — APP_PASSWORD가 설정되면 모든 화면·API에 로그인을 요구한다.
// 사이트 안의 로그인 화면(/login)에서 비밀번호를 넣으면 서명된 쿠키로 12시간 동안 로그인이 유지된다.
// 브라우저 기본 로그인 창은 쓰지 않는다(옆 브라우저·일부 휴대폰 브라우저에서 창이 뜨지 않음, 2026-11-21).
// 스크립트·점검용으로 HTTP Basic(nesdc:비밀번호) 헤더도 받는다.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const COOKIE = "nesdc_session";
export const SESSION_HOURS = 12;
const digest = value => createHash("sha256").update(String(value)).digest();

// 배포(NODE_ENV=production)에서는 비밀번호 없이 서버를 열지 않는다 — 주소만 알면 누구나 쓰는 상황을 막는다.
export function passwordProblem(env = process.env) {
  const password = env.APP_PASSWORD || "";
  if (env.NODE_ENV === "production" && password.length < 8) return "배포 환경에서는 APP_PASSWORD(8자 이상)를 설정해야 합니다.";
  return null;
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

// 로그인 뒤 돌아갈 주소는 이 사이트 안의 경로만 허용한다(다른 사이트로 보내는 주소 차단).
export function safeNext(value) {
  const next = String(value || "");
  return /^\/(?![\/\\])[^\s]*$/.test(next) && !next.startsWith("/login") ? next : "/";
}

const escapeHtml = text => String(text).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

export function loginPage({ next = "/", error = "", user = "nesdc" } = {}) {
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>로그인 · 선거여론조사 보도 검토</title>
<style>
:root{font-family:"Malgun Gothic","맑은 고딕",sans-serif;color:#202735;background:#f4f6f8}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px}
.box{width:100%;max-width:360px;background:white;border:1px solid #dbe2ea;border-radius:8px;padding:24px}
h1{font-size:19px;margin:0 0 4px}p{margin:0 0 18px;color:#5f6c7b;font-size:13px}
label{display:block;font-size:13px;font-weight:bold;margin-bottom:6px}
input[type=password]{width:100%;font:inherit;padding:9px 10px;border:1px solid #b7c5d8;border-radius:5px}
button{margin-top:14px;width:100%;font:inherit;padding:9px;border:0;border-radius:5px;background:#1f5aa6;color:white;cursor:pointer}
.error{margin:12px 0 0;color:#a12525;font-size:13px}
</style></head>
<body><form class="box" method="post" action="/login">
<h1>선거여론조사 보도 검토</h1>
<p>접속 비밀번호를 입력하세요.</p>
<input type="hidden" name="user" value="${escapeHtml(user)}" autocomplete="username">
<input type="hidden" name="next" value="${escapeHtml(safeNext(next))}">
<label for="password">비밀번호</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<button type="submit">로그인</button>
${error ? `<div class="error" role="alert">${escapeHtml(error)}</div>` : ""}
</form></body></html>`;
}

export function createLogin({ password, user = "nesdc", now = () => Date.now(), maxFailures = 10, lockMs = 15 * 60 * 1000 }) {
  if (!password) throw new Error("비밀번호가 비어 있습니다.");
  const expected = digest(`${user}:${password}`);
  // 서명 열쇠를 비밀번호에서 만든다 — 비밀번호를 바꾸면 기존 로그인은 모두 풀린다.
  // 이름 끝 번호를 올리면 비밀번호는 그대로 두고 모든 로그인을 한 번 풀 수 있다(2026-12-08 v2: 예전 화면을 모두 닫게 하려고).
  const key = createHmac("sha256", "nesdc-session-v2").update(`${user}:${password}`).digest();
  const sign = exp => createHmac("sha256", key).update(String(exp)).digest("base64url");
  const credentialsOk = (u, p) => timingSafeEqual(digest(`${u}:${p}`), expected);

  function issueToken() { const exp = now() + SESSION_HOURS * 3600_000; return `${exp}.${sign(exp)}`; }
  function tokenOk(token) {
    const match = /^(\d{10,16})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ""));
    if (!match || Number(match[1]) <= now()) return false;
    const given = Buffer.from(match[2]), wanted = Buffer.from(sign(match[1]));
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  }
  function basicOk(req) {
    const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(req.headers.authorization || "");
    if (!match) return false;
    const text = Buffer.from(match[1], "base64").toString("utf8");
    const at = text.indexOf(":");
    return at > 0 && credentialsOk(text.slice(0, at), text.slice(at + 1));
  }
  const loggedIn = req => tokenOk(cookies(req)[COOKIE]) || basicOk(req);

  // 같은 주소에서 비밀번호를 연달아 틀리면 잠시 막는다(무작위 대입 방지).
  const failures = new Map();
  function locked(ip) {
    const entry = failures.get(ip);
    if (!entry) return false;
    if (entry.until && entry.until > now()) return true;
    if (entry.until && entry.until <= now()) failures.delete(ip);
    return false;
  }
  function recordFailure(ip) {
    if (failures.size > 5000) failures.clear();
    const entry = failures.get(ip) || { count: 0, until: 0 };
    entry.count += 1;
    if (entry.count >= maxFailures) { entry.until = now() + lockMs; entry.count = 0; }
    failures.set(ip, entry);
  }

  function setCookie(req, res, value, maxAgeSeconds) {
    const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
    res.append("Set-Cookie", `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`);
  }

  function showLogin(req, res) {
    if (loggedIn(req)) return res.redirect(303, safeNext(req.query.next));
    res.set("Cache-Control", "no-store").type("html").send(loginPage({ next: req.query.next, user }));
  }
  function submitLogin(req, res) {
    const ip = req.ip || "unknown";
    const next = safeNext(req.body?.next);
    res.set("Cache-Control", "no-store");
    if (locked(ip)) return res.status(429).type("html").send(loginPage({ next, user, error: "비밀번호를 여러 번 틀려 잠시 막혔습니다. 15분 뒤 다시 시도하세요." }));
    if (!credentialsOk(String(req.body?.user || user), String(req.body?.password || ""))) {
      recordFailure(ip);
      return res.status(401).type("html").send(loginPage({ next, user, error: "비밀번호가 맞지 않습니다." }));
    }
    failures.delete(ip);
    setCookie(req, res, issueToken(), SESSION_HOURS * 3600);
    res.redirect(303, next);
  }
  function logout(req, res) {
    setCookie(req, res, "", 0);
    res.redirect(303, "/login");
  }
  // 로그인 안 된 요청: 화면 주소는 로그인 화면으로 보내고, API는 401 JSON(화면 스크립트가 로그인 화면으로 이동).
  // Basic 머리말로 비밀번호를 대는 길도 로그인 화면과 같은 실패 제한을 받는다(2026-12-30 친구 보고서 ⑧).
  function guard(req, res, next) {
    const ip = req.ip || "unknown";
    const basic = /^Basic\s/i.test(req.headers.authorization || "");
    if (basic && locked(ip)) return res.status(429).json({ error: "비밀번호를 여러 번 틀려 잠시 막혔습니다. 15분 뒤 다시 시도하세요." });
    if (tokenOk(cookies(req)[COOKIE])) return next();
    if (basic) {
      if (basicOk(req)) { failures.delete(ip); return next(); }
      recordFailure(ip);
    }
    if (req.method === "GET" && !req.path.startsWith("/api/") && req.accepts(["html", "json"]) === "html") {
      return res.redirect(303, `/login?next=${encodeURIComponent(req.originalUrl)}`);
    }
    res.status(401).json({ error: "로그인이 필요합니다.", login: "/login" });
  }
  return { showLogin, submitLogin, logout, guard, loggedIn, issueToken, tokenOk };
}
