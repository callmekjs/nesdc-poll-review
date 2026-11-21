import assert from "node:assert/strict";
import { requirePassword, passwordProblem } from "../webservice/lib/auth.mjs";

function run(header) {
  const headers = {}; let status = 200, passed = false;
  const req = { get: name => (name.toLowerCase() === "authorization" ? header : undefined) };
  const res = {
    set(k, v) { headers[k] = v; return this; },
    status(code) { status = code; return this; },
    type() { return this; },
    send() { return this; },
  };
  requirePassword("correct-horse", "nesdc")(req, res, () => { passed = true; });
  return { passed, status, headers };
}
const basic = s => "Basic " + Buffer.from(s, "utf8").toString("base64");

assert.equal(run(basic("nesdc:correct-horse")).passed, true);
for (const bad of [undefined, "", basic("nesdc:wrong"), basic("other:correct-horse"), "Bearer x", basic("nesdc:correct-horse") + "!!"]) {
  const r = run(bad);
  assert.equal(r.passed, false, String(bad));
  assert.equal(r.status, 401);
  assert.match(r.headers["WWW-Authenticate"], /^Basic /);
}
assert.throws(() => requirePassword(""));

assert.match(passwordProblem({ NODE_ENV: "production" }), /APP_PASSWORD/);
assert.match(passwordProblem({ NODE_ENV: "production", APP_PASSWORD: "short" }), /8자/);
assert.equal(passwordProblem({ NODE_ENV: "production", APP_PASSWORD: "long-enough" }), null);
assert.equal(passwordProblem({}), null);
console.log("auth tests passed");
