// 구글 시트 '공표' 탭 기록 (2026-12-22). index.html의 전역(current, $, esc)을 쓴다.
// 동료와 함께 쓰는 실무 시트: 자동으로 쓰지 않는다. 담당자가 내용을 보고 고른 뒤 [기록] + 확인 창까지 눌러야 쓴다.
// ① 시트 기록 대기 목록(자동·반자동 모드에서 검토가 끝난 기사 모음) → [선택한 N건 시트에 기록] 한 번
// ② 검토 화면 한 건 기록
// A열에 '먼저 검토한 사람 이름'이 뜨면(이미 동료가 검토한 공표) 알리고, 담당자가 [지우기]를 눌러야만 이 프로그램이 쓴 그 줄을 지운다.
let sheetOn = false;
const SHEET_FIELDS = { title: 'sheetTitle', url: 'sheetUrl', checker: 'sheetChecker', outlet: 'sheetOutlet', published: 'sheetPublished', processed: 'sheetProcessed', codes: 'sheetCodes', note: 'sheetNote' };
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));
const red = text => `<b style="color:#a12525">${esc(text)}</b>`, okText = text => `<b style="color:#176b35">${esc(text)}</b>`;

fetch('/api/sheet/available').then(r => r.ok ? r.json() : { on: false }).then(d => { sheetOn = !!d.on; window.showSheetBox(); if (sheetOn) loadSheetQueue(); }).catch(() => {});

// 이미 검토한 공표(A열 이름) 지우기 단추
function removeButton(reviewId, row, already, where) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = `방금 쓴 ${row}번째 줄 지우기`;
  b.onclick = async () => {
    if (!confirm(`이 프로그램이 쓴 시트 ${row}번째 줄을 지울까요?\n\nA열 이름: ${already} (이미 ${already} 님이 검토한 공표)\n\n지우기 직전에 그 줄의 URL·확인자·제목이 이 프로그램이 쓴 것과 같은지 다시 확인하고, 다르면 지우지 않습니다.`)) return;
    b.disabled = true;
    const { ok, data } = await post('/api/sheet/remove', { confirmed: true, review_id: reviewId, row });
    where.innerHTML = ok ? okText(`시트 ${data.removed}번째 줄(이 프로그램이 쓴 줄)을 지웠습니다.`) : red(data.error || '지우지 못했습니다.');
  };
  return b;
}
function showWritten(where, reviewId, out) {
  if (!out.ok) { where.innerHTML = red(out.error || '기록하지 못했습니다.'); return; }
  if (!out.already) { where.innerHTML = okText(`시트 ${out.sheetRow}번째 줄에 기록함`); return; }
  where.innerHTML = red(`시트 ${out.sheetRow}번째 줄에 기록했는데 A열에 '${out.already}'이(가) 떴습니다 — 이미 ${out.already} 님이 검토한 공표입니다.`) + ' ';
  where.appendChild(removeButton(reviewId, out.sheetRow, out.already, where));
}

