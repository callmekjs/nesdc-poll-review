// 검토 기록 저장 공간 아끼기(2026-11-29, Railway /data가 가득 차 "ENOSPC: no space left on device").
// 예전에는 검토 1건마다 PDF 3개 원본(약 2MB)과 PDF에서 뽑은 글자·표 전체(약 2.5MB)를 통째로 다시 저장했다.
// 같은 PDF로 여러 번 검토하면 같은 내용이 계속 쌓였다.
//  - 파일(PDF·그림): 내용의 지문(sha256)으로 blobs/에 한 부만 두고, 검토 폴더에는 그 파일의 하드링크(같은 내용을 가리키는
//    또 하나의 이름, 공간을 더 쓰지 않음)를 둔다. 읽는 쪽 코드는 그대로다. 하드링크를 못 쓰면 예전처럼 복사한다.
//  - PDF 추출 결과(result.pdfs): pdf_extracts 표에 내용 지문으로 한 부만 두고, 검토 결과에는 pdfsRef(지문)만 적는다.
//    읽을 때 다시 붙이므로 화면·의견·꾸러미가 받는 내용은 예전과 같다.
//  - compact(): 이미 쌓인 기록의 중복을 위 방식으로 합친다. 기록은 하나도 지우지 않는다.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";

const sha256 = data => createHash("sha256").update(data).digest("hex");
const REVIEW_DIR = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pause = () => new Promise(resolve => setImmediate(resolve));

