// 구글 시트 '공표' 탭 기록 (2026-12-22). index.html의 전역(current, $, esc)을 쓴다.
// 동료와 함께 쓰는 실무 시트: 자동으로 쓰지 않는다. 담당자가 내용을 보고 고른 뒤 [기록] + 확인 창까지 눌러야 쓴다.
// ① 검토 화면 한 건 기록 · ② 자동 모드 줄마다 [시트 작성] (12-23 담당자 결정으로 '기록 대기 표'는 없앰)
// A열에 '먼저 검토한 사람 이름'이 뜨면(이미 동료가 검토한 공표) 알리고, 담당자가 [지우기]를 눌러야만 이 프로그램이 쓴 그 줄을 지운다.
let sheetOn = false;
const SHEET_FIELDS = {
  title: 'sheetTitle',
  url: 'sheetUrl',
  checker: 'sheetChecker',
  outlet: 'sheetOutlet',
  published: 'sheetPublished',
  processed: 'sheetProcessed',
  registration: 'sheetRegistration',
  codes: 'sheetCodes',
  note: 'sheetNote'
};
const post = (url, body) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(
    async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) })
  );
const red = text => `<b style="color:#a12525">${esc(text)}</b>`,
  okText = text => `<b style="color:#176b35">${esc(text)}</b>`;

fetch('/api/sheet/available')
  .then(r => (r.ok ? r.json() : { on: false }))
  .then(d => {
    sheetOn = !!d.on;
    window.showSheetBox();
  })
  .catch(() => {});

// 이미 검토한 공표(A열 이름) 지우기 단추
function removeButton(reviewId, row, already, where) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = `방금 쓴 ${row}번째 줄 지우기`;
  b.onclick = async () => {
    if (
      !confirm(
        `이 프로그램이 쓴 시트 ${row}번째 줄을 지울까요?\n\nA열 이름: ${already} (이미 ${already} 님이 검토한 공표)\n\n지우기 직전에 그 줄의 URL·확인자·제목이 이 프로그램이 쓴 것과 같은지 다시 확인하고, 다르면 지우지 않습니다.`
      )
    )
      return;
    b.disabled = true;
    const { ok, data } = await post('/api/sheet/remove', { confirmed: true, review_id: reviewId, row });
    where.innerHTML = ok
      ? okText(`시트 ${data.removed}번째 줄(이 프로그램이 쓴 줄)을 지웠습니다.`)
      : red(data.error || '지우지 못했습니다.');
  };
  return b;
}
function showWritten(where, reviewId, out) {
  if (!out.ok) {
    where.innerHTML = red(out.error || '기록하지 못했습니다.');
    return;
  }
  const missed = out.registrationMissed
    ? ' ' + red('※ 등록번호(H열)는 들어가지 않았습니다 — 시트의 Apps Script를 새 코드로 바꿔야 합니다. 이번 줄은 시트에서 직접 적어 주세요.')
    : '';
  if (!out.already) {
    where.innerHTML = okText(`시트 ${out.sheetRow}번째 줄에 기록함`) + missed;
    return;
  }
  where.innerHTML =
    red(
      `시트 ${out.sheetRow}번째 줄에 기록했는데 A열에 '${out.already}'이(가) 떴습니다 — 이미 ${out.already} 님이 검토한 공표입니다.`
    ) + missed + ' ';
  where.appendChild(removeButton(reviewId, out.sheetRow, out.already, where));
}

// 시트에 쓰고 나면 위 자동 모드 기사 목록의 같은 기사 줄도 바로 '시트에 작성함'으로(2026-12-29 담당자). 이미 있던 줄(duplicate)도 표시.
function listWritten(row, out) {
  if (out.ok) window.markWrittenInList?.(row.url, out.sheetRow, row.checker, row.title);
  else if (out.duplicate?.row) window.markWrittenInList?.(row.url, out.duplicate.row, out.duplicate.checker, row.title, true);
}

