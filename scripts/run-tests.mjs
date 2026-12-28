// 시험 실행기(2026-12-28, 친구 점검표 R-03·장기 유지보수).
// 전에는 package.json에 시험 100개를 손으로 적어 두어, 새 시험을 목록에 빠뜨리면 아무도 모르게 돌지 않았다.
// 이제 test/ 폴더의 *.test.mjs를 모두 찾아 하나씩 따로 돌린다(한 시험이 남긴 설정이 다른 시험에 새지 않게 프로세스를 나눔).
//   npm test                    전부
//   npm test -- numbers aiconfirm   이름에 낱말이 들어간 시험만
// 실패해도 끝까지 돌리고 마지막에 실패한 시험 이름을 모아 보여 준다. 하나라도 실패하면 종료 코드 1(자동 시험 CI가 빨간불).
import { readdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const filters = process.argv.slice(2);
const files = readdirSync(join(root, "test")).filter(f => f.endsWith(".test.mjs")).sort()
  .filter(f => !filters.length || filters.some(word => f.includes(word)));
if (!files.length) { console.error("돌릴 시험이 없습니다."); process.exit(1); }

const run = file => new Promise(resolve => {
  const started = Date.now();
  let output = "";
  const child = spawn(process.execPath, [join("test", file)], { cwd: root, env: process.env });
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  // 시험 하나가 멈추면(네트워크 기다림 등) 전체가 끝나지 않으므로 한도(기본 5분, NESDC_TEST_TIMEOUT_MS)를 넘으면 끊고 실패로 센다.
  const limit = Number(process.env.NESDC_TEST_TIMEOUT_MS) || 300_000;
  const timer = setTimeout(() => { output += `\n시간 한도(${limit / 1000}초)를 넘어 끊었습니다.`; child.kill(); }, limit);
  child.on("close", code => { clearTimeout(timer); resolve({ file, code: code ?? 1, output, seconds: (Date.now() - started) / 1000 }); });
});

const failed = [];
const started = Date.now();
for (const file of files) {
  const result = await run(file);
  if (result.code === 0 && !/시간 한도/.test(result.output)) console.log(`통과  ${file} (${result.seconds.toFixed(1)}초)`);
  else { failed.push(result); console.log(`실패  ${file} (종료 코드 ${result.code})\n${result.output.trim().split("\n").slice(-30).join("\n")}\n`); }
}
const total = ((Date.now() - started) / 1000).toFixed(0);
if (failed.length) {
  console.log(`\n시험 ${files.length}개 중 ${failed.length}개 실패 (${total}초): ${failed.map(f => f.file).join(", ")}`);
  process.exit(1);
}
console.log(`\n시험 ${files.length}개 모두 통과 (${total}초)`);
