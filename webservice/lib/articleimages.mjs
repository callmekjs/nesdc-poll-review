// 기사 본문 그림 수집(2026-11-23). 광고·아이콘·작은 썸네일은 빼고, 본문 그림을 검토 기록에 보존한다.
// 내려받기는 브라우저가 이미 안전 검사(urlguard)를 거쳐 받은 응답을 재사용하고,
// 리다이렉트로 끝난 최종 주소를 한 번 더 검사한다. SVG는 스크립트를 담을 수 있어 받지 않는다.
import { createHash } from "node:crypto";
import { assertPublicUrl } from "./urlguard.mjs";

export const IMAGE_LIMITS = { count: 8, bytes: 5 * 1024 * 1024, minWidth: 320, minHeight: 120, minShown: 200 };

/** 파일 앞부분으로 실제 그림 종류를 판별한다. 허용하지 않는 형식은 null. */
export function imageType(raw) {
  if (!raw || raw.length < 4) return null;
  if (raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff) return "image/jpeg";
  if (raw.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (raw.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  if (raw.subarray(0, 4).toString("latin1") === "RIFF" && raw.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** 페이지를 열기 전에 호출: 그림 응답을 주소별로 모은다(리다이렉트 전 주소로도 찾을 수 있게). */
export function watchImageResponses(page) {
  const responses = new Map();
  page.on("response", response => {
    const request = response.request();
    if (request.resourceType() !== "image") return;
    for (let step = request; step; step = step.redirectedFrom()) responses.set(step.url(), response);
  });
  return responses;
}

/** 브라우저 안에서 실행: 지연 로딩 그림을 불러오고 잠시 기다린다. */
export async function loadImagesInPage(timeout) {
  const images = [...document.querySelectorAll("img")];
  for (const img of images) {
    if (img.getAttribute("loading") === "lazy") img.loading = "eager";
    if (img.naturalWidth) continue;
    const name = img.getAttributeNames().find(attr => /^data-(?:lazy-?)?(?:src|original)$/i.test(attr));
    if (!name) continue;
    try {
      const url = new URL(img.getAttribute(name), location.href);
      if (/^https?:$/.test(url.protocol)) img.src = url.href;
    } catch { /* 잘못된 주소는 건너뜀 */ }
  }
  const settled = images.map(img => img.complete && img.naturalWidth ? null : new Promise(done => {
    img.addEventListener("load", done, { once: true });
    img.addEventListener("error", done, { once: true });
  }));
  await Promise.race([Promise.all(settled), new Promise(done => setTimeout(done, timeout))]);
}

/**
 * 작은 표 그림은 AI가 숫자를 잘못 읽기 쉬워, AI에게 보낼 사본만 확대한다(원본은 그대로 보존).
 * 외부 요청을 모두 막은 빈 페이지에서 처리한다. 실패하면 원본을 그대로 보낸다.
 */
export async function enlargeForAi(context, file) {
  const scale = Math.min(3, 1100 / Math.min(file.width, file.height));
  if (scale <= 1.05) return null;
  const page = await context.newPage();
  try {
    await page.route("**/*", route => route.abort());
    const [width, height] = [Math.round(file.width * scale), Math.round(file.height * scale)];
    await page.setViewportSize({ width: Math.min(width, 2048), height: Math.min(height, 2048) });
    await page.setContent(`<!doctype html><body style="margin:0"><img id="i" style="display:block;width:${width}px;height:${height}px" src="data:${file.type};base64,${file.raw.toString("base64")}"></body>`);
    await page.locator("#i").evaluate(img => img.decode());
    return await page.locator("#i").screenshot({ type: "png" });
  } catch { return null; }
  finally { await page.close().catch(() => {}); }
}

/** 찾은 그림의 실제 파일을 모은다. 같은 그림은 한 번만 남긴다.
 * 못 가져온 그림 수(2026-12-28, 친구 점검표 R-06): 받지 못했거나·받다 오류·너무 큰 그림은 files.missed로 센다(그림 형식이 아닌 것·같은 그림은 빼고).
 * 화면이 "그림 n개를 가져오지 못함"을 알려, 그림이 없던 기사와 구별한다. */
export async function collectArticleImages(found, responses, check = assertPublicUrl) {
  const files = [];
  files.missed = 0;
  const seen = new Set();
  for (const item of found) {
    if (files.length >= IMAGE_LIMITS.count) break;
    const response = responses.get(item.src);
    if (!response?.ok()) { files.missed++; continue; }
    try {
      await check(response.url());
      const raw = await response.body();
      const type = imageType(raw);
      if (!type) continue;
      if (raw.length > IMAGE_LIMITS.bytes) { files.missed++; continue; }
      const sha256 = createHash("sha256").update(raw).digest("hex");
      if (seen.has(sha256)) continue;
      seen.add(sha256);
      files.push({ index: files.length, offset: item.offset, width: item.width, height: item.height,
        caption: item.caption, alt: item.alt, type, sha256, raw });
    } catch { files.missed++; /* 이 그림만 건너뛴다. 기사 검토는 계속한다. */ }
  }
  return files;
}
