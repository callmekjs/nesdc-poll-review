// NESDC 검토 → 구글 시트 '공표' 탭 기록용 Apps Script (2026-12-22)
//
// 이 프로그램이 할 수 있는 일은 세 가지뿐입니다.
//   1) check·checkMany : 같은 기사 URL이 이미 C열에 있는지, 그 사이트에 동료들이 쓰는 언론사 이름 찾아보기 (읽기만)
//   2) append : 어느 열이든 글자가 있는 마지막 줄(동료가 쓰는 중인 줄 포함) 바로 아래 빈 줄에 한 줄 추가 (A열은 건드리지 않음, H 등록번호는 2026-12-29부터 씀)
//   3) remove : 방금 이 프로그램이 쓴 줄인데 A열에 '먼저 검토한 사람 이름'이 뜬 경우에만, 담당자가 단추를 눌러 그 줄 하나 지우기
//               지우기 직전에 그 줄의 URL·확인자·A열 이름을 다시 맞춰 보고 하나라도 다르면 지우지 않습니다.
// 다른 사람이 쓴 줄을 고치거나 지우는 기능은 없습니다.
//
// 설치: 시트 메뉴 [확장 프로그램] → [Apps Script] → 이 내용을 붙여넣기 →
//       [프로젝트 설정] → 스크립트 속성에 KEY = (비밀 열쇠) 추가 →
//       [배포] → 새 배포 → 유형 '웹 앱' · 실행 계정 '나' · 액세스 권한 '모든 사용자' → 배포 → 웹 앱 URL 복사

const TAB = "공표";

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return reply({ ok: false, error: "요청을 읽지 못했습니다." }); }
  const key = PropertiesService.getScriptProperties().getProperty("KEY");
  if (!key || body.key !== key) return reply({ ok: false, error: "열쇠가 맞지 않습니다." });
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB);
  if (!sheet) return reply({ ok: false, error: `'${TAB}' 탭을 찾지 못했습니다.` });

  if (body.action === "check") return reply({ ok: true, found: findUrl(sheet, body.url), outlet: outletOf(sheet, body.url) });
  if (body.action === "checkMany") return reply(checkMany(sheet, Array.isArray(body.urls) ? body.urls.slice(0, 200) : []));
  if (body.action !== "append" && body.action !== "remove") return reply({ ok: false, error: "할 수 없는 일입니다." });

  const lock = LockService.getDocumentLock();   // 동료와 같은 순간에 써도 서로 덮어쓰지 않게
  if (!lock.tryLock(20000)) return reply({ ok: false, error: "다른 사람이 쓰는 중입니다. 잠시 뒤 다시 눌러 주세요." });
  try {
    return reply(body.action === "append" ? append(sheet, body.row || {}) : remove(sheet, body));
  } finally { lock.releaseLock(); }
}

function append(sheet, r) {
  const found = findUrl(sheet, r.url);
  if (found) return { ok: false, duplicate: found, error: `이미 ${found.row}번째 줄에 기록된 기사입니다(확인자 ${found.checker || "?"}).` };
  const target = lastDataRow(sheet) + 1;
  const current = sheet.getRange(target, 1, 1, Math.max(10, sheet.getLastColumn())).getDisplayValues()[0]; // 쓸 줄은 모든 열이 비어 있어야 함
  if (current.some(v => String(v).trim() !== "")) return { ok: false, error: "쓸 줄이 비어 있지 않아 멈췄습니다." };
  sheet.getRange(target, 2, 1, 9).setValues([[r.title, r.url, r.checker, r.outlet, r.published, r.processed, r.registration || "", r.codes, r.note]]); // B~J (H 등록번호 포함)
  SpreadsheetApp.flush();
  const already = String(sheet.getRange(target, 1).getDisplayValue() || "").trim(); // A열: 먼저 검토한 사람 이름
  return { ok: true, row: target, already: already || null, registration: true }; // registration: 이 코드가 H열을 쓴다는 표시(옛 코드엔 없음)
}

