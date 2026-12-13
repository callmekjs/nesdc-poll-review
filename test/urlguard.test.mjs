// 기사 URL 내부망 차단 테스트 (2026-11-21, 외부 검토 지적: DNS 결과·리다이렉트 미검사)
import assert from "node:assert/strict";
import http from "node:http";
import { isPrivateAddress, assertPublicUrl, guardPage } from "../webservice/lib/urlguard.mjs";

for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.10", "169.254.169.254", "100.64.0.1", "0.0.0.0",
  "::1", "::", "fc00::1", "fd12::1", "fe80::1", "::ffff:192.168.0.1", "::ffff:7f00:1"]) assert.equal(isPrivateAddress(ip), true, ip);
for (const ip of ["8.8.8.8", "211.234.10.1", "172.32.0.1", "2001:4860:4860::8888"]) assert.equal(isPrivateAddress(ip), false, ip);

// DNS가 내부 IP를 가리키면 도메인이 공인처럼 보여도 막는다.
const fake = map => host => Promise.resolve((map[host] || []).map(address => ({ address })));
await assert.rejects(assertPublicUrl("https://news.example.com/a", { resolve: fake({ "news.example.com": ["192.168.0.5"] }) }), /내부망 IP/);
await assert.rejects(assertPublicUrl("https://news.example.com/a", { resolve: fake({ "news.example.com": ["8.8.8.8", "10.0.0.1"] }) }), /내부망 IP/);
assert.equal(await assertPublicUrl("https://news.example.com/a", { resolve: fake({ "news.example.com": ["8.8.8.8"] }) }), "https://news.example.com/a");
await assert.rejects(assertPublicUrl("http://intranet.local/"), /내부 주소/);
await assert.rejects(assertPublicUrl("http://[::1]/"), /내부망 IP/);
await assert.rejects(assertPublicUrl("file:///C:/x"), /http\(s\)/);

// 리다이렉트: 허용된 주소(127.0.0.1을 "공인"으로 가정)에서 차단 대상(localhost)으로 이동하면 막아야 한다.
// Playwright page.route는 리다이렉트된 요청을 다시 거치지 않으므로 guardPage가 직접 따라가며 검사한다.
let launchBrowser;
try { ({ launchBrowser } = await import("../webservice/lib/browser.mjs")); } catch { launchBrowser = null; }
let browser = null;
try { browser = launchBrowser && await launchBrowser(); } catch { browser = null; }
if (!browser) console.log("  (브라우저를 실행할 수 없어 리다이렉트 테스트는 건너뜀)");
else {
  const server = http.createServer((req, res) => {
    const port = server.address().port;
    if (req.url === "/to-internal") { res.writeHead(302, { location: `http://localhost:${port}/secret` }); return res.end(); }
    if (req.url === "/to-ok") { res.writeHead(301, { location: "/article" }); return res.end(); }
    if (req.url === "/loop") { res.writeHead(302, { location: "/loop" }); return res.end(); }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(`<html><body><p>${req.url === "/secret" ? "INTERNAL SECRET" : "기사 본문 " + req.url}</p></body></html>`);
  }).listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const check = async url => { if (new URL(url).hostname !== "127.0.0.1") throw new Error(`차단: ${url}`); };
  try {
    const open = async path => {
      const page = await browser.newPage();
      const state = await guardPage(page, { check });
      let text = null, error = null;
      try { await page.goto(base + path, { timeout: 10000 }); text = await page.evaluate(() => document.body.innerText); }
      catch (e) { error = e.message; }
      await page.close();
      return { text, error, state };
    };
    const internal = await open("/to-internal");
    assert.ok(internal.error, "내부 주소로 리다이렉트되면 이동이 실패해야 함");
    assert.ok(!String(internal.text).includes("INTERNAL SECRET"));
    assert.match(internal.state.blocked[0].reason, /localhost/);
    const ok = await open("/to-ok");
    assert.equal(ok.error, null);
    assert.match(ok.text, /기사 본문 \/article/);
    const loop = await open("/loop");
    assert.ok(loop.error);
    assert.match(loop.state.blocked[0].reason, /리다이렉트/);
  } finally { await browser.close(); server.close(); }
}

// 2026-12-13: 페이지를 포기한 뒤 늦게 끝난 요청의 fulfill·continue가 실패해도 처리되지 않은 오류(서버 꺼짐)가 나면 안 된다.
{
  let handler;
  const page = { route: async (_, h) => { handler = h; } };
  await guardPage(page, { check: async () => {} });
  const unhandled = [];
  const onUnhandled = e => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  const disposed = () => Promise.reject(new Error("route.fulfill: Fetch response has been disposed"));
  const route = nav => ({ request: () => ({ url: () => "https://news.example.com/a", isNavigationRequest: () => nav }),
    fetch: async () => ({ status: () => 200, headers: () => ({}) }), fulfill: disposed, continue: disposed, abort: disposed });
  await handler(route(true)); await handler(route(false));
  await new Promise(r => setTimeout(r, 20));
  process.off("unhandledRejection", onUnhandled);
  assert.equal(unhandled.length, 0, String(unhandled[0]));
}

console.log("urlguard tests passed");
