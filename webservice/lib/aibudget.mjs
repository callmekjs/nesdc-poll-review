// AI 비용 장부와 하루 상한(2026-12-28, 친구 점검표 C-01·C-06·C-07).
// 검토가 끝날 때마다 결과에 남은 토큰 사용량(usage)을 기능·모델별로 더해 하루 장부에 적는다.
// 오늘 쓴 추정 금액이 하루 상한(NESDC_AI_DAILY_LIMIT_USD, 기본 10달러)에 닿으면 새 검토는 규칙만 검토로 돌리고
// 화면에 알린다. 규칙 판정(빨강 포함)은 그대로이고 AI 초록만 빠진다. 0이면 상한 없음.
// 금액은 추정이다: OpenAI 공식 가격표(2026-12-28 확인, 1백만 토큰당 달러, 표준 요금)로 계산한다. 실제 청구서와 다를 수 있다.
// 동시에 돌던 검토는 상한을 넘긴 뒤에도 끝까지 돈다(그래서 상한을 조금 넘을 수 있다).
import { readFileSync } from "node:fs";
import { writeFile, rename } from "node:fs/promises";

export const PRICING_VERSION = "2026-12-28";
// [보낸 글, 할인된 앞부분, 받은 답] 1백만 토큰당 달러
export const PRICES = {
  "gpt-5.4-nano": [0.20, 0.02, 1.25],
  "gpt-5.4-mini": [0.75, 0.075, 4.50],
  "gpt-5.4": [2.50, 0.25, 15.00],
  "gpt-5.5": [5.00, 0.50, 30.00],
};
const UNKNOWN_PRICE = PRICES["gpt-5.4"]; // 모르는 모델은 넉넉히(비싸게) 센다
export const WEB_SEARCH_USD = 0.01; // 웹 검색 1번(1,000번에 10달러)

/** 토큰 사용량 하나의 추정 금액(달러). cached는 prompt 안에 포함된 수라 빼고 센다. */
export function usageUsd(usage, model) {
  const [input, cachedPrice, output] = PRICES[model] || UNKNOWN_PRICE;
  const prompt = usage?.prompt || 0, cached = Math.min(usage?.cached || 0, prompt), completion = usage?.completion || 0;
  return ((prompt - cached) * input + cached * cachedPrice + completion * output) / 1e6;
}

/** 검토 결과의 ai 묶음에서 기능별 사용량을 모은다. [{ step, model, prompt, completion, cached, searches, usd }] */
export function aiCostItems(ai, fallbackModel = null, rootStep = "evidence") {
  const items = [];
  const walk = (node, step, model) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(child => walk(child, step, model)); return; }
    const here = typeof node.model === "string" ? node.model : model;
    const usage = node.usage && typeof node.usage === "object" && !Array.isArray(node.usage) ? node.usage : null;
    const searches = Number.isFinite(node.searches) ? node.searches : 0;
    if ((usage && (usage.prompt || usage.completion)) || searches) {
      const item = { step, model: here || "unknown", prompt: usage?.prompt || 0, completion: usage?.completion || 0, cached: usage?.cached || 0, searches };
      item.usd = usageUsd(item, item.model) + searches * WEB_SEARCH_USD;
      items.push(item);
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "usage" || key === "suggestions" || key === "items" || key === "findings") continue;
      if (child && typeof child === "object") walk(child, step === "evidence" ? key : `${step}.${key}`, here);
    }
  };
  walk(ai, rootStep, fallbackModel || ai?.model || null);
  return items;
}

const koreaDay = (now = Date.now()) => new Date(now + 9 * 3600_000).toISOString().slice(0, 10);

/** 하루 장부. 파일 하나(JSON)에 최근 60일을 남긴다. */
export function createAiLedger(file, { limitUsd = Number(process.env.NESDC_AI_DAILY_LIMIT_USD ?? 10), now = () => Date.now() } = {}) {
  let book = { days: {} };
  try { book = JSON.parse(readFileSync(file, "utf8")); if (!book?.days) book = { days: {} }; } catch { /* 처음이거나 깨졌으면 새로 */ }
  let writing = Promise.resolve();
  const save = () => {
    const days = Object.keys(book.days).sort();
    for (const day of days.slice(0, Math.max(0, days.length - 60))) delete book.days[day];
    const text = JSON.stringify(book);
    writing = writing.then(async () => { await writeFile(`${file}.tmp`, text); await rename(`${file}.tmp`, file); })
      .catch(error => console.error("[ai-ledger]", error.message));
    return writing;
  };
  const limit = Number.isFinite(limitUsd) && limitUsd > 0 ? limitUsd : 0;
  return {
    limitUsd: limit,
    /** 검토 하나가 쓴 AI 사용량을 적는다. kind: review(검토)·ai_button(AI 확인 단추)·auto_search(자동 모드 기사 찾기) */
    record(items, kind = "review") {
      if (!items?.length) return 0;
      const day = koreaDay(now());
      const today = book.days[day] ||= { usd: 0, reviews: 0, steps: {} };
      let usd = 0;
      for (const item of items) {
        const key = `${item.step}|${item.model}`;
        const row = today.steps[key] ||= { calls: 0, prompt: 0, cached: 0, completion: 0, searches: 0, usd: 0 };
        row.calls++; row.prompt += item.prompt; row.cached += item.cached; row.completion += item.completion;
        row.searches += item.searches || 0; row.usd += item.usd; usd += item.usd;
      }
      today.usd += usd;
      if (kind !== "auto_search" && kind !== "election") today.reviews++; // 선거 문항 판단(election)은 검토 건수에 넣지 않음
      today.pricing = PRICING_VERSION;
      save();
      return usd;
    },
    spentToday: () => book.days[koreaDay(now())]?.usd || 0,
    /** 상한에 닿았으면 { limitUsd, spentUsd }, 아니면 null */
    overLimit() {
      const spent = this.spentToday();
      return limit && spent >= limit ? { limitUsd: limit, spentUsd: Math.round(spent * 100) / 100 } : null;
    },
    report: (days = 14) => {
      const keys = Object.keys(book.days).sort().slice(-days);
      return { limitUsd: limit, pricing: PRICING_VERSION, today: koreaDay(now()), days: Object.fromEntries(keys.map(day => [day, book.days[day]])) };
    },
    flush: () => writing,
  };
}
