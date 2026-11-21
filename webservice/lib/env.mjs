// webservice/.env 파일이 있으면 읽어 환경 변수로 등록한다(이미 설정된 환경 변수가 우선).
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
try { process.loadEnvFile(join(dirname(fileURLToPath(import.meta.url)), "..", ".env")); }
catch (error) { if (error.code !== "ENOENT") console.warn(".env 읽기 실패:", error.message); }