export function createStore({ db, dataDir }) {
  const blobDir = join(dataDir, "blobs");
  db.exec("CREATE TABLE IF NOT EXISTS pdf_extracts (hash TEXT PRIMARY KEY, json TEXT NOT NULL)");
  const putExtract = db.prepare("INSERT OR IGNORE INTO pdf_extracts (hash, json) VALUES (?, ?)");
  const getExtract = db.prepare("SELECT json FROM pdf_extracts WHERE hash=?");

  /** 저장용 글: pdfs는 pdf_extracts에 한 부만 넣고 지문만 남긴다. */
  function packResult(result) {
    if (!result || result.pdfs === undefined) return JSON.stringify(result);
    const { pdfs, ...rest } = result;
    const json = JSON.stringify(pdfs);
    const hash = sha256(json);
    putExtract.run(hash, json);
    return JSON.stringify({ ...rest, pdfsRef: hash });
  }

  /** 저장된 글을 예전 모양으로 되돌린다. withPdfs=false면 무거운 pdfs를 붙이지 않는다(정확도 집계 등). */
  function readResult(json, { withPdfs = true } = {}) {
    const result = JSON.parse(json);
    if (result?.pdfsRef === undefined) return result;
    const { pdfsRef, ...rest } = result;
    if (!withPdfs) return rest;
    const row = getExtract.get(pdfsRef);
    if (!row) throw new Error(`PDF 추출 기록(${pdfsRef.slice(0, 12)})을 찾지 못했습니다.`);
    return { ...rest, pdfs: JSON.parse(row.json) };
  }

  async function ensureBlob(raw, hash) {
    const blob = join(blobDir, hash);
    if (existsSync(blob)) return blob;
    await mkdir(blobDir, { recursive: true });
    const temp = `${blob}.${randomUUID()}.tmp`;
    await writeFile(temp, raw);
    await rename(temp, blob).catch(async error => { await rm(temp, { force: true }); if (!existsSync(blob)) throw error; });
    return blob;
  }

  /** 검토 폴더에 파일을 둔다: 같은 내용이 이미 있으면 공간을 더 쓰지 않는다. */
  async function saveFile(target, raw) {
    try {
      await link(await ensureBlob(raw, sha256(raw)), target);
    } catch (error) {
      if (error.code === "EEXIST") throw error;
      await writeFile(target, raw);
    }
  }

  /**
   * 이미 쌓인 기록 정리. 1) 검토 폴더의 파일 중 같은 내용을 한 부로 합친다(하드링크). 2) 검토 결과의 pdfs를 pdf_extracts로 옮긴다.
   * 파일을 먼저 합쳐 디스크를 비운 뒤 DB를 옮긴다(디스크가 꽉 찬 상태에서도 시작할 수 있게). 방금 만든 폴더(1분 이내)는 건드리지 않는다.
   */
  async function compact({ log = () => {} } = {}) {
    const stats = { files: 0, linked: 0, freedBytes: 0, rows: 0, movedRows: 0, rowErrors: 0 };
    try { await compactFiles(stats); }
    catch (error) { log(`[storage] 파일 정리 중단: ${error.message}`); }
    log(`[storage] 파일 정리: ${stats.files}개 확인, ${stats.linked}개 중복 합침, ${Math.round(stats.freedBytes / 1e6)}MB 비움`);
    const ids = db.prepare("SELECT id FROM reviews WHERE instr(result_json, '\"pdfsRef\"') = 0").all().map(row => row.id);
    const read = db.prepare("SELECT result_json FROM reviews WHERE id=?");
    const write = db.prepare("UPDATE reviews SET result_json=? WHERE id=?");
    for (const id of ids) {
      stats.rows++;
      try {
        const result = JSON.parse(read.get(id).result_json);
        if (result?.pdfs === undefined) continue;
        const { pdfs, ...rest } = result;
        const json = JSON.stringify(pdfs);
        const hash = sha256(json);
        // 같은 작업 안에서 먼저 줄인 기록 자리를 추출 결과 저장에 다시 쓰도록, 기록을 먼저 바꾸고 추출 결과를 넣는다.
        db.exec("BEGIN");
        try { write.run(JSON.stringify({ ...rest, pdfsRef: hash }), id); putExtract.run(hash, json); db.exec("COMMIT"); stats.movedRows++; }
        catch (error) { db.exec("ROLLBACK"); throw error; }
      } catch (error) {
        stats.rowErrors++;
        log(`[storage] 기록 ${id} 정리 실패: ${error.message}`);
        if (/full|ENOSPC|disk/i.test(error.message)) break;
      }
      await pause();
    }
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* 다음에 자동으로 정리된다 */ }
    log(`[storage] 기록 정리: ${stats.rows}건 중 ${stats.movedRows}건 PDF 추출 결과를 한 부로 합침${stats.rowErrors ? `, 실패 ${stats.rowErrors}건` : ""}`);
    // 기록 파일 안의 빈 자리를 실제로 돌려준다(로컬 사본 151MB → 27MB). 새 사본을 만드는 작업이라, 남은 공간이
    // 쓰는 자리의 3배보다 넉넉할 때만 한다. 몇 초 동안 다른 요청이 기다릴 수 있어 정리한 기록이 있을 때만 한다.
    if (stats.movedRows) {
      try {
        const page = db.prepare("PRAGMA page_size").get().page_size;
        const pages = db.prepare("PRAGMA page_count").get().page_count;
        const free = db.prepare("PRAGMA freelist_count").get().freelist_count;
        const disk = await statfs(dataDir);
        const usedBytes = (pages - free) * page, availBytes = disk.bavail * disk.bsize;
        if (free * page > 20e6 && availBytes > usedBytes * 3) {
          db.exec("VACUUM"); db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
          stats.vacuumedBytes = free * page;
          log(`[storage] 기록 파일 압축: ${Math.round(stats.vacuumedBytes / 1e6)}MB 비움`);
        } else if (free * page > 20e6) log(`[storage] 기록 파일 압축은 남은 공간이 부족해 다음 시작 때 다시 시도`);
      } catch (error) { log(`[storage] 기록 파일 압축 실패: ${error.message}`); }
    }
    return stats;
  }

  async function compactFiles(stats) {
    // 디스크가 꽉 차면 새 폴더(blobs)조차 못 만든다. 그래서 먼저 검토 폴더끼리 같은 내용을 첫 사본에 연결해 공간을 비우고,
    // 그다음에 보관함을 만들어 첫 사본들을 연결한다(연결은 공간을 거의 쓰지 않는다).
    const first = new Map();   // 내용 지문 → 첫 사본 경로(보관함에 이미 있으면 그 파일)
    for (const name of await readdir(dataDir)) {
      if (!REVIEW_DIR.test(name)) continue;
      const dir = join(dataDir, name);
      const dirInfo = await stat(dir).catch(() => null);
      if (!dirInfo?.isDirectory() || Date.now() - dirInfo.mtimeMs < 60_000) continue;
      for (const file of await readdir(dir)) {
        const path = join(dir, file);
        const info = await stat(path).catch(() => null);
        if (!info?.isFile() || info.nlink > 1 || file.endsWith(".tmp")) continue;
        stats.files++;
        const raw = await readFile(path);
        const hash = sha256(raw);
        let source = first.get(hash);
        if (!source && existsSync(join(blobDir, hash))) source = join(blobDir, hash);
        const sourceInfo = source && await stat(source).catch(() => null);
        if (!sourceInfo || sourceInfo.size !== raw.length) { first.set(hash, path); continue; }   // 첫 사본은 그대로 둔다
        if (!first.has(hash)) first.set(hash, source);
        const temp = `${path}.${randomUUID()}.tmp`;
        await link(source, temp);
        await rename(temp, path);                                      // 중복 사본을 첫 사본 연결로 바꿔 공간을 비운다
        stats.linked++; stats.freedBytes += info.size;
      }
      await pause();
    }
    await mkdir(blobDir, { recursive: true });
    for (const [hash, path] of first) {
      const blob = join(blobDir, hash);
      if (path !== blob && !existsSync(blob)) await link(path, blob).catch(error => { if (error.code !== "EEXIST") throw error; });
    }
  }

  return { packResult, readResult, saveFile, compact };
}
