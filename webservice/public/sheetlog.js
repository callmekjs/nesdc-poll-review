// 구글 시트 '공표' 탭 기록 (2026-12-22). index.html의 전역(current, $)을 쓴다.
// 동료와 함께 쓰는 실무 시트: 자동으로 쓰지 않는다. 담당자가 내용을 보고 고친 뒤 [시트에 기록] + 확인 창까지 눌러야 한 줄 추가.
let sheetOn = false;
const SHEET_FIELDS = { title: 'sheetTitle', url: 'sheetUrl', checker: 'sheetChecker', outlet: 'sheetOutlet', published: 'sheetPublished', processed: 'sheetProcessed', codes: 'sheetCodes', note: 'sheetNote' };
fetch('/api/sheet/available').then(r => r.ok ? r.json() : { on: false }).then(d => { sheetOn = !!d.on; window.showSheetBox(); }).catch(() => {});

window.showSheetBox = function () {
  const box = $('sheetBox');
  box.hidden = !current || !sheetOn;
  $('sheetForm').hidden = true;
  $('sheetResult').textContent = '';
  $('sheetOpen').disabled = !!current?.preview;
  $('sheetOpen').dataset.review = current?.id || '';
};

$('sheetOpen').onclick = async () => {
  if (!current || current.preview) return;
  const id = current.id;
  $('sheetResult').textContent = '불러오는 중…';
  $('sheetForm').hidden = false;
  const response = await fetch(`/api/reviews/${id}/sheet-row`);
  const data = await response.json();
  if (current?.id !== id) return;
  if (!response.ok) { $('sheetResult').textContent = data.error || '불러오지 못했습니다.'; return; }
  for (const [key, el] of Object.entries(SHEET_FIELDS)) $(el).value = data.row[key] || '';
  $('sheetWrite').disabled = !!data.found;
  $('sheetResult').innerHTML = data.found ? `<b style="color:#a12525">이미 시트 ${data.found.row}번째 줄에 기록된 기사입니다(확인자 ${esc(data.found.checker || '?')}). 다시 쓰지 않습니다.</b>`
    : data.checkError ? `<span style="color:#a12525">같은 기사가 시트에 있는지 확인하지 못했습니다: ${esc(data.checkError)}</span>`
    : !data.row.published ? '공표일시를 찾지 못했습니다. 직접 적어 주세요.' : '';
};

$('sheetWrite').onclick = async () => {
  if (!current) return;
  const row = Object.fromEntries(Object.entries(SHEET_FIELDS).map(([key, el]) => [key, $(el).value.trim()]));
  const ok = confirm(`구글 시트 '공표' 탭 맨 아래 빈 줄에 이 내용을 기록할까요?\n\n제목: ${row.title}\n언론사: ${row.outlet} · 공표 ${row.published || '(빈칸)'} · 처리 ${row.processed}\n확인자: ${row.checker}\n미비사항: ${row.codes || '(없음)'} · 비고: ${row.note || '(빈칸)'}\n\n등록번호(H)는 비워 둡니다.`);
  if (!ok) return;
  $('sheetWrite').disabled = true;
  $('sheetResult').textContent = '기록하는 중…';
  const response = await fetch(`/api/reviews/${current.id}/sheet-row`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true, row }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { $('sheetResult').innerHTML = `<b style="color:#a12525">${esc(data.error || '기록하지 못했습니다.')}</b>`; $('sheetWrite').disabled = !!data.duplicate; return; }
  if (!data.already) { $('sheetResult').innerHTML = `<b style="color:#176b35">시트 ${data.sheetRow}번째 줄에 기록했습니다. 등록번호(H열)는 직접 적어 주세요.</b>`; return; }
  // A열에 이름이 뜸 = 그 사람이 이미 검토한 공표. 지울지는 담당자가 정한다.
  $('sheetResult').innerHTML = `<b style="color:#a12525">시트 ${data.sheetRow}번째 줄에 기록했는데, A열에 '${esc(data.already)}'이(가) 떴습니다. 이미 ${esc(data.already)} 님이 검토한 공표입니다.</b> `
    + `<button id="sheetRemove">방금 쓴 ${data.sheetRow}번째 줄 지우기</button>`;
  $('sheetRemove').onclick = () => removeSheetRow(data.sheetRow, data.already);
};

async function removeSheetRow(row, already) {
  if (!current) return;
  if (!confirm(`방금 이 화면에서 쓴 시트 ${row}번째 줄을 지울까요?\n\nA열 이름: ${already} (이미 검토한 공표)\n\n지우기 직전에 그 줄의 URL·확인자·제목이 방금 쓴 것과 같은지 다시 확인하고, 다르면 지우지 않습니다.`)) return;
  $('sheetRemove').disabled = true;
  const response = await fetch(`/api/reviews/${current.id}/sheet-row/remove`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true, row }) });
  const data = await response.json().catch(() => ({}));
  $('sheetResult').innerHTML = response.ok ? `<b style="color:#176b35">시트 ${data.removed}번째 줄(방금 쓴 줄)을 지웠습니다.</b>`
    : `<b style="color:#a12525">${esc(data.error || '지우지 못했습니다.')}</b>`;
}