// ① 대기 목록
let queue = [], queueLoading = false, queueLoadedAt = 0;
async function loadSheetQueue() {
  if (!sheetOn || queueLoading) return;
  queueLoading = true; queueLoadedAt = Date.now();
  $('sheetQueuePanel').hidden = false;
  $('sheetQueueState').textContent = '불러오는 중… (시트에 이미 있는지도 확인합니다)';
  try {
    const r = await fetch('/api/sheet/pending');
    const data = await r.json();
    // 시트에 이미 있는 기사는 보여 줄 필요가 없다(2026-12-23 담당자) — 숫자만 알린다
    const all = data.items || [];
    queue = all.filter(i => !i.found);
    const hidden = all.length - queue.length;
    renderQueue();
    renderAlerts(data.alerts || []);
    $('sheetQueueState').innerHTML = (queue.length ? `작성 대기 ${queue.length}건` : '작성할 기사가 없습니다.') + (hidden ? ` · 시트에 이미 있는 ${hidden}건은 숨김` : '') + (data.writtenToday ? ` · 최근 하루 ${data.writtenToday}건 작성함` : '')
      + (data.checkError ? ` · ${red('시트에 이미 있는지 확인하지 못했습니다: ' + data.checkError)}` : '');
  } catch (error) { $('sheetQueueState').innerHTML = red('목록을 불러오지 못했습니다: ' + error.message); }
  finally { queueLoading = false; }
}
window.loadSheetQueue = loadSheetQueue;
// A열에 이름이 뜬 줄 알림: 이미 동료가 검토한 공표. 지우기는 담당자가 누를 때만.
function renderAlerts(alerts) {
  const box = $('sheetAlerts');
  box.hidden = !alerts.length;
  box.innerHTML = alerts.length ? `<b style="color:#a12525">이미 검토한 공표 ${alerts.length}건 — 이 프로그램이 쓴 줄의 A열에 이름이 떴습니다. 확인 뒤 지워 주세요.</b><ul style="margin:4px 0 0;padding-left:18px"></ul>` : '';
  const list = box.querySelector('ul');
  for (const a of alerts) {
    const li = document.createElement('li');
    li.innerHTML = `시트 ${a.row}번째 줄 · A열 <b>${esc(a.already)}</b> · ${esc(a.title.slice(0, 50))} `;
    const state = document.createElement('span');
    li.appendChild(removeButton(a.review_id, a.row, a.already, state));
    li.appendChild(state);
    list.appendChild(li);
  }
}
const cellInput = (k, key, value, width, holder = '') => `<input data-k="${k}" data-key="${key}" value="${esc(value)}" placeholder="${esc(holder)}" style="width:${width}">`;
function renderQueue() {
  $('sheetQueueRows').innerHTML = queue.map((item, k) => {
    const c = item.counts || {}, r = item.row;
    return `<tr data-k="${k}"><td><input type="checkbox" class="sheetpick" data-k="${k}"></td>`
      + `<td>${cellInput(k, 'title', r.title, '320px')}<br><a href="${esc(r.url)}" target="_blank" rel="noopener" class="muted" style="font-size:11px">${esc(r.url.slice(0, 70))}</a></td>`
      + `<td>${cellInput(k, 'outlet', r.outlet, '100px', '언론사')}</td><td>${cellInput(k, 'published', r.published, '95px', '2026-12-22')}</td>`
      + `<td>${cellInput(k, 'codes', r.codes, '80px', '없음')}</td><td>${cellInput(k, 'note', r.note, '50px')}</td>`
      + `<td style="white-space:nowrap;font-size:12px">${(item.registration || []).map(esc).join(', ')}<br>빨강 ${c.red || 0} · 누락 ${c.missing || 0} · 회색 ${c.gray || 0}<br><button type="button" class="sheetopen" data-k="${k}">결과 열기</button></td>`
      + `<td class="sheetstate" style="font-size:12px"><button type="button" class="sheetskip" data-k="${k}">기록 안 함</button></td></tr>`;
  }).join('');
  pickSheetCount();
}
const sheetPicks = () => [...$('sheetQueueRows').querySelectorAll('.sheetpick')].filter(b => !b.disabled && b.checked);
function pickSheetCount() { const n = sheetPicks().length; $('sheetQueueWrite').textContent = `선택한 ${n}건 시트에 작성`; $('sheetQueueWrite').disabled = !n; }
$('sheetQueueRows').addEventListener('change', e => {
  if (e.target.classList.contains('sheetpick')) return pickSheetCount();
  const k = e.target.dataset.k, key = e.target.dataset.key;
  if (k !== undefined && key) queue[k].row[key] = e.target.value.trim();
});
$('sheetQueueRows').addEventListener('click', async e => {
  const k = e.target.dataset.k;
  if (k === undefined) return;
  const item = queue[k];
  if (e.target.classList.contains('sheetopen')) { const x = await fetch('/api/reviews/' + item.review_id); await showReview(await x.json()); return; }
  if (e.target.classList.contains('sheetskip')) {
    if (!confirm(`이 기사는 시트에 기록하지 않고 대기 목록에서 뺄까요?\n\n${item.row.title}\n\n(시트는 건드리지 않습니다.)`)) return;
    const { ok, data } = await post('/api/sheet/skip', { url: item.row.url, review_id: item.review_id });
    const tr = e.target.closest('tr');
    if (ok) { tr.querySelector('.sheetpick').checked = false; tr.querySelector('.sheetpick').disabled = true; tr.querySelector('.sheetstate').textContent = '기록 안 함'; pickSheetCount(); }
    else tr.querySelector('.sheetstate').innerHTML = red(data.error || '처리하지 못했습니다.');
  }
});
$('sheetQueueWrite').onclick = async () => {
  const picks = sheetPicks().map(b => Number(b.dataset.k));
  if (!picks.length) return;
  const preview = picks.slice(0, 15).map(k => `· ${queue[k].row.title.slice(0, 40)} | ${queue[k].row.outlet || '(언론사 빈칸)'} | ${queue[k].row.codes || '미비 없음'}${queue[k].row.note ? ' | ' + queue[k].row.note : ''}`).join('\n');
  if (!confirm(`구글 시트 '공표' 탭에 ${picks.length}건을 기록할까요?\n\n${preview}${picks.length > 15 ? `\n… 외 ${picks.length - 15}건` : ''}\n\n동료가 쓰고 있는 줄 아래 빈 줄에 차례로 쓰고, 등록번호(H)는 비워 둡니다.`)) return;
  $('sheetQueueWrite').disabled = true;
  $('sheetQueueState').textContent = `${picks.length}건 기록하는 중…`;
  for (const k of picks) { const tr = $('sheetQueueRows').querySelector(`tr[data-k="${k}"]`); tr.querySelector('.sheetstate').textContent = '기다리는 중'; tr.querySelector('.sheetpick').disabled = true; }
  const { ok, data } = await post('/api/sheet/write', { confirmed: true, items: picks.map(k => ({ review_id: queue[k].review_id, row: queue[k].row })) });
  if (!ok) { $('sheetQueueState').innerHTML = red(data.error || '기록하지 못했습니다.'); return; }
  let written = 0, already = 0, failed = 0;
  data.results.forEach((out, i) => {
    const k = picks[i], tr = $('sheetQueueRows').querySelector(`tr[data-k="${k}"]`), cell = tr.querySelector('.sheetstate');
    showWritten(cell, queue[k].review_id, out);
    if (out.ok) { written++; if (out.already) already++; } else failed++;
  });
  const notRun = picks.length - data.results.length;
  $('sheetQueueState').innerHTML = okText(`${written}건 기록함`) + (already ? ' · ' + red(`그중 ${already}건은 A열에 이름이 뜸(이미 검토한 공표) — 줄마다 [지우기] 확인`) : '')
    + (failed ? ' · ' + red(`${failed}건 못 씀`) : '') + (notRun ? ' · ' + red(`연결 문제로 ${notRun}건은 쓰지 않음 — [목록 새로 보기] 뒤 다시`) : '');
};
$('sheetQueueLoad').onclick = loadSheetQueue;
$('sheetQueueAll').onclick = () => { $('sheetQueueRows').querySelectorAll('.sheetpick').forEach(b => { if (!b.disabled) b.checked = true; }); pickSheetCount(); };
$('sheetQueueNone').onclick = () => { $('sheetQueueRows').querySelectorAll('.sheetpick').forEach(b => { b.checked = false; }); pickSheetCount(); };