// ③ 자동 모드 결과 표의 줄마다 [시트 작성](2026-12-23 담당자: 검토가 끝나면 그 자리에서 바로 쓰게) — 내용을 확인 창에 보여 주고 [확인]을 눌러야만 쓴다
window.sheetButton = function (box, reviewId) {
  if (!sheetOn || !box || !reviewId) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = '시트 작성';
  const state = document.createElement('div');
  state.style.fontSize = '12px';
  b.onclick = async () => {
    b.disabled = true;
    state.textContent = '적을 내용 불러오는 중…';
    try {
      const response = await fetch(`/api/reviews/${reviewId}/sheet-row`);
      const data = await response.json();
      if (!response.ok) {
        state.innerHTML = red(data.error || '불러오지 못했습니다.');
        b.disabled = false;
        return;
      }
      if (data.found) {
        state.innerHTML = red(`이미 시트 ${data.found.row}번째 줄에 있음(확인자 ${data.found.checker || '?'})`);
        window.markWrittenInList?.(data.row.url, data.found.row, data.found.checker, data.row.title, true);
        return;
      }
      const row = data.row;
      if (
        !confirm(
          `구글 시트 '공표' 탭에 이 내용을 기록할까요?\n\n제목: ${row.title}\n언론사: ${row.outlet || '(빈칸)'} · 공표 ${row.published || '(빈칸)'} · 처리 ${row.processed}\n확인자: ${row.checker} · 등록번호: ${row.registration || '(빈칸)'}\n미비사항: ${row.codes || '(없음)'} · 비고: ${row.note || '(빈칸)'}${data.checkError ? `\n\n※ 시트에 이미 있는지 확인하지 못했습니다: ${data.checkError}` : ''}\n\n고칠 칸이 있으면 [취소]하고 [결과 열기] 화면의 [구글 시트에 작성]에서 고쳐 쓰세요.`
        )
      ) {
        state.textContent = '';
        b.disabled = false;
        return;
      }
      state.textContent = '기록하는 중…';
      const out = await post(`/api/reviews/${reviewId}/sheet-row`, { confirmed: true, row });
      showWritten(state, reviewId, out.data);
      listWritten(row, out.data);
      if (!out.data.ok && !out.data.duplicate) b.disabled = false;
    } catch (error) {
      state.innerHTML = red('기록하지 못했습니다: ' + error.message);
      b.disabled = false;
    }
  };
  box.append(' ', b, state);
};

window.showSheetBox = function () {
  $('sheetBox').hidden = !current || !sheetOn;
  $('sheetForm').hidden = true;
  $('sheetResult').textContent = '';
  $('sheetOpen').disabled = !!current?.preview;
};
$('sheetOpen').onclick = async () => {
  if (!current || current.preview) return;
  const id = current.id;
  $('sheetResult').textContent = '불러오는 중…';
  $('sheetForm').hidden = false;
  const response = await fetch(`/api/reviews/${id}/sheet-row`);
  const data = await response.json();
  if (current?.id !== id) return;
  if (!response.ok) {
    $('sheetResult').textContent = data.error || '불러오지 못했습니다.';
    return;
  }
  for (const [key, el] of Object.entries(SHEET_FIELDS)) $(el).value = data.row[key] || '';
  $('sheetWrite').disabled = !!data.found;
  $('sheetResult').innerHTML = data.found
    ? red(
        `이미 시트 ${data.found.row}번째 줄에 기록된 기사입니다(확인자 ${data.found.checker || '?'}). 다시 쓰지 않습니다.`
      )
    : data.checkError
      ? red(`같은 기사가 시트에 있는지 확인하지 못했습니다: ${data.checkError}`)
      : !data.row.published
        ? '공표일시를 찾지 못했습니다. 직접 적어 주세요.'
        : '';
};
$('sheetWrite').onclick = async () => {
  if (!current) return;
  const id = current.id;
  const row = Object.fromEntries(Object.entries(SHEET_FIELDS).map(([key, el]) => [key, $(el).value.trim()]));
  if (
    !confirm(
      `구글 시트 '공표' 탭에 이 내용을 기록할까요?\n\n제목: ${row.title}\n언론사: ${row.outlet} · 공표 ${row.published || '(빈칸)'} · 처리 ${row.processed}\n확인자: ${row.checker} · 등록번호: ${row.registration || '(빈칸)'}\n미비사항: ${row.codes || '(없음)'} · 비고: ${row.note || '(빈칸)'}\n\n동료가 쓰고 있는 줄 아래 빈 줄에 씁니다.`
    )
  )
    return;
  $('sheetWrite').disabled = true;
  $('sheetResult').textContent = '기록하는 중…';
  const { data } = await post(`/api/reviews/${id}/sheet-row`, { confirmed: true, row });
  showWritten($('sheetResult'), id, data);
  listWritten(row, data);
  if (!data.ok) $('sheetWrite').disabled = !!data.duplicate;
};
