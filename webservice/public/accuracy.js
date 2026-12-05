// 정확도 화면 (2026-11-21) — 목표 90% 이상. index.html의 전역(current, $, esc, showReview)을 쓴다.
const pct = v => v === null || v === undefined ? '—' : (v * 100).toFixed(1) + '%';
const ERROR_KIND = { falseRed: '거짓 빨강', wrongGreen: '틀린 초록', missed: '놓친 회색', falseMissing: '거짓 누락', other: '기타' };
function showCompletion() {
  const done = !!current?.completed_at;
  $('missedCount').value = current?.missed_count || 0;
  $('missedCount').disabled = done;
  $('completeBtn').textContent = done ? '검토 완료 취소' : '이 사례 검토 완료';
  // 먼저 보여 주기(2026-12-05): AI 확인이 끝나 저장되기 전에는 완료 표시를 할 수 없다.
  $('completeBtn').disabled = !!current?.preview;
  $('completeState').textContent = current?.preview ? 'AI 확인이 끝나면 누를 수 있습니다.' : done ? `검토 완료 ${new Date(current.completed_at).toLocaleString()} · 정확도 계산에 포함됨`
    : '틀린 판정을 "담당자 수정"으로 고친 뒤 누르세요. 고치지 않은 판정은 맞은 것으로 계산합니다.';
}
async function toggleCompletion() {
  if (!current || current.preview) return;
  const response = await fetch(`/api/reviews/${current.id}/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ completed: !current.completed_at, missed_count: Number($('missedCount').value || 0) }) });
  const data = await response.json();
  if (!response.ok) { $('completeState').textContent = data.error || '저장하지 못했습니다.'; return; }
  current.completed_at = data.completed_at;
  current.missed_count = data.missed_count;
  showCompletion();
  loadAccuracy();
}
async function loadAccuracy() {
  const response = await fetch('/api/accuracy');
  if (!response.ok) return;
  const data = await response.json();
  const o = data.overall;
  const ok = o.accuracy !== null && o.accuracy >= data.target;
  $('accuracyOverall').innerHTML = o.cases
    ? `<span class="badge ${ok ? 'good' : 'issue'}" style="font-size:15px">전체 정확도 ${pct(o.accuracy)}</span><span>검토 완료 ${o.cases}건 · 판정 ${o.total}개 중 오답 ${o.wrong}개</span><span>거짓 빨강 ${o.falseRed} · 틀린 초록 ${o.wrongGreen}</span>`
      + (o.belowTarget ? `<span class="badge issue">90% 미만 사례 ${o.belowTarget}건</span>` : '')
    : '<span>아직 "검토 완료"한 사례가 없습니다.</span>';
  $('accuracyRows').innerHTML = data.cases.map(c => {
    const cls = c.accuracy === null ? 'na' : c.accuracy >= data.target ? 'good' : 'issue';
    const errs = c.errors.length ? `<tr class="acc-errors"><td colspan="9" style="background:#fafbfc;font-size:11px">${c.errors.map(e =>
      `<div>· <b>${esc(ERROR_KIND[e.kind])}</b> ${esc(e.item)} ${esc(e.quote || '')} — 도구 ${esc(e.tool)} → 담당자 ${esc(e.staff)}${e.error_type ? ` (${esc(e.error_type)})` : ''}${e.note ? ` · ${esc(e.note)}` : ''}</div>`).join('')}</td></tr>` : '';
    return `<tr data-id="${esc(c.id)}"><td>${esc(new Date(c.created_at).toLocaleString())}<br><small class="muted">${esc(c.registration_number || '등록번호 미확인')} · ${esc(String(c.title).slice(0, 40))}</small></td>`
      + `<td>${c.total}</td><td>${c.wrong}</td><td>${c.completed ? `<span class="badge ${cls}">${pct(c.accuracy)}</span>` : '<span class="muted">미확정</span>'}</td><td>${c.falseRed}</td><td>${c.wrongGreen}</td><td>${c.missed}</td><td>${c.unmarked}</td>`
      + `<td>${c.completed ? '<span class="badge good">검토 완료</span>' : '<span class="muted">검토 중(미포함)</span>'}</td></tr>${errs}`;
  }).join('');
  $('accuracyRows').querySelectorAll('tr[data-id]').forEach(r => r.onclick = async () => {
    const res = await fetch('/api/reviews/' + r.dataset.id);
    await showReview(await res.json());
    $('resultPanel').scrollIntoView();
  });
}
$('completeBtn').onclick = toggleCompletion;
loadAccuracy();
