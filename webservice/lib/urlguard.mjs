// 기사 URL 수집 시 내부망 접근 차단 (2026-11-21, 외부 검토 지적 반영).
//
// 이전에는 입력 URL의 호스트 "문자열"만 검사했다. 그래서
//  (1) 공인 도메인처럼 보이지만 DNS가 내부 IP(192.168.x.x 등)를 가리키는 경우,
//  (2) 공인 사이트가 내부 주소로 리다이렉트하는 경우
// 를 막지 못했다. 여기서는 DNS로 실제 IP를 확인하고, 문서 이동의 리다이렉트를 직접 따라가며
// 단계마다 다시 검사한다. Playwright의 page.route는 리다이렉트된 요청을 다시 거치지 않는다
// (2026-11-21 직접 확인) — 그래서 문서 요청은 route.fetch(maxRedirects: 0)로 한 단계씩 처리한다.
// 남은 한계: DNS 확인과 실제 접속 사이에 IP가 바뀌는 DNS 리바인딩은 완전히 막지 못한다.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

function privateV4(ip) {
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
}

export function isPrivateAddress(address) {
  const ip = String(address).toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (isIP(ip) === 4) return privateV4(ip);
  if (isIP(ip) !== 6) return true; // 알 수 없는 형식은 막는다
  const mapped = ip.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  const hexMapped = ip.match(/^(?:0*:)*:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const [h, l] = [parseInt(hexMapped[1], 16), parseInt(hexMapped[2], 16)];
    return privateV4(`${h >> 8}.${h & 255}.${l >> 8}.${l & 255}`);
  }
  return ip === "::" || ip === "::1" || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || /^ff/.test(ip);
}

const BLOCKED_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa)$/i;

export async function assertPublicUrl(value, { resolve = (host) => lookup(host, { all: true, verbatim: true }) } = {}) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("http(s) 기사 URL만 사용할 수 있습니다.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || BLOCKED_NAMES.test(host)) throw new Error(`내부 주소(${host})는 기사 URL로 사용할 수 없습니다.`);
  let addresses;
  if (isIP(host)) addresses = [host];
  else {
    try { addresses = (await resolve(host)).map(a => a.address ?? a); }
    catch { throw new Error(`기사 주소의 도메인(${host})을 찾지 못했습니다.`); }
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error(`기사 주소(${host})가 내부망 IP를 가리켜 수집하지 않습니다.`);
  return url.href;
}

// 페이지의 모든 요청을 검사한다. 문서 이동(페이지·iframe)은 리다이렉트를 직접 따라가며 단계마다 검사한다.
// 반환한 state.blocked에 막은 주소와 이유가 쌓인다.
export async function guardPage(page, { check = assertPublicUrl, maxRedirects = 5 } = {}) {
  const state = { blocked: [] };
  await page.route("**/*", async route => {
    const request = route.request();
    // 페이지를 닫거나 시간이 지나 포기한 뒤 늦게 끝난 요청은 continue/fulfill이 실패한다("Fetch response has been disposed").
    // 이 실패가 처리되지 않으면 서버 전체가 꺼지므로(2026-12-13 자동 검토 중) 모두 기다려 받고 무시한다.
    const quiet = promise => promise.catch(() => {});
    if (!/^https?:/i.test(request.url())) return quiet(route.continue()); // data:, blob: 등
    let url = request.url();
    try {
      await check(url);
      if (!request.isNavigationRequest()) return await quiet(route.continue());
      for (let hop = 0; hop <= maxRedirects; hop++) {
        const response = await route.fetch({ url, maxRedirects: 0 });
        const location = response.headers().location;
        if (response.status() >= 300 && response.status() < 400 && location) {
          url = new URL(location, url).href;
          await check(url);
          continue;
        }
        return await quiet(route.fulfill({ response }));
      }
      throw new Error(`리다이렉트가 ${maxRedirects}번을 넘었습니다.`);
    } catch (error) {
      state.blocked.push({ url, reason: error.message });
      return route.abort("blockedbyclient").catch(() => {});
    }
  });
  return state;
}

// page.goto 대신 쓴다. 막힌 경우 원인을 알려주는 오류로 바꾼다.
export async function guardedGoto(page, url, options) {
  await assertPublicUrl(url);
  const state = await guardPage(page);
  try {
    return await page.goto(url, options); // 본문 문서가 막히면 net::ERR_BLOCKED_BY_CLIENT로 실패한다
  } catch (error) {
    if (state.blocked.length) throw new Error(`기사 수집을 막았습니다: ${state.blocked[0].reason}`);
    throw error;
  }
}
