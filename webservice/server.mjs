// 보도기사 검토 웹서비스 서버 (0단계 기초 프로토타입)
//
// 실행: npm install && npx playwright install chromium && npm start
// 이후 http://localhost:4000 접속
//
// 오프라인 viewer/와는 별개의 트랙이다 — 인터넷 연결과 Node 서버(+Playwright,
// 즉 실제 Chromium 브라우저 바이너리)가 필요하므로 내부망 PC에서는 쓸 수 없다.
import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { checkArticleUrl, DEFAULT_CHECKLISTS } from "./lib/highlight.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;

app.use(express.json({ limit: "5mb" }));
app.use(express.static(join(__dirname, "public")));

app.get("/api/checklists", (req, res) => {
  res.json(DEFAULT_CHECKLISTS);
});

app.post("/api/check", async (req, res) => {
  const { url, kind, wirelessPercentage, tableValues } = req.body || {};

  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: "url은 http:// 또는 https://로 시작하는 문자열이어야 합니다." });
  }
  if (kind && kind !== "initial" && kind !== "citation") {
    return res.status(400).json({ error: "kind는 'initial' 또는 'citation'이어야 합니다." });
  }
  if (tableValues && !Array.isArray(tableValues)) {
    return res.status(400).json({ error: "tableValues는 배열이어야 합니다." });
  }

  try {
    const result = await checkArticleUrl({
      url,
      kind: kind || "initial",
      wirelessPercentage: typeof wirelessPercentage === "number" ? wirelessPercentage : undefined,
      tableValues: tableValues || [],
    });
    res.json(result);
  } catch (err) {
    console.error("[check] 실패:", err);
    res.status(500).json({ error: "기사 페이지를 열거나 분석하는 중 오류가 발생했습니다: " + err.message });
  }
});

app.listen(PORT, () => {
  console.log(`보도기사 검토 웹서비스 실행 중: http://localhost:${PORT}`);
});