// ② 검토 화면 한 건
// ③ 자동 모드 결과 표의 줄마다 [시트 작성](2026-12-23 담당자: 검토가 끝나면 그 자리에서 바로 쓰게) — 내용을 확인 창에 보여 주고 [확인]을 눌러야만 쓴다
window.sheetButton = function (box, reviewId) {
  if (!sheetOn || !box || !reviewId) return;
  const b = document.createElement('button'); b.type = 'button'; b.textContent = '시트 작성';
  const state = document.createElement('div'); state.style.fontSize = '12px';
  b.onclick = async () => {
    b.disabled = true; state.textContent = '적을 내용 불러오는 중…';
    try {
      const response = await fetch(`/api/reviews/${reviewId}/sheet-row`);
      const data = await response.json();
      if (!response.ok) { state.innerHTML = red(data.error || '불러오지 못했습니다.'); b.disabled = false; return; }
      if (data.found) { state.innerHTML = red(`이미 시트 ${data.found.row}번째 줄에 있음(확인자 ${data.found.checker || '?'})`); return; }
      const row = data.row;
      if (!confirm(`구글 시트 '공표' 탭에 이 내용을 기록할까요?\n\n제목: ${row.title}\n언론사: ${row.outlet || '(빈칸)'} · 공표 ${row.published || '(빈칸)'} · 처리 ${row.processed}\n확인자: ${row.checker}\n미비사항: ${row.codes || '(없음)'} · 비고: ${row.note || '(빈칸)'}${data.checkError ? `\n\n※ 시트에 이미 있는지 확인하지 못했습니다: ${data.checkError}` : ''}\n\n고칠 칸이 있으면 [취소]하고 [결과 열기] 화면의 [구글 시트에 작성]에서 고쳐 쓰세요.`)) { state.textContent = ''; b.disabled = false; return; }
      state.textContent = '기록하는 중…';
      const out = await post(`/api/reviews/${reviewId}/sheet-row`, { confirmed: true, row });
      showWritten(state, reviewId, out.data);
      if (!out.data.ok && !out.data.duplicate) b.disabled = false;
      queueLoadedAt = 0;
    } catch (error) { state.innerHTML = red('기록하지 못했습니다: ' + error.message); b.disabled = false; }
  };
  box.append(' ', b, state);
};

