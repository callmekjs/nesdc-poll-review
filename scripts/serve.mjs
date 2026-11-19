// 개발/시험용 초소형 정적 파일 서버 (의존성 없음, Node 내장 모듈만 사용).
// 실사용(내부망 PC)에서는 서버 없이 viewer/index.html을 더블클릭해서 열면 된다.
// 이 서버는 브라우저로 동작을 확인(테스트)할 때만 쓴다.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL("..", import.meta.url));
const PORT = process.env.PORT ? Number(process.env.PORT) : 5500;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(req.url.split("?")[0]);
    let filePath = normalize(join(__dirname, urlPath));
    if (!filePath.startsWith(normalize(__dirname))) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (urlPath === "/" || urlPath === "") {
      filePath = join(__dirname, "viewer", "index.html");
    }
    const data = await readFile(filePath);
    const ext = extname(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  } catch (err) {
    res.writeHead(404);
    res.end("Not found: " + err.message);
  }
});

server.listen(PORT, () => {
  console.log(`정적 파일 서버 실행 중: http://localhost:${PORT}`);
});
