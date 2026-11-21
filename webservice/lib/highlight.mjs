// 보도기사 검토 웹서비스 핵심 로직 (0단계 기초 프로토타입)
//
// 실제 기사 URL을 받아 Playwright(헤드리스 브라우저)로 열고,
//   1) 본문 텍스트를 추출해 engine/rules.mjs의 RULE-101(법정 기재사항)·
//      RULE-102(수치 교차검증)를 돌리고,
//   2) 찾은 항목 위치에 빨간 네모 + 번호 배지를 실제 페이지 위에 그려서
//      전체 페이지 스크린샷으로 캡처한다.
//
// 오프라인 뷰어(viewer/)와 달리 이건 인터넷 연결과 Node 서버가 필요한
// "웹서비스" 트랙이다 — 공공기관 내부망 PC용이 아니라, 인터넷이 되는
// 환경(모니터링 요원의 업무 PC 등)에서 돌리는 걸 전제로 한다.
import { launchBrowser } from "./browser.mjs";
import { guardedGoto } from "./urlguard.mjs";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { NOISE_SELECTORS, readArticleInPage } from "./articletext.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const engineUrl = pathToFileURL(join(__dirname, "..", "..", "engine", "rules.mjs")).href;
const {
  DEFAULT_CHECKLISTS,
  Classification,
  checkArticleChecklist,
  crossVerifyArticleNumbers,
} = await import(engineUrl);

export { DEFAULT_CHECKLISTS };

// 페이지 안에서 실행될 함수 — article.js의 콘솔 데모와 동일한 TreeWalker 방식.
// (Playwright의 page.evaluate로 브라우저 컨텍스트에 그대로 주입된다.)
// checklistItems: 법정 기재사항 12/5개 위치 표시용(번호 배지, #1~#N)
// numberItems: 기사 수치 ↔ 결과표 대조에서 "±4 이상 차이"로 확정된 것만 빨간 네모(⚠ 배지)로 표시
function browserSideHighlight({ checklistItems, numberItems }) {
  document.querySelectorAll(".claude-redbox, .claude-badge, .claude-legend").forEach((el) => el.remove());

  const root = document.querySelector("article") || document.body;

  function findRangeOccurrence(root, searchStr, occurrence) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    let count = 0;
    while ((node = walker.nextNode())) {
      let fromIdx = 0;
      while (true) {
        const idx = node.nodeValue.indexOf(searchStr, fromIdx);
        if (idx === -1) break;
        count += 1;
        if (count === occurrence) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + searchStr.length);
          return range;
        }
        fromIdx = idx + searchStr.length;
      }
    }
    return null;
  }

  function drawBox(rect, { badgeText, color }) {
    const box = document.createElement("div");
    box.className = "claude-redbox";
    box.style.cssText = `position:absolute; left:${rect.left + window.scrollX - 3}px; top:${rect.top + window.scrollY - 3}px; width:${rect.width + 6}px; height:${rect.height + 6}px; border:2.5px solid ${color}; border-radius:3px; z-index:99999; pointer-events:none; box-shadow:0 0 0 1px rgba(255,255,255,0.6);`;
    document.body.appendChild(box);
    const badge = document.createElement("div");
    badge.className = "claude-badge";
    badge.textContent = badgeText;
    badge.style.cssText = `position:absolute; left:${rect.left + window.scrollX - 3}px; top:${rect.top + window.scrollY - 22}px; background:${color}; color:white; font:bold 12px sans-serif; padding:1px 5px; border-radius:3px; z-index:100000; pointer-events:none; white-space:nowrap;`;
    document.body.appendChild(badge);
  }

  const results = [];
  for (const m of checklistItems) {
    if (!m.kw) {
      results.push({ num: m.num, label: m.label, status: m.status, note: m.note, found: false });
      continue;
    }
    const range = findRangeOccurrence(root, m.kw, 1);
    if (!range) {
      results.push({ num: m.num, label: m.label, status: m.status, note: m.note, found: false });
      continue;
    }
    const rect = range.getBoundingClientRect();
    drawBox(rect, { badgeText: String(m.num), color: "red" });
    results.push({ num: m.num, label: m.label, status: m.status, note: m.note, found: true, top: rect.top + window.scrollY });
  }

  const numberResults = [];
  for (const nItem of numberItems) {
    const range = findRangeOccurrence(root, nItem.raw, nItem.occurrence);
    if (!range) {
      numberResults.push({ ...nItem, found: false });
      continue;
    }
    const rect = range.getBoundingClientRect();
    drawBox(rect, { badgeText: "⚠", color: "#c0392b" });
    numberResults.push({ ...nItem, found: true, top: rect.top + window.scrollY });
  }

  const legend = document.createElement("div");
  legend.className = "claude-legend";
  legend.style.cssText = `position:absolute; top:10px; right:10px; width:300px; background:white; border:2px solid #333; border-radius:8px; padding:10px; font:12px/1.5 sans-serif; z-index:100001; box-shadow:0 4px 16px rgba(0,0,0,0.3); max-height:95vh; overflow:auto;`;
  let legendHtml = '<div style="font-weight:bold;margin-bottom:6px;">법정 기재사항 점검 (RULE-101)</div>';
  legendHtml += checklistItems
    .map((m) => {
      const r = results.find((x) => x.num === m.num);
      const color = r && r.found ? "green" : m.status === "na" ? "#888" : m.status === "manual" ? "#b36b00" : "red";
      const icon = r && r.found ? "✅ 박스 표시됨" : m.status === "na" ? "⬜ 해당 없음" : m.status === "manual" ? "❓ 검사 불가" : "⚠️ 못 찾음(추가 확인)";
      return `<div style="margin-bottom:5px;"><b style="color:${color};">#${m.num}</b> ${m.label} — <span style="color:${color};">${icon}</span>${m.note ? `<div style="color:#666;font-size:11px;">${m.note}</div>` : ""}</div>`;
    })
    .join("");
  if (numberItems.length > 0) {
    legendHtml += `<div style="font-weight:bold;margin:10px 0 6px;border-top:1px solid #ddd;padding-top:8px;">⚠ 수치 불일치(±4 이상, RULE-102)</div>`;
    legendHtml += numberResults
      .map(
        (r) =>
          `<div style="margin-bottom:5px;"><b style="color:#c0392b;">⚠</b> ${r.found ? "박스 표시됨" : "위치 못 찾음"}<div style="color:#666;font-size:11px;">${r.note}</div></div>`
      )
      .join("");
  }
  legend.innerHTML = legendHtml;
  document.body.appendChild(legend);

  return { checklist: results, numbers: numberResults };
}

