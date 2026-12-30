// 선거 문항 미리 알림(2026-12-29 담당자 요청, 상사 지시: 선거 문항이 없으면 틀린 게 있어도 그냥 둔다).
// 검토 전에 기사 본문만 읽어(AI 없음, 비용 0) 선거 문항(정당 지지도·차기 총선·차기 대선)이 있는지 알려 준다.
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ask = body =>
    fetch('/api/election-check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(r => r.json())
      .catch(() => ({ decided: false, reason: '확인하지 못했습니다' }));
  // AI가 기사를 읽고 맥락으로 정한 답(근거 문장·이유)을 보여 준다(2026-12-29: 단어로만 고르지 않음).
  const why = d => `${d.reason ? `<br><span class="muted">AI 이유: ${esc(d.reason)}</span>` : ''}${d.evidence ? `<br><span class="muted">근거: “${esc(d.evidence.slice(0, 160))}”</span>` : ''}`;
  const verdict = d =>
    !d.decided
      ? { kind: 'unknown', html: `<b style="color:#8a5a00">? 선거 문항: 판단 못 함 — 대상으로 두니 직접 확인하세요</b>${d.reason ? `<br><span class="muted">${esc(d.reason)}</span>` : ''}` }
      : d.found
        ? { kind: 'yes', html: `<span style="color:#176b35">✔ 선거 문항 있음 (${esc((d.items || []).join(', ') || '선거 문항')}) — 모니터링 대상</span>${why(d)}` }
        : { kind: 'no', html: `<b style="color:#a12525">⛔ 선거 문항 없음 — 모니터링 대상 아님.</b> 선거 문항(정당 지지도·차기 총선·차기 대선) 결과가 기사에 없습니다. 틀린 숫자가 있어도 그냥 두면 됩니다(검토하지 않아도 됨).${why(d)}` };

  window.electionVerdict = verdict; // 저장 결과 줄에도 같은 문구(automode.js showSaved, 2026-12-30)
  // 반자동: 기사 주소를 넣거나 본문을 붙여 넣으면 바로 알린다.
  const note = document.createElement('div');
  note.id = 'electionNote';
  note.style.cssText = 'font-size:12px;margin-top:4px';
  $('urlHelp')?.after(note);
  let seq = 0,
    timer = null;
  function check() {
    const url = $('url')?.value.trim() || '',
      text = $('pasteText')?.value.trim() || '';
    const mine = ++seq;
    if (!/^https?:\/\/\S+\.\S+/i.test(url) && text.length < 30) {
      note.innerHTML = '';
      return;
    }
    note.innerHTML = '<span class="muted">AI가 기사를 읽고 선거 문항이 있는지 판단하는 중…(몇 초)</span>';
    ask(text.length >= 30 ? { text } : { url }).then(d => {
      if (mine === seq) note.innerHTML = verdict(d).html;
    });
  }
  const later = ms => {
    clearTimeout(timer);
    timer = setTimeout(check, ms);
  };
  $('url')?.addEventListener('input', () => later(800));
  $('url')?.addEventListener('change', () => later(50));
  $('pasteText')?.addEventListener('input', () => later(1000));
  document.querySelectorAll('.startover').forEach(b => b.addEventListener('click', () => { seq++; note.innerHTML = ''; }));

  // 자동 모드: 찾은 기사 줄마다 미리 표시. 선거 문항이 없으면 체크를 풀고 흐리게(모두 고르기에서도 빠짐).
  window.precheckElection = async function (items) {
    let next = 0;
    const one = async ({ a, tr }) => {
      const cell = tr.querySelector('.autostate'),
        box = tr.querySelector('.autopick');
      if (!cell || !a?.url) return;
      const line = document.createElement('div');
      line.className = 'electionline';
      line.style.fontSize = '11px';
      line.innerHTML = '<span class="muted">선거 문항 미리 확인 중…</span>';
      cell.append(line);
      const d = await ask({ url: a.url }), v = verdict(d);
      if (!tr.isConnected) return;
      line.innerHTML = v.kind === 'no' ? `<span class="badge review">대상 아님 — 선거 문항 없음</span> <span class="muted">틀린 게 있어도 그냥 둠 · 검토하지 않아도 됨</span>${why(d)}` : v.html;
      if (v.kind === 'no' && box) {
        box.dataset.notTarget = '1';
        tr.style.opacity = '0.55';
        if (box.checked) {
          box.checked = false;
          box.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
      while (next < items.length) await one(items[next++]).catch(() => {});
    }));
  };
})();
