// 웹 배포 로그인 화면·쿠키·잠금 회귀 테스트(실제 express 서버를 임시 포트로 띄워 확인)
import assert from "node:assert/strict";
import express from "../webservice/node_modules/express/index.js";
import { createLogin, passwordProblem, safeNext, loginPage } from "../webservice/lib/auth.mjs";

assert.match(passwordProblem({ NODE_ENV: "production" }), /APP_PASSWORD/);
assert.match(passwordProblem({ NODE_ENV: "production", APP_PASSWORD: "short" }), /8자/);
assert.equal(passwordProblem({ NODE_ENV: "production", APP_PASSWORD: "long-enough" }), null);
assert.equal(passwordProblem({}), null);
assert.throws(() => createLogin({ password: "" }));

for (const [input, want] of [["/", "/"], ["/?a=1", "/?a=1"], ["/api/accuracy", "/api/accuracy"], ["//evil.example", "/"], ["/\\evil", "/"],
  ["https://evil.example", "/"], ["javascript:alert(1)", "/"], ["", "/"], [undefined, "/"], ["/login", "/"]]) assert.equal(safeNext(input), want, String(input));
assert.ok(!loginPage({ next: '"><script>x</script>' }).includes("<script>x"), "next 값은 HTML에 그대로 들어가면 안 됨");

let clock = 1_800_000_000_000;
const login = createLogin({ password: "correct-horse", now: () => clock, maxFailures: 3 });
const app = express();
app.get("/healthz", (_q, r) => r.send("ok"));
app.get("/login", login.showLogin);
app.post("/login", express.urlencoded({ extended: false }), login.submitLogin);
app.post("/logout", login.logout);
app.use(login.guard);
app.get("/", (_q, r) => r.type("html").send("<p>main</p>"));
app.get("/api/data", (_q, r) => r.json({ ok: true }));
const server = await new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
const base = `http://127.0.0.1:${server.address().port}`;
const get = (path, headers = {}) => fetch(base + path, { redirect: "manual", headers });
const post = (path, form, headers = {}) => fetch(base + path, { method: "POST", redirect: "manual", body: new URLSearchParams(form), headers });

try {
  assert.equal((await get("/healthz")).status, 200);
  // 로그인 전: 화면은 로그인 화면으로, API는 401 JSON
  const page = await get("/", { accept: "text/html" });
  assert.equal(page.status, 303);
  assert.equal(page.headers.get("location"), "/login?next=%2F");
  assert.equal(page.headers.get("www-authenticate"), null, "브라우저 기본 로그인 창을 띄우면 안 됨");
  const api = await get("/api/data", { accept: "application/json" });
  assert.equal(api.status, 401);
  assert.equal((await api.json()).login, "/login");
  const form = await get("/login?next=%2Fapi%2Fdata");
  assert.equal(form.status, 200);
  assert.match(await form.text(), /비밀번호/);

  // 틀린 비밀번호 → 401, 쿠키 없음
  const wrong = await post("/login", { password: "nope", next: "/" });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get("set-cookie"), null);
  assert.match(await wrong.text(), /맞지 않습니다/);

  // 맞는 비밀번호 → 쿠키 + 안전한 주소로 이동
  const ok = await post("/login", { password: "correct-horse", next: "//evil.example" });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "/");
  const cookie = ok.headers.get("set-cookie");
  assert.match(cookie, /^nesdc_session=\d+\.[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200/);
  assert.ok(!/Secure/.test(cookie), "http에서는 Secure를 붙이지 않음");
  const session = cookie.split(";")[0];
  assert.equal((await get("/", { cookie: session })).status, 200);
  assert.equal((await get("/api/data", { cookie: session })).status, 200);
  assert.equal((await get("/login", { cookie: session })).status, 303, "이미 로그인했으면 로그인 화면 대신 원래 화면");

  // https 프록시 뒤에서는 Secure
  const viaProxy = await post("/login", { password: "correct-horse" }, { "x-forwarded-proto": "https" });
  assert.match(viaProxy.headers.get("set-cookie"), /; Secure/);

  // 위조·변조된 쿠키는 거부
  const [exp, sig] = session.split("=")[1].split(".");
  assert.equal((await get("/api/data", { cookie: `nesdc_session=${Number(exp) + 999999}.${sig}` })).status, 401);
  assert.equal((await get("/api/data", { cookie: "nesdc_session=garbage" })).status, 401);

  // 12시간 지나면 만료
  clock += 12 * 3600_000 + 1;
  assert.equal((await get("/api/data", { cookie: session })).status, 401);

  // 다른 비밀번호로 만든 서버는 이 쿠키를 받지 않음(비밀번호 바꾸면 로그인 풀림)
  const other = createLogin({ password: "another-pass", now: () => clock - 1000 });
  assert.equal(other.tokenOk(session.split("=")[1]), false);

  // 점검용 HTTP Basic 헤더
  const basic = "Basic " + Buffer.from("nesdc:correct-horse").toString("base64");
  assert.equal((await get("/api/data", { authorization: basic })).status, 200);
  assert.equal((await get("/api/data", { authorization: "Basic " + Buffer.from("nesdc:x").toString("base64") })).status, 401);

  // 로그아웃 → 쿠키 지움
  const out = await post("/logout", {}, { cookie: session });
  assert.equal(out.status, 303);
  assert.match(out.headers.get("set-cookie"), /Max-Age=0/);

  // 3번 틀리면 잠금(맞는 비밀번호도 15분간 거부), 지나면 풀림
  for (let i = 0; i < 3; i++) await post("/login", { password: "bad" });
  assert.equal((await post("/login", { password: "correct-horse" })).status, 429);
  clock += 15 * 60_000 + 1;
  assert.equal((await post("/login", { password: "correct-horse" })).status, 303);

  // Basic 머리말로 계속 틀려도 같은 잠금(2026-12-30 친구 보고서 ⑧)
  const wrongBasic = { authorization: "Basic " + Buffer.from("nesdc:nope").toString("base64") };
  for (let i = 0; i < 3; i++) assert.equal((await get("/api/data", wrongBasic)).status, 401);
  assert.equal((await get("/api/data", { authorization: basic })).status, 429, "잠긴 동안은 맞는 비밀번호도 거부");
  assert.equal((await get("/api/data", { cookie: "nesdc_session=" + login.issueToken() })).status, 200, "로그인된 화면(쿠키)은 막지 않음");
  clock += 15 * 60_000 + 1;
  assert.equal((await get("/api/data", { authorization: basic })).status, 200);
} finally {
  server.close();
}
console.log("auth tests passed");
