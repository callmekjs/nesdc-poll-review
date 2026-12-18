// 7일 지난 검토 자료 자동 정리(2026-12-16 담당자 결정: Railway 저장 공간이 가득 차 "ENOSPC"로 검토가 실패).
// 지우는 것: 7일 지난 검토의 PDF·기사 그림(검토 폴더), 자세한 판정 결과(기사 본문·판정 목록), 더 이상 쓰지 않는 PDF 읽기 결과,
//            7일 동안 쓰지 않은 PDF 읽기 임시 사본(extract-cache).
// 남기는 것: 등록번호·기사 주소·제목·날짜·검토 종류·빨강/회색/초록/연보라 개수(자동 모드 '이미 검토한 기사 건너뛰기'가 그대로 됨).
// 지우지 않는 검토: 담당자 의견(notes)·판정 수정(feedback)이 달렸거나 '확인 완료'(completed_at) 표시한 검토, 그리고 그 검토와 묶인 조사 탭.
// 지운 자료는 되살릴 수 없다. 끄려면 NESDC_RETAIN_DAYS=0.
import { readdir, rm, stat, statfs, unlink } from "node:fs/promises";
import { join } from "node:path";

const REVIEW_DIR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 목록·묶음 표시에 쓰는 개수(화면 statusOf와 같은 셈 + 연보라). */
export function countsOf(findings = []) {
  const f = findings.filter(x => x.article);
  const n = s => f.filter(x => x.status === s).length;
  return { red: n("수치 불일치") + n("내용 불일치") + n("누락 의심"), gray: n("추가 확인 필요"), green: n("충족·일치"),
    purple: f.filter(x => !["수치 불일치", "내용 불일치", "누락 의심", "추가 확인 필요", "충족·일치"].includes(x.status)).length };
}

/** 정리한 뒤 남기는 요약 기록. */
export function prunedResult(result, at) {
  const article = result.article || {};
  return {
    id: result.id, kind: result.kind, created_at: result.created_at, registration_number: result.registration_number,
    article: { url: article.url || null, title: article.title || "", source: article.source || null },
    ai: { state: "pruned", reason: "pruned", model: result.ai?.model || null, suggestions: [] },
    ...(result.group ? { group: result.group } : {}),
    findings: [],
    pruned: { at, counts: countsOf(result.findings || []) },
  };
}

/**
 * 7일 지난 검토 자료를 정리한다.
 * @param {{db, dataDir:string, days?:number, now?:number, log?:(s:string)=>void}} options
 */