/**
 * 기사 URL을 열어 본문을 추출하고, 체크리스트/수치 교차검증을 돌린 뒤,
 * 찾은 위치에 빨간 네모를 그려 전체 페이지 스크린샷(PNG, base64)으로 반환한다.
 *
 * @param {object} opts
 * @param {string} opts.url 기사 URL
 * @param {'initial'|'citation'} [opts.kind='initial']
 * @param {number} [opts.wirelessPercentage] 전화조사 무선 응답비율(%, _1.pdf 참고)
 * @param {Array<{value:number, unit:'%'|'명', context:string}>} [opts.tableValues] 결과표 값(RULE-102용)
 * @param {Array} [opts.checklistItems] 커스텀 체크리스트(기본값은 DEFAULT_CHECKLISTS[kind].items)
 */
export async function checkArticleUrl(opts) {
  const { url, kind = "initial", wirelessPercentage, tableValues = [], checklistItems } = opts;
  const items = checklistItems || DEFAULT_CHECKLISTS[kind].items;

  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await guardedGoto(page, url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(800); // 광고 등 지연 로드 약간 대기

    // 관련기사·저작권·광고 등 본문이 아닌 요소는 지우고 읽는다(lib/articletext.mjs)
    const articleText = await page.evaluate(readArticleInPage, { selectors: ["article"], noise: NOISE_SELECTORS });

    const context = typeof wirelessPercentage === "number" ? { wirelessPercentage } : {};
    const checklistFindings = checkArticleChecklist(articleText, items, { source_file: url }, context);
    const numberFindings = tableValues.length
      ? crossVerifyArticleNumbers(articleText, tableValues, { source_file: url })
      : [];

    // 체크리스트 판정 결과를 브라우저 쪽 하이라이트 함수가 쓸 입력으로 변환
    const checklistHighlightItems = items.map((item, idx) => {
      const f = checklistFindings[idx];
      const kw = f?.evidence?.matched_keyword || null;
      let status = "normal";
      if (item.alwaysManual) status = "manual";
      else if (f?.observed === "해당 없음") status = "na";
      return { num: idx + 1, label: item.label, kw, status, note: f?.explanation };
    });

    // "오류 확인"(±4 이상, 문맥으로 항목까지 확정된 경우)만 화면에 빨간 네모로 표시한다.
    // 같은 숫자 문자열이 본문에 여러 번 나올 수 있어, 몇 번째로 등장하는지(occurrence)도
    // 함께 넘겨 정확한 위치를 짚는다.
    const rawSeenCount = {};
    const numberHighlightItems = [];
    for (const nf of numberFindings) {
      const raw = nf.evidence?.extracted?.raw;
      if (raw === undefined) continue;
      rawSeenCount[raw] = (rawSeenCount[raw] || 0) + 1;
      if (nf.classification === Classification.ERROR_CONFIRMED) {
        numberHighlightItems.push({ raw, occurrence: rawSeenCount[raw], note: nf.explanation });
      }
    }

    const highlightResults = await page.evaluate(browserSideHighlight, {
      checklistItems: checklistHighlightItems,
      numberItems: numberHighlightItems,
    });
    const screenshotBuffer = await page.screenshot({ fullPage: true, type: "png" });

    return {
      url,
      articleTextLength: articleText.length,
      checklistFindings,
      numberFindings,
      highlightResults,
      screenshotBase64: screenshotBuffer.toString("base64"),
    };
  } finally {
    await browser.close();
  }
}