function remove(sheet, b) {
  const row = Number(b.row);
  if (!Number.isInteger(row) || row < 2 || row > sheet.getLastRow()) return { ok: false, error: "지울 줄 번호가 올바르지 않습니다." };
  const v = sheet.getRange(row, 1, 1, 4).getDisplayValues()[0]; // A 이름, B 제목, C URL, D 확인자
  if (!String(v[0]).trim()) return { ok: false, error: "A열에 이름이 없어 지우지 않았습니다." };
  if (normal(v[2]) !== normal(b.url) || String(v[3]).trim() !== String(b.checker || "").trim() || String(v[1]).trim() !== String(b.title || "").trim())
    return { ok: false, error: "그 줄 내용이 방금 쓴 내용과 달라 지우지 않았습니다. 시트에서 직접 확인해 주세요." };
  sheet.deleteRow(row);
  return { ok: true, removed: row, already: String(v[0]).trim() };
}

// 골든룰(2026-12-22 담당자): 동료가 쓰고 있는 줄이 있으면 반드시 그 아래에 쓴다.
// 그래서 어느 열이든(A~마지막 열) 글자가 하나라도 있는 가장 아래 줄을 찾고, 그 바로 다음 줄에만 쓴다.
function lastDataRow(sheet) {
  const last = sheet.getLastRow();
  if (last < 2) return 1;
  const values = sheet.getRange(1, 1, last, Math.max(10, sheet.getLastColumn())).getDisplayValues();
  for (let i = values.length - 1; i >= 0; i--) if (values[i].some(v => String(v).trim() !== "")) return i + 1;
  return 1;
}

function findUrl(sheet, url) {
  const want = normal(url);
  if (!want) return null;
  const last = sheet.getLastRow();
  if (last < 2) return null;
  const values = sheet.getRange(2, 3, last - 1, 2).getValues(); // C URL, D 확인자
  for (let i = values.length - 1; i >= 0; i--) if (normal(values[i][0]) === want) return { row: i + 2, checker: String(values[i][1] || "") };
  return null;
}
// 대기 목록 여러 건을 한 번에 확인(시트를 한 번만 읽음). 읽기만 함.
function checkMany(sheet, urls) {
  const last = sheet.getLastRow();
  const values = last < 2 ? [] : sheet.getRange(2, 3, last - 1, 3).getValues(); // C URL, D 확인자, E 언론사
  const byUrl = {}, byHost = {};
  values.forEach((v, i) => {
    const key = normal(v[0]);
    if (key) byUrl[key] = { row: i + 2, checker: String(v[1] || "") };
    const host = hostOf(v[0]), name = String(v[2] || "").trim();
    if (host && name) { byHost[host] = byHost[host] || {}; byHost[host][name] = (byHost[host][name] || 0) + 1; }
  });
  const best = host => { const c = byHost[host] || {}; return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || ""; };
  return { ok: true, found: urls.map(u => byUrl[normal(u)] || null), outlets: urls.map(u => best(hostOf(u))) };
}
// 같은 사이트 기사에 동료들이 가장 많이 적은 언론사 이름(예: newsis.com → 뉴시스). 읽기만 함.
function outletOf(sheet, url) {
  const host = hostOf(url);
  const last = sheet.getLastRow();
  if (!host || last < 2) return "";
  const values = sheet.getRange(2, 3, last - 1, 3).getValues(); // C URL, D, E 언론사
  const count = {};
  for (const v of values) if (hostOf(v[0]) === host && String(v[2]).trim()) count[String(v[2]).trim()] = (count[String(v[2]).trim()] || 0) + 1;
  return Object.keys(count).sort((a, b) => count[b] - count[a])[0] || "";
}
function hostOf(url) { const m = String(url || "").trim().match(/^https?:\/\/([^/?#]+)/i); return m ? m[1].toLowerCase().replace(/^(?:www|m|mobile)\./, "") : ""; }
// 같은 기사 주소 비교: http/https, www.·m.(모바일) 차이, 끝의 / 와 # 뒤는 무시
function normal(url) {
  const text = String(url || "").trim().replace(/#.*$/, "").replace(/\/+$/, "");
  const m = text.match(/^https?:\/\/(?:www\.|m\.|mobile\.)?([^/?]+)(.*)$/i); // 사이트 이름만 대소문자 무시(유튜브 v= 값은 대소문자 구별)
  return m ? `https://${m[1].toLowerCase()}${m[2]}` : text;
}
function reply(data) { return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON); }