window.showSheetBox = function () {
  $('sheetBox').hidden = !current || !sheetOn;
  $('sheetForm').hidden = true;
  $('sheetResult').textContent = '';
  $('sheetOpen').disabled = !!current?.preview;
  // 새 검토를 열면 대기 목록도 새로(20초에 한 번까지: 시트 읽기를 아끼려고)
  if (sheetOn && current && !current.preview && !queue.some(i => i.review_id === current.id) && Date.now() - queueLoadedAt > 20000) loadSheetQueue();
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
  $('sheetResult').innerHTML = data.found ? red(`이미 시트 ${data.found.row}번째 줄에 기록된 기사입니다(확인자 ${data.found.checker || '?'}). 다시 쓰지 않습니다.`)
    : data.checkError ? red(`같은 기사가 시트에 있는지 확인하지 못했습니다: ${data.checkError}`)
    : !data.row.published ? '공표일시를 찾지 못했습니다. 직접 적어 주세요.' : '';
};
$('sheetWrite').onclick = async () => {
  if (!current) return;
  const id = current.id;
  const row = Object.fromEntries(Object.entries(SHEET_FIELDS).map(([key, el]) => [key, $(el).value.trim()]));
  if (!confirm(`구글 시트 '공표' 탭에 이 내용을 기록할까요?\n\n제목: ${row.title}\n언론사: ${row.outlet} · 공표 ${row.published || '(빈칸)'} · 처리 ${row.processed}\n확인자: ${row.checker}\n미비사항: ${row.codes || '(없음)'} · 비고: ${row.note || '(빈칸)'}\n\n동료가 쓰고 있는 줄 아래 빈 줄에 쓰고, 등록번호(H)는 비워 둡니다.`)) return;
  $('sheetWrite').disabled = true;
  $('sheetResult').textContent = '기록하는 중…';
  const { data } = await post(`/api/reviews/${id}/sheet-row`, { confirmed: true, row });
  showWritten($('sheetResult'), id, data);
  if (!data.ok) $('sheetWrite').disabled = !!data.duplicate;
  queueLoadedAt = 0;
};