export async function pruneOldReviews({ db, dataDir, days = 7, imageDays = 0, now = Date.now(), log = () => {} }) {
  const stats = { reviews: 0, kept: 0, dirs: 0, blobs: 0, extracts: 0, cacheFiles: 0, images: 0, freedBytes: 0 };
  if (!(days > 0)) return stats;
  const cutoff = new Date(now - days * 86400_000).toISOString();
  const at = new Date(now).toISOString();
  const has = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some(r => r.name === column);
  // 지키는 검토: 의견·판정 수정·확인 완료
  const keep = new Set([
    ...(has("notes", "review_id") ? db.prepare("SELECT DISTINCT review_id AS id FROM notes").all().map(r => r.id) : []),
    ...(has("feedback", "review_id") ? db.prepare("SELECT DISTINCT review_id AS id FROM feedback").all().map(r => r.id) : []),
    ...(has("reviews", "completed_at") ? db.prepare("SELECT id FROM reviews WHERE completed_at IS NOT NULL").all().map(r => r.id) : []),
  ]);
  const cacheDir = join(dataDir, "extract-cache");
  const rows = db.prepare("SELECT id, result_json FROM reviews WHERE created_at < ? AND result_json NOT LIKE '%\"pruned\":{%'").all(cutoff);
  const sizeOf = async path => { try { const s = await stat(path); return s.nlink > 1 ? 0 : s.size; } catch { return 0; } };
  // 1단계: 파일부터 지운다. 저장 공간이 꽉 차면 기록(DB) 쓰기도 실패하므로(2026-12-16 배포 직후 502) 먼저 공간을 만든다.
  const targets = [];
  for (const row of rows) {
    let result;
    try { result = JSON.parse(row.result_json); } catch { continue; }
    const members = result.group?.members?.map(m => m.id) || [row.id];
    if (members.some(id => keep.has(id))) { stats.kept++; continue; }
    targets.push({ id: row.id, result });
    const dir = join(dataDir, row.id);
    if (REVIEW_DIR.test(row.id)) {
      try {
        for (const name of await readdir(dir)) stats.freedBytes += await sizeOf(join(dir, name));
        await rm(dir, { recursive: true, force: true });
        stats.dirs++;
      } catch { /* 폴더가 없으면 그냥 넘어간다 */ }
    }
  }
  // 기사 그림만 먼저 지우기(2026-12-18 담당자 결정): 저장 공간을 가장 많이 쓰는 기사 그림(검토 1건에 평균 0.3MB)은 imageDays일 지나면
  // 지운다. 판정 결과·PDF는 days일까지 그대로 둔다. 의견·판정 수정·확인 완료 검토의 그림은 남긴다(의견 꾸러미에 필요).
  if (imageDays > 0 && imageDays < days) {
    const imageCutoff = new Date(now - imageDays * 86400_000).toISOString();
    for (const row of db.prepare("SELECT id FROM reviews WHERE created_at < ? AND created_at >= ?").all(imageCutoff, cutoff)) {
      if (keep.has(row.id) || !REVIEW_DIR.test(row.id)) continue;
      const dir = join(dataDir, row.id);
      for (const name of await readdir(dir).catch(() => [])) {
        if (!/^image-\d+$/.test(name)) continue;
        stats.freedBytes += await sizeOf(join(dir, name));
        await unlink(join(dir, name)).catch(() => {});
        stats.images++;
      }
    }
  }
  // 어느 검토 폴더에도 연결되지 않은 보관 파일(blobs/)은 지운다. 방금 만든 파일은 곧 연결될 수 있어 한 시간 지난 것만.
  const blobDir = join(dataDir, "blobs");
  try {
    for (const name of await readdir(blobDir)) {
      const path = join(blobDir, name);
      const s = await stat(path).catch(() => null);
      if (!s?.isFile() || s.nlink > 1 || now - s.mtimeMs < 3600_000) continue;
      await unlink(path).catch(() => {});
      stats.blobs++; stats.freedBytes += s.size;
    }
  } catch { /* 보관함이 없으면 넘어간다 */ }
  // 공간이 거의 없으면(30MB 미만) PDF 읽기 임시 사본을 모두 지운다(다시 만들 수 있는 사본이라 안전, AI 쪽 읽기 답도 다시 물으면 됨).
  try {
    const disk = await statfs(dataDir);
    if (disk.bavail * disk.bsize < 30e6) {
      for (const name of await readdir(cacheDir).catch(() => [])) {
        const path = join(cacheDir, name);
        const s = await stat(path).catch(() => null);
        if (!s?.isFile()) continue;
        await unlink(path).catch(() => {});
        stats.cacheFiles++; stats.freedBytes += s.size;
      }
      log("[retention] 남은 공간이 30MB 미만이라 PDF 읽기 임시 사본을 모두 지웠습니다.");
    }
  } catch { /* 넘어간다 */ }
  // 2단계: 기록(DB)에 요약만 남긴다. 실패해도 다음 정리 때 다시 한다.
  const write = db.prepare("UPDATE reviews SET result_json=? WHERE id=?");
  for (const { id, result } of targets) {
    try { write.run(JSON.stringify(prunedResult({ ...result, id }, at)), id); stats.reviews++; }
    catch (error) { log(`[retention] 기록 ${id} 요약 저장 실패: ${error.message}`); if (/full|ENOSPC|disk/i.test(error.message)) break; }
  }
  // 어느 기록도 가리키지 않는 PDF 읽기 결과는 지운다.
  try {
    const info = db.prepare(`DELETE FROM pdf_extracts WHERE hash NOT IN
      (SELECT json_extract(result_json, '$.pdfsRef') FROM reviews WHERE json_extract(result_json, '$.pdfsRef') IS NOT NULL)`).run();
    stats.extracts = Number(info.changes || 0);
  } catch (error) { log(`[retention] PDF 읽기 결과 정리 실패: ${error.message}`); }
  // PDF 읽기 임시 사본: days일 동안 고치지 않은 것(같은 PDF를 다시 올리면 다시 만든다).
  try {
    for (const name of await readdir(cacheDir)) {
      const path = join(cacheDir, name);
      const s = await stat(path).catch(() => null);
      if (!s?.isFile() || now - s.mtimeMs < days * 86400_000) continue;
      await unlink(path).catch(() => {});
      stats.cacheFiles++; stats.freedBytes += s.size;
    }
  } catch { /* 없으면 넘어간다 */ }
  // 기록 파일 안의 빈 자리를 돌려준다(남은 공간이 기록 크기의 2배보다 넉넉할 때만: 새 사본을 만드는 작업).
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const page = db.prepare("PRAGMA page_size").get().page_size;
    const pages = db.prepare("PRAGMA page_count").get().page_count;
    const free = db.prepare("PRAGMA freelist_count").get().freelist_count;
    const disk = await statfs(dataDir);
    if (free * page > 5e6 && disk.bavail * disk.bsize > (pages - free) * page * 2) {
      db.exec("VACUUM"); db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      stats.freedBytes += free * page;
    }
  } catch (error) { log(`[retention] 기록 파일 압축 실패: ${error.message}`); }
  log(`[retention] ${days}일 지난 검토 ${stats.reviews}건 정리(의견·확인 완료로 남긴 ${stats.kept}건), 폴더 ${stats.dirs}·보관 파일 ${stats.blobs}·PDF 읽기 결과 ${stats.extracts}·임시 사본 ${stats.cacheFiles}·기사 그림 ${stats.images}, 약 ${Math.round(stats.freedBytes / 1e6)}MB 비움`);
  return stats;
}
