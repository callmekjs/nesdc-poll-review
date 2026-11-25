// 담당자 의견 꾸러미 풀기(2026-11-25).
// 검토 화면의 "새 의견 내려받기"로 받은 feedback-*.zip 을 feedback-inbox/ 에 넣고 실행한다:
//   node scripts/feedback-inbox.mjs        → 아직 안 푼 zip을 풀고 의견목록.md 를 보여 준다
//   node scripts/feedback-inbox.mjs --all  → 이미 푼 꾸러미의 의견목록까지 모두 보여 준다
// 풀린 폴더: feedback-inbox/<zip 이름>/의견목록.md, 사례_<등록번호>_<id>/review.json·notes.json·PDF …
import { readdir, readFile, writeFile, mkdir, stat, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readZip } from "../webservice/lib/zip.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const inbox = process.env.FEEDBACK_INBOX || join(root, "feedback-inbox");
const showAll = process.argv.includes("--all");
const onlyZip = process.argv.find(arg => arg.startsWith("--zip="))?.slice(6);
await mkdir(inbox, { recursive: true });

const exists = path => stat(path).then(() => true, () => false);
const zips = (await readdir(inbox)).filter(name => name.toLowerCase().endsWith(".zip") && (!onlyZip || name === onlyZip)).sort();
if (!zips.length) { console.log(`꾸러미가 없습니다. 내려받은 zip 파일을 ${inbox} 에 넣어 주세요.`); process.exit(0); }

for (const zip of zips) {
  const target = join(inbox, zip.replace(/\.zip$/i, ""));
  const complete = join(target, ".unpacked");
  const fresh = !(await exists(complete));
  if (fresh) {
    const entries = readZip(await readFile(join(inbox, zip))).map(({ name, data }) => {
      const out = resolve(target, name);
      if (!out.startsWith(resolve(target) + sep) || out === resolve(complete)) throw new Error(zip + ": 폴더 밖 또는 예약된 이름입니다 (" + name + ")");
      return { out, data };
    });
    if (!entries.some(({ out }) => out === resolve(target, "의견목록.md"))) throw new Error(zip + ": 의견목록.md가 없습니다.");
    for (const { out, data } of entries) {
      const previous = await readFile(out).catch(error => { if (error.code !== "ENOENT") throw error; });
      if (previous?.equals(data)) continue;
      await mkdir(dirname(out), { recursive: true });
      const temporary = out + "." + randomUUID() + ".part";
      await writeFile(temporary, data);
      await rename(temporary, out);
    }
    await writeFile(complete, "");
  }
  if (fresh || showAll) {
    console.log(`\n======== ${zip}${fresh ? " (새로 풀었음)" : ""} → ${target}\n`);
    console.log(await readFile(join(target, "의견목록.md"), "utf8"));
  }
}
if (!showAll) console.log("\n(이미 풀어 둔 꾸러미의 의견까지 다시 보려면 --all)");
