// 순서를 지키며 한 번에 3개씩 돌린다. 하나가 실패하면 새로 시작하지 않고 그 오류를 낸다.
async function mapThree(items, work) {
  const out = new Array(items.length);
  let next = 0,
    failed = null;
  const run = async () => {
    while (!failed && next < items.length) {
      const k = next++;
      try {
        out[k] = await work(items[k], k);
      } catch (e) {
        failed = failed || e;
      }
    }
  };
  await Promise.all([run(), run(), run()]);
  if (failed) throw failed;
  return out;
}
// 자동·반자동 모드(2026-12-13 시험판, 12-14 웹 배포·기본 켜짐). 끄려면 서버에 NESDC_AUTO_MODE=0.
// 반자동 = 지금 방식(기사 주소를 직접 붙여 넣음). 자동 = AI가 기사를 찾고, 찾은 기사마다 지금의 검토를 그대로 돌린다.
(function () {
  let autoRunning = false,
    autoStop = false,
    lastRun = null;
  const FIND_LABEL = '기사 찾기';
  // 7일 지나 정리한 검토(2026-12-16)는 판정 목록 대신 남겨 둔 개수를 쓴다.
  const statusOf = data => {
    if (data.pruned) return { ...data.pruned.counts };
    const f = (data.findings || []).filter(x => x.article);
    const n = s => f.filter(x => x.status === s).length;
    // 2026-12-22 담당자: 빨강 = 기사 숫자와 PDF 숫자가 다름. 누락 의심(공표 항목이 기사에 안 보임)은 따로 센다.
    return {
      red: n('수치 불일치') + n('내용 불일치'),
      missing: n('누락 의심'),
      gray: f.filter(
        x => x.status === '추가 확인 필요' && !x.outsidePdf && x.comparisonReason !== 'approximate_expression'
      ).length,
      green: n('충족·일치')
    };
  };
  // 회색은 '직접 확인할 숫자'만 센다(2026-12-22): 연보라(PDF에 없음)·어림 표현(20%대·안팎)은 빼고.
  // 조사 여러 개(2026-12-16 담당자 요청: PDF 2개 이상이어도 자동 모드): 한 기사를 올린 조사 전부와 함께 검토하면 조사마다 검토 기록(탭)이 생긴다.
  // 목록의 빨강·회색·초록은 모든 탭을 합친 수(같은 숫자는 한 번, 2026-12-29)이고, 탭이 여럿이면 조사별 수를 작게 덧붙인다.
  const groupIds = data => (data.group?.members?.length > 1 ? data.group.members.map(m => m.id) : [data.id]);
  async function countsOf(data) {
    const ids = groupIds(data),
      parts = [];
    for (const id of ids) {
      if (id === data.id) {
        parts.push({ id, n: data.registration_number, c: statusOf(data), d: data });
        continue;
      }
      try {
        const x = await fetch('/api/reviews/' + id);
        const d = await x.json();
        if (x.ok) parts.push({ id, n: d.registration_number, c: statusOf(d), d });
      } catch {}
    }
    let sum = { red: 0, missing: 0, gray: 0, green: 0 };
    for (const p of parts) for (const key in sum) sum[key] += p.c[key] || 0;
    // 합쳐 보기(2026-12-29): 조사가 여럿이면 결과 화면처럼 같은 기사 숫자는 한 번만, 조사들 판정 중 가장 확실한 것으로 센다.
    if (parts.length > 1 && parts.every(p => !p.d.pruned && p.d.findings) && typeof mergeSurveyFindings === 'function')
      sum = statusOf({
        findings: mergeSurveyFindings(parts.map(p => ({ id: p.id, text: p.d.article?.text || '', findings: p.d.findings }))).map(x => x.f)
      });
    // [결과 열기]는 빨강이 있는 조사 탭을 먼저 연다(2026-12-22: 빨강이 다른 탭에 있어 열어도 안 보였음). 빨강이 없으면 누락 의심 탭.
    const openId = (parts.find(p => p.c.red) || parts.find(p => p.c.missing) || { id: data.id }).id;
    return {
      ...sum,
      openId,
      detail:
        parts.length > 1
          ? `<br><span class="muted" style="font-size:11px">조사 ${parts.length}개 합친 결과(같은 숫자는 한 번) — 조사별: ${parts.map(p => `${esc(p.n || '?')}: 빨강 ${p.c.red}${p.c.missing ? `·누락 의심 ${p.c.missing}` : ''}·회색 ${p.c.gray}·초록 ${p.c.green}`).join(' / ')}</span>`
          : ''
    };
  }
  const badges = c =>
    `<span class="badge issue">빨강 ${c.red}</span> ${c.missing ? `<span class="badge missing" title="공표 항목(조사기관·의뢰자 등)이 기사에 안 보임 — 숫자가 틀린 빨강과 다릅니다">누락 의심 ${c.missing}</span> ` : ''}<span class="badge review">회색 ${c.gray}</span> <span class="badge good">초록 ${c.green}</span>`;
  function setMode(mode) {
    document.body.dataset.mode = mode;
    document.querySelectorAll('.modebtn').forEach(b => {
      b.classList.toggle('primary', b.dataset.mode === mode);
      b.setAttribute('aria-pressed', b.dataset.mode === mode);
    });
    document.querySelectorAll('.semi-only').forEach(el => (el.hidden = mode === 'auto'));
    document.querySelectorAll('.auto-only').forEach(el => (el.hidden = mode !== 'auto'));
    $('pasteField').hidden = mode === 'auto';
    if (mode !== 'auto') $('autoPanel').hidden = true;
    else if ($('autoRows').children.length) $('autoPanel').hidden = false;
    $('modeHelp').textContent =
      mode === 'auto'
        ? '자동 모드(시험판): 등록현황·질문지(결과통계표는 선택)만 올리면(조사 여러 개면 조사마다 한 쌍씩 — 조사별로 기사를 찾아 합치고, 여러 조사가 함께 나온 기사는 조사들을 함께 검토), 네이버 뉴스 목록으로 인용 기사를(네이버가 못 찾을 때만 AI 검색), AI로 최초 공표 글을 찾습니다. 찾은 기사 목록에서 검토할 기사를 골라 [고른 기사 검토]를 누르면 고른 기사만 한 건씩 검토합니다(이미 검토한 기사는 저장된 결과를 바로 보여 줌). [AI로 회색 숫자도 확인]을 켜면 반자동과 똑같이 AI까지 검토하고(회색이 줄어듦), 끄면 규칙만으로 빨리 검토한 뒤 필요한 기사만 [AI 확인]을 누릅니다. 찾은 기사가 이 조사 기사가 맞는지는 꼭 확인하세요. 제목·요약에 정당 지지도·차기 대선 후보·차기 총선이 없는 기사는 목록 맨 뒤에 "주제 확인 필요"로 둡니다.'
        : '반자동 모드(지금 방식): 직접 찾은 기사 주소를 붙여 넣고 검토합니다.';
  }
  // 자동으로 못 읽은 기사(사이트 차단·연결 실패·본문 없음 등)는 이 단추로 바로 반자동 검토로 넘긴다(2026-12-13 담당자 요청):
  // 올린 PDF는 그대로 두고, 기사 주소·검토 종류를 채우고, 원래 기사를 새 탭에 열어 본문을 복사해 붙여 넣게 한다.
  function semiFor(a) {
    setMode('semi');
    $('url').value = a.url;
    $('kind').value = a.kind === 'initial' ? 'initial' : 'citation';
    $('pasteText').value = '';
    window.open(a.url, '_blank', 'noopener');
    $('pasteField').scrollIntoView({ block: 'center' });
    $('pasteText').focus();
    $('pasteHelp').innerHTML =
      '<b>자동 모드에서 넘어온 기사입니다.</b> 새 탭에 열린 기사에서 제목부터 본문 끝까지 복사해 여기에 붙여 넣고 검토 단추를 누르세요. 올린 PDF는 그대로 씁니다. 자동 검토 목록은 위의 "자동 모드" 단추를 누르면 다시 보입니다.';
  }
  // 회색 많은 기사 반자동으로(2026-12-30 담당자: "탭 2개를 열어 하나는 반자동, 하나는 자동으로 돌리고 있다"): 자동 모드 줄의 [반자동으로 다시 검토]를
  // 누르면 같은 화면에서 반자동으로 바뀌고 기사 주소·검토 종류·최초 공표 주소가 채워진다(올린 PDF·고른 AI 모델은 그대로). 본문 붙여넣기는 필요 없다.
  // 검토가 끝나면 위에 [자동 모드 목록으로 돌아가기]가 뜨고, 자동 모드 목록의 그 줄도 새 결과로 바뀐다.
  let semiFrom = null;
  function semiAgain(tr, a, initialUrl) {
    semiFrom = { tr, a };
    setMode('semi');
    $('url').value = a.url;
    $('kind').value = a.kind === 'initial' ? 'initial' : 'citation';
    $('pasteText').value = '';
    if ($('initialUrl')) $('initialUrl').value = initialUrl || '';
    $('pasteHelp').innerHTML = '';
    backBar(true);
    $('runBar').scrollIntoView({ block: 'center' });
    $('status').textContent = '자동 모드에서 넘어온 기사입니다. 필요하면 AI 모델을 고른 뒤 [검토 시작]을 누르세요.';
  }
  function backBar(show) {
    let bar = $('semiBack');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'semiBack';
      bar.className = 'actions';
      bar.innerHTML = '<button type="button" class="primary">← 자동 모드 목록으로 돌아가기</button>';
      bar.querySelector('button').onclick = () => {
        backBar(false);
        setMode('auto');
        const tr = semiFrom?.tr;
        semiFrom = null;
        (tr?.isConnected ? tr : $('autoPanel'))?.scrollIntoView({ block: 'center' });
      };
      $('runBar').before(bar);
    }
    bar.hidden = !show;
  }
  window.afterSemiReview = async data => {
    const from = semiFrom;
    if (!from?.tr?.isConnected || !data?.id || sameUrl(data.article?.url || '') !== sameUrl(from.a.url)) return;
    const cell = from.tr.querySelector('.autostate');
    try {
      const c = await countsOf(data);
      cell.innerHTML = `${badges(c)} <span class="aichip">반자동으로 다시 검토함</span>${c.detail}`;
      const open = from.tr.querySelector('.autoopen');
      open.innerHTML = '<button type="button">결과 열기</button>';
      open.querySelector('button').onclick = async () => {
        await showReview(await loadReview(c.openId || data.id));
        $('comparePanel').scrollIntoView({ block: 'start' });
      };
      if (!data.notTarget) window.sheetButton?.(open, c.openId || data.id);
      againSemiButton(from.tr, from.a);
    } catch {}
  };
  // 검토가 끝난(또는 저장된) 줄마다 붙는 단추. 회색이 많으면 눈에 띄게.
  function againSemiButton(tr, a, gray = 0) {
    const box = tr?.querySelector('.autoopen');
    if (!box || box.querySelector('.semiagain')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'semiagain' + (gray >= 5 ? ' primary' : '');
    b.textContent = '반자동으로 다시 검토';
    b.title = '같은 화면에서 반자동 모드로 바꿔 이 기사를 다시 검토합니다(AI 모델을 골라 돌릴 수 있음)';
    const initialUrl = (lastRun?.surveys || [])[a.which?.[0]]?.initialUrl || '';
    b.onclick = () => semiAgain(tr, a, initialUrl);
    box.append(' ', b);
  }
  const isBreaking = title => /(?:^|[\[(【<\s])(?:속보|1보|긴급)(?:[\])】>\s]|$)/.test(String(title || ''));
  // 속보 다시 검토: 같은 요청을 다시 보내 기사를 새로 읽는다(그 뒤 결과를 연다).
  function againButton(tr, cell, body) {
    const box = tr.querySelector('.autoopen');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '다시 검토';
    b.title = '기사 사이트를 다시 읽어 새로 검토합니다';
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = '다시 검토 중…';
      try {
        const r = await fetch('/api/reviews', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await r.json();
        if (!r.ok) throw Error(data.error);
        const n = (data.article?.text || '').replace(/\s+/g, '').length;
        const c = await countsOf(data);
        cell.innerHTML =
          n < 300
            ? `<span class="badge review">아직 본문이 짧음(${n}자)</span><br><span class="muted" style="font-size:11px">조금 더 기다렸다 다시 눌러 주세요</span>`
            : `${badges(c)}${c.detail}`;
        b.disabled = false;
        b.textContent = '다시 검토';
        if (n >= 300) {
          b.remove();
          await showReview(data);
          $('comparePanel').scrollIntoView({ block: 'start' });
        }
      } catch (error) {
        b.disabled = false;
        b.textContent = '다시 검토';
        alert('다시 검토 실패: ' + error.message);
      }
    };
    box.append(' ', b);
  }
  function semiButton(tr, a) {
    if (!tr) return;
    const box = tr.querySelector('.autoopen');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '반자동으로 검토';
    b.title = '기사 본문을 직접 붙여 넣어 검토합니다';
    b.onclick = () => semiFor(a);
    box.append(' ', b);
  }
  // 비용 줄이기(2026-12-13): 자동 검토는 규칙만(AI 없음)으로 하고, AI는 담당자가 이 단추를 누른 기사에만 돌린다.
  // 저장된 PDF·본문·그림으로 다시 판정하므로 기사 사이트에 다시 접속하지 않는다. AI는 회색을 초록으로만 바꾸고(칸 확인), 끝나면 결과를 연다.
  function aiButton(tr, id, cell, doubt, model) {
    const box = tr.querySelector('.autoopen');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'AI 확인';
    b.title = '이 기사만 AI로 회색 숫자를 한 번 더 확인합니다(비용 발생)';
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = 'AI 확인 중…';
      try {
        // 조사가 여럿이면 서버가 묶음의 탭을 모두 함께 AI 확인한다.
        const r = await fetch('/api/reviews/' + id + '/ai', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model })
        });
        const first = await r.json();
        if (!r.ok) throw Error(first.error);
        const c = await countsOf(first);
        cell.innerHTML = `${badges(c)} <span class="aichip">AI 확인함</span>${c.detail}${doubt}`;
        b.remove();
        await showReview(first);
        $('comparePanel').scrollIntoView({ block: 'start' });
      } catch (error) {
        b.disabled = false;
        b.textContent = 'AI 확인';
        alert('AI 확인 실패: ' + error.message);
      }
    };
    box.append(' ', b);
  }
  function row(a, k, many) {
    return `<tr data-k="${k}"><td><input type="checkbox" class="autopick" aria-label="기사 ${k + 1} 고르기"></td><td>${k + 1}</td><td>${esc(a.outlet || '—')}<br><a href="${esc(a.url)}" target="_blank" rel="noreferrer noopener" class="muted" style="font-size:11px">${esc(a.title || a.url)}</a></td><td>${a.kind === 'initial' ? '<b>최초 공표</b>' : '인용'}${a.weak ? ' <span class="muted" style="font-size:11px" title="제목·요약에 이번 조사 날짜·표본 수가 없고 기관 이름과 숫자만 있는 기사(해설·칼럼 등)">· 관련 근거 약함</span>' : ''}${a.type === 'report' ? ' <span class="badge good" style="font-size:11px" title="제목·요약에 표본오차·응답률·조사방법 등 공표 항목이 보이는 결과 보도 기사">결과 보도</span>' : a.type === 'opinion' ? ' <span class="muted" style="font-size:11px" title="사설·칼럼·대담 등: 조사 숫자를 한 줄 인용했을 수 있어 목록에는 두되 뒤쪽에 둡니다">· 사설·칼럼</span>' : ''}${a.topics?.length ? ` <span class="muted" style="font-size:11px">· ${esc(a.topics.join('·'))}</span>` : ''}<br><span class="muted" style="font-size:11px">${{ naver: '네이버', ai: 'AI 검색', both: '네이버+AI', initial: '_1 매체(AI가 찾음)' }[a.source] || ''}${a.published ? ' · ' + esc(new Date(a.published).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) : ''}${many ? ` · 조사 ${a.which.map(s => s + 1).join('·')}` : ''}</span></td><td class="autostate">대기</td><td class="autoopen"></td></tr>`;
  }
  // 같은 기사 주소 비교(www.·m.·끝 /·유입 표시 무시).
  const sameUrl = u => {
    const video =
      /^https?:\/\/(?:(?:www|m)\.)?(?:youtube\.com\/(?:live\/|shorts\/|watch\?(?:[^#]*&)?v=)|youtu\.be\/)([\w-]{11})/i.exec(
        String(u || '').trim()
      );
    if (video) return 'youtube.com/watch?v=' + video[1];
    let raw = String(u || '')
      .trim()
      .replace(/\/+$/, '')
      .replace(/%26/gi, '&')
      .replace(/%3D/gi, '=')
      .replace(/%3F/gi, '?');
    if (/^[^?]*&/.test(raw)) raw = raw.replace('&', '?');
    try {
      const x = new URL(raw);
      x.hash = '';
      x.hostname = x.hostname.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
      for (const k of [...x.searchParams.keys()])
        if (/^(?:utm_|input$|from$|ref$|fbclid$|gclid$)/i.test(k)) x.searchParams.delete(k);
      return (
        x.hostname + x.pathname.replace(/\/+$/, '') + (x.searchParams.toString() ? '?' + x.searchParams.toString() : '')
      );
    } catch {
      return raw.replace(/#.*$/, '').replace(/\/+$/, '');
    }
  };
  // 조사 여러 개(2026-12-16): 조사마다 찾은 기사 목록을 주소로 합친다. 한 기사를 여러 조사의 찾기가 함께 찾았으면 그 조사들을 묶어
  // 한 번에 검토한다(반자동에서 PDF 여러 개를 올린 것과 같음 — 기사 속 다른 조사 숫자를 그 조사의 것으로 알아봄).
  // 한 조사의 찾기만 찾은 기사는 그 조사로만 검토한다(관계없는 조사 탭에 '누락 의심'이 생기지 않게 — 지금 조사 1개 자동 모드와 같음).
  // 최초 공표는 어느 한 조사라도 최초 공표면 최초 공표, '근거 약함'·'지정일시 전'은 찾은 조사 모두에서 그럴 때만 붙인다.
  // 여러 조사를 함께 찾을 때 기사마다 '어느 조사 기사인지'(2026-12-23 담당자: 17420 전국·17419 강릉이 같은 기관·의뢰자라 섞여 나옴).
  // 제목·요약에 그 조사만의 근거 — 지역 이름(시·군·구 조사), 표본 수(510명·1,093명·1천93명), 조사 기간(19~20일) — 가 있는 조사에만 붙이고,
  // 근거가 하나도 없는 조사는 뺀다. 아무 조사의 근거도 안 보이면 찾은 조사 그대로 둔다.
  function whichSurveys(a, list) {
    if (list.length < 2) return a.which;
    const flat = String((a.title || '') + ' ' + (a.evidence || '')).replace(/\s+/g, '');
    const score = list.map(found => {
      const f = found.facts || {};
      let n = 0;
      if ((f.areaKeys || []).some(k => k && flat.includes(k))) n += 3;
      const m = Number(f.sample);
      if (
        m &&
        [String(m), m.toLocaleString('en-US'), m >= 1000 ? `${Math.floor(m / 1000)}천${m % 1000 || ''}` : null]
          .filter(Boolean)
          .some(x => new RegExp(`(?<![\\d,천])${x}명`).test(flat))
      )
        n += 2;
      const days = (f.surveyDays || []).map(d => Number(String(d).slice(8, 10))).filter(Boolean);
      if (days.length) {
        const [d1, d2] = [days[0], days.at(-1)];
        if (new RegExp(d1 === d2 ? `(?<!\\d)${d1}일` : `(?<!\\d)${d1}일?[~∼～\\-–](?:\\d{1,2}월)?${d2}일`).test(flat))
          n += 1;
      }
      return n;
    });
    if (!score.some(n => n > 0)) return a.which;
    return score.map((n, s) => (n > 0 ? s : -1)).filter(s => s >= 0);
  }
  function mergeFound(list) {
    const byKey = new Map();
    list.forEach((found, s) => {
      for (const a of found.articles) {
        const key = sameUrl(a.url),
          old = byKey.get(key);
        if (!old) {
          byKey.set(key, { ...a, which: [s] });
          continue;
        }
        if (!old.which.includes(s)) old.which.push(s);
        if (a.kind === 'initial') old.kind = 'initial';
        old.weak = old.weak && a.weak;
        old.early = old.early && a.early;
        old.offTopic = old.offTopic && a.offTopic;
        old.topics = [...new Set([...(old.topics || []), ...(a.topics || [])])];
        if (a.type === 'report' || (a.type === '' && old.type === 'opinion')) old.type = a.type;
        if (old.source !== a.source) old.source = [old.source, a.source].includes('initial') ? 'initial' : 'both';
        if (!old.published && a.published) old.published = a.published;
      }
    });
    for (const a of byKey.values()) a.which = whichSurveys(a, list);
    // 결과 보도(공표 항목 보임) → 그 밖 → 사설·칼럼 순(2026-12-16, 서버와 같음).
    const time = a => Date.parse(a.published) || Infinity,
      rank = a =>
        (a.offTopic ? 8 : 0) +
        (a.early ? 4 : 0) +
        (a.weak ? (a.type === 'report' ? 2 : 3) : 0) +
        (a.type === 'opinion' ? 0.5 : a.type === 'report' ? 0 : 0.25);
    return [...byKey.values()].sort(
      (a, b) =>
        (a.kind === 'initial' ? 0 : 1) - (b.kind === 'initial' ? 0 : 1) || rank(a) - rank(b) || time(a) - time(b)
    );
  }
  // 이미 검토한 결과 보여 주기(AI·접속 안 함). 묶음이면 탭을 모두 더해 보여 준다.
  async function showSaved(tr, cell, olds, model, a = null) {
    const seen = new Set(),
      sums = { red: 0, missing: 0, gray: 0, green: 0 };
    let details = '',
      first = null,
      openId = null,
      rulesOnly = null,
      pruned = false;
    const when = olds[0].created_at;
    for (const old of olds) {
      if (seen.has(old.id)) continue;
      const x = await fetch('/api/reviews/' + old.id);
      const d = await x.json();
      if (!x.ok) throw Error(d.error);
      groupIds(d).forEach(id => seen.add(id));
      first ??= d;
      if (d.ai?.reason === 'rules_only') rulesOnly ??= d.id;
      if (d.pruned) pruned = true;
      const c = await countsOf(d);
      for (const key in sums) sums[key] += c[key] || 0;
      if (!openId && (c.red || c.missing)) openId = c.openId;
      details += c.detail;
    }
    cell.innerHTML = `${badges(sums)}${details}<br><span class="muted" style="font-size:11px">이미 검토함(${esc(new Date(when).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}) — 저장된 결과입니다. 다시 검토하려면 왼쪽 칸을 체크하세요</span>${pruned ? ' <span class="muted" style="font-size:11px">· 7일 지나 자세한 결과는 정리됨</span>' : rulesOnly ? '' : ' <span class="aichip">AI 확인함</span>'}`;
    tr.querySelector('.autoopen').innerHTML = `<button type="button">결과 열기</button>`;
    tr.querySelector('.autoopen button').onclick = async () => {
      const x = openId && openId !== first.id ? await fetch('/api/reviews/' + openId) : null;
      await showReview(x?.ok ? await x.json() : first);
      $('comparePanel').scrollIntoView({ block: 'start' });
    };
    if (first.notTarget) {
      // 선거 문항 없는 기사(2026-12-29 담당자 결정): 모니터링 대상 아님 — AI·시트 작성 단추 없음.
      cell.innerHTML = '<b style="color:#a12525">⛔ 선거 문항 없음</b>';
      tr.style.opacity = '0.55';
      return;
    }
    window.sheetButton?.(tr.querySelector('.autoopen'), openId || first.id);
    if (rulesOnly) aiButton(tr, rulesOnly, cell, '', model);
    if (a) againSemiButton(tr, a, sums.gray);
    // 선거 문항(2026-12-30): 저장 결과에 AI 선거 문항 판단이 있으면 줄에 함께 보여 준다(옛 결과는 다시 판정 뒤에 생김).
    if (first.election && window.electionVerdict) cell.insertAdjacentHTML('beforeend', `<div>${window.electionVerdict(first.election).html}</div>`);
  }
  // 옛 판 결과 다시 판정(2026-12-30): 두 건씩 서버에 맡기고, 끝나면 그 줄을 새 결과로 다시 그린다. 실패하면 옛 결과를 그대로 둔다.
  async function rejudgeRows(rows, model) {
    let next = 0;
    const one = async ({ tr, cell, olds, a }) => {
      const line = document.createElement('div');
      line.style.fontSize = '11px';
      line.innerHTML = '<span class="muted">다시 판정 중…</span>';
      cell.append(line);
      const ids = [...new Set(olds.map(o => o.id))];
      let failed = '';
      for (const id of ids) {
        const r = await fetch('/api/reviews/' + id + '/rejudge', { method: 'POST' }).catch(() => null);
        if (!r?.ok) failed = (await r?.json().catch(() => null))?.error || '서버 응답 없음';
      }
      if (!tr.isConnected) return;
      try {
        await showSaved(tr, cell, olds, model, a);
      } catch {}
      if (failed) cell.insertAdjacentHTML('beforeend', '<br><span class="muted">다시 판정 실패(옛 결과)</span>');
    };
    await Promise.all(
      Array.from({ length: Math.min(2, rows.length) }, async () => {
        while (next < rows.length) await one(rows[next++]).catch(() => {});
      })
    );
  }
  // 남은 기사 이어서 검토(2026-12-15 담당자 요청): 상한에 걸렸거나 멈춘 뒤 남은 기사를, 기사 찾기(네이버·AI 검색)를 다시 하지 않고
  // 이미 찾은 목록 그대로 이어서 검토한다(찾기 토큰·시간 절약). 한 번에 검토하는 수는 같은 상한을 따른다.
  async function reviewRows(ctx, ks) {
    const { articles, reviewLimit, surveys, model } = ctx,
      status = $('autoStatus'),
      useAi = $('autoAi')?.checked !== false;
    $('autoMore').hidden = true;
    let done = 0,
      fresh = 0,
      serverGone = false;
    const pending = [];
    const rowOf = k => $('autoRows').querySelector(`tr[data-k="${k}"]`);
    // 서버가 잠깐 멈출 때(2026-12-22 로그: 한 기사에서 서버가 다시 켜지는 20초 사이 남은 26건이 모두 502로 '못 읽음'):
    // 502·503·504나 연결 끊김이면 서버가 다시 켜질 때까지 기다렸다가(최대 3분) 그 기사부터 한 번 더 검토한다.
    const serverDown = st => st === 502 || st === 503 || st === 504;
    const lostLink = e => /failed to fetch|networkerror|load failed/i.test(String(e?.message || ''));
    async function waitServer() {
      const until = Date.now() + 180_000;
      while (Date.now() < until && !autoStop) {
        status.textContent = `검토 서버가 잠시 멈췄습니다 — 다시 켜질 때까지 기다리는 중(${Math.round((until - Date.now()) / 1000)}초 남음). 켜지면 그 기사부터 이어서 검토합니다.`;
        try {
          const h = await fetch('/healthz', { cache: 'no-store' });
          if (h.ok) {
            await new Promise(r => setTimeout(r, 3000));
            return true;
          }
        } catch {}
        await new Promise(r => setTimeout(r, 5000));
      }
      return false;
    }
    async function postReview(body) {
      for (let attempt = 0; ; attempt++) {
        let r;
        try {
          r = await fetch('/api/reviews', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
          });
        } catch (e) {
          if (attempt === 0 && lostLink(e) && (await waitServer())) continue;
          if (lostLink(e)) serverGone = true;
          throw e;
        }
        if (serverDown(r.status)) {
          if (attempt === 0 && (await waitServer())) continue;
          serverGone = true;
          throw Error(`검토 서버가 응답하지 않습니다(${r.status})`);
        }
        const data = await r.json().catch(() => ({ error: '서버 응답 ' + r.status }));
        if (!r.ok) throw Error(data.error || '서버 응답 ' + r.status);
        return data;
      }
    }
    for (const k of ks) {
      const a = articles[k],
        key = sameUrl(a.url);
      {
        const box = rowOf(k)?.querySelector('.autopick');
        if (box && !autoStop) {
          box.checked = false;
          box.disabled = true;
        }
      }
      if (autoStop || serverGone) {
        pending.push(k);
        const c = rowOf(k)?.querySelector('.autostate');
        if (c) c.textContent = serverGone ? '검토 안 함(서버 멈춤)' : '검토 안 함(멈춤)';
        continue;
      }
      // 다시 검토(2026-12-30 고침): 여기 오는 기사는 모두 담당자가 체크한 기사다. 이미 검토한 기사도 체크했으면 새로 검토한다
      // (예전엔 저장 결과만 다시 보여 줘 12-24 '다시 검토'가 실제로는 안 됐다). 같은 질문의 AI 답은 서버가 저장해 둔 것을 써서 비용이 거의 없다.
      // 주제가 다른 기사(2026-12-16 담당자 결정: 정당 지지도·차기 대선 후보·차기 총선 기사만 자동 검토)는 검토하지 않고 직접 확인으로.
      // 이미 구글 시트에 적힌 기사 표시(2026-12-23 담당자): 시트를 한 번 읽어 주소·제목이 같은 기사에 '시트에 있음'을 붙이고, [모두 고르기]에서 뺀다(직접 체크하면 검토 가능).
      // 기사 골라 검토(2026-12-16 담당자 요청): 담당자가 직접 고른 기사는 주제·지정일시 표시가 있어도 검토한다(목록에 미리 알려 둠).
      if (!ctx.picked && a.offTopic) {
        rowOf(k).querySelector('.autostate').innerHTML =
          '<span class="badge review">주제 확인 필요</span><br><span class="muted" style="font-size:11px">제목·요약에 정당 지지도·차기 대선 후보·차기 총선 내용이 없어 자동 검토하지 않았습니다 — 필요하면 직접 확인</span>';
        semiButton(rowOf(k), a);
        continue;
      }
      if (!ctx.picked && a.early) {
        rowOf(k).querySelector('.autostate').innerHTML =
          '<span class="badge issue">지정일시 전 게재</span><br><span class="muted" style="font-size:11px">다른 조사이거나 사전 공표일 수 있어 자동 검토하지 않았습니다 — 직접 확인</span>';
        semiButton(rowOf(k), a);
        continue;
      }
      if (fresh >= reviewLimit) {
        pending.push(k);
        rowOf(k).querySelector('.autostate').textContent = '검토 안 함(상한)';
        continue;
      }
      const tr = rowOf(k),
        cell = tr.querySelector('.autostate');
      fresh++;
      cell.textContent = '검토 중…';
      status.textContent = `② 기사 ${k + 1}/${articles.length} 검토 중입니다(한 건에 30초~2분${a.which.length > 1 ? `, 조사 ${a.which.length}개 함께` : ''}): ${a.outlet || a.url}`;
      try {
        const items = a.which.map(s => surveys[s].item);
        // 근거 약한 기사(2026-12-16 담당자): 목록에는 가져오되 AI는 돌리지 않고 규칙만으로 검토한다. 필요하면 그 줄의 [AI 확인]을 누른다.
        const useAiHere = useAi && !a.weak;
        // PDF 보고서(최초 공표가 조사기관 홈페이지 보고서인 경우 등)는 서버가 내려받아 '기사 PDF'로 검토한다.
        const isPdf = /\.pdf(?:$|[?#])/i.test(a.url);
        // 최초 공표 기사와 숫자 비교(2026-12-16): 조사마다 찾은 최초 공표 글을 기준으로 보낸다(이 기사 자신이면 서버가 건너뜀).
        const initialUrls = a.which.map(s => surveys[s].initialUrl || null);
        let body = { url: a.url, kind: a.kind, surveys: items, files: {}, model, ai: useAiHere, initialUrls };
        if (isPdf) {
          const p = await fetch('/api/auto/pdf', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: a.url })
          });
          const pj = await p.json();
          if (!p.ok) throw Error(pj.error);
          body = {
            kind: a.kind,
            surveys: items,
            files: { articlePdf: pj },
            model,
            ai: useAiHere,
            sourceUrl: a.url,
            initialUrls
          };
        }
        const data = await postReview(body);
        for (const s of a.which) surveys[s].before[key] = { id: data.id, created_at: data.created_at };
        // 본문이 거의 없으면(예: '본문 하단 첨부 파일 참조' 게시글) 빨강은 믿을 수 없다 — 판정 대신 직접 확인으로.
        // 속보 첫 판(2026-12-18 로그: 발표 직후 서울경제·한국일보 속보가 제목과 한두 줄뿐일 때 검토돼 초록 3~5개, 기사가 완성된 뒤엔 36~39개):
        // 몇 분 뒤 [다시 검토]를 누르면 기사 사이트를 다시 읽어 새로 검토한다.
        const shortLen = (data.article?.text || '').replace(/\s+/g, '').length;
        if (
          shortLen < 300 ||
          (shortLen < 600 &&
            (isBreaking(a.title || data.article?.title) || isBreaking((data.article?.text || '').slice(0, 200))))
        ) {
          const breaking =
            isBreaking(a.title || data.article?.title) || isBreaking((data.article?.text || '').slice(0, 200));
          cell.innerHTML = `<span class="badge review">${breaking ? '속보 첫 판' : '본문 거의 없음'}(${shortLen}자)</span><br><span class="muted" style="font-size:11px">${breaking ? '기사가 아직 다 쓰이지 않았을 수 있습니다 — 몇 분 뒤 [다시 검토]' : '내용이 첨부 파일에 있는 글일 수 있습니다 — 직접 확인'}</span>`;
          tr.querySelector('.autoopen').innerHTML = `<button type="button">결과 열기</button>`;
          tr.querySelector('.autoopen button').onclick = async () => {
            const x = await fetch('/api/reviews/' + data.id);
            await showReview(await x.json());
          };
          againButton(tr, cell, body);
          semiButton(tr, a);
          done++;
          continue;
        }
        const c = await countsOf(data);
        // 기사에 조사기관 이름·표본 수가 있는지: 함께 검토한 조사 중 하나라도 있으면 있음으로 본다.
        const hints = await Promise.all(
          a.which.map(s =>
            fetch('/api/auto/hints', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ facts: surveys[s].f, text: data.article?.text || '' })
            })
              .then(x => x.json())
              .catch(() => ({}))
          )
        );
        const h = { agency: hints.some(x => x.agency), sample: hints.some(x => x.sample) };
        const doubt = !h.agency
          ? '<br><span class="badge review">조사기관 이름이 기사에 없음 — 이 조사 기사인지 확인</span>'
          : !h.sample
            ? '<br><span class="muted">표본 수는 기사에 없음</span>'
            : '';
        cell.innerHTML = data.notTarget
          ? '<b style="color:#a12525">⛔ 선거 문항 없음</b>'
          : `${badges(c)} ${data.ai?.reason === 'rules_only' ? '<span class="muted" style="font-size:11px">규칙만</span>' : '<span class="aichip">AI 확인함</span>'}${c.detail}${doubt}`;
        if (data.notTarget) { tr.style.opacity = '0.55'; const box = tr.querySelector('input[type=checkbox]'); if (box) box.checked = false; }
        tr.querySelector('.autoopen').innerHTML = `<button type="button">결과 열기</button>`;
        tr.querySelector('.autoopen button').onclick = async () => {
          const x = await fetch('/api/reviews/' + (c.openId || data.id));
          await showReview(await x.json());
          $('comparePanel').scrollIntoView({ block: 'start' });
        };
        if (!data.notTarget) window.sheetButton?.(tr.querySelector('.autoopen'), c.openId || data.id);
        if (data.ai?.reason === 'rules_only') aiButton(tr, data.id, cell, doubt, model);
        if (!data.notTarget) againSemiButton(tr, a, c.gray);
        done++;
      } catch (error) {
        const msg = /failed to fetch|networkerror|load failed/i.test(error.message)
          ? '검토 서버와 연결이 끊겼습니다(failed to fetch)'
          : error.message;
        cell.innerHTML = `<span class="badge review">${serverGone ? '서버 멈춤' : '기사 못 읽음'}</span> <span class="muted" style="font-size:11px">${esc(msg).slice(0, 160)}</span>`;
        if (serverGone) pending.push(k);
        semiButton(tr, a);
      }
    }
    ctx.pending = pending;
    status.textContent = `${serverGone ? '검토 서버가 3분 넘게 멈춰 중단(서버가 켜지면 [남은 기사 이어서 검토])' : autoStop ? '멈춤' : '자동 검토 끝'} · 이번에 ${ks.length}건 중 ${done}건 검토${pending.length ? ` · 남은 기사 ${pending.length}건` : ''} · 모두 "자동 검토 · 사람 확인 전" 결과입니다.`;
    if (pending.length) {
      const b = $('autoMore');
      b.hidden = false;
      b.textContent = `남은 ${pending.length}건 이어서 검토(최대 ${Math.min(pending.length, reviewLimit)}건)`;
    }
    // 멈춰서 검토 안 한 기사는 다시 고를 수 있게 한다.
    for (const k of pending) {
      const box = rowOf(k)?.querySelector('.autopick');
      if (box) box.disabled = false;
    }
    pickCount();
    if (typeof loadHistory === 'function') loadHistory();
  }
  // 기사 골라 검토(2026-12-16 담당자 요청): 찾은 뒤 바로 검토하지 않고, 담당자가 체크한 기사만 목록 순서대로 검토한다.
  // [구글 겹치기 확인](2026-12-23 담당자): 찾은 기사 전부를 시트와 비교해 줄마다 '시트에 이미 있음'/'시트에 없음(새 기사)'을 붙이고,
  // 겹치는 기사는 체크를 풀고 회색 줄. 새 기사를 저절로 체크하지는 않는다(2026-12-29 담당자: '시트 작성 뒤 위로 가 보면 모두 고르기가 눌려 있다' — 단추가 새 기사를 전부 체크하던 것).
  // 시트에 이미 있는 기사 한 줄 표시(겹치기 확인·방금 [시트 작성]한 기사 모두)
  function showInSheet(tr, f) {
    tr.querySelector('.insheet')?.remove();
    const box = tr.querySelector('.autopick');
    if (box) {
      box.checked = false;
      box.dataset.insheet = '1';
    }
    tr.style.background = '#eeeeee';
    tr.children[2].insertAdjacentHTML(
      'beforeend',
      `<span class="insheet"><br><span class="badge review" style="font-size:11px" title="${esc(f.title || '')}">${f.how === 'written' ? '방금 시트에 작성함' : '시트에 이미 있음'} · ${esc(f.checker || '?')} · ${f.row}번째 줄${f.how === 'title' ? ' (제목이 같음)' : ''}${f.registration ? ' · ' + esc(f.registration) : ''}</span></span>`
    );
  }
  // [시트 작성]·[구글 시트에 작성]이 성공하면 sheetlog.js가 부른다: 위 목록의 같은 기사 줄을 바로 '시트에 작성함'으로 바꾼다(2026-12-29 담당자: [구글 겹치기 확인]을 따로 눌러야 알 수 있었음).
  window.markWrittenInList = (url, row, checker, title, before = false) => {
    const key = sameUrl(url);
    lastRun?.articles?.forEach((a, k) => {
      if (sameUrl(a.url) !== key) return;
      const tr = $('autoRows').querySelector(`tr[data-k="${k}"]`);
      if (tr) showInSheet(tr, { how: before ? 'url' : 'written', row, checker, title });
    });
    pickCount();
  };
  async function markInSheet(articles, byButton = false) {
    const btn = $('autoSheetCheck'),
      note = () => {
        let d = $('sheetDupNote');
        if (!d) {
          d = document.createElement('div');
          d.id = 'sheetDupNote';
          d.className = 'summary';
          d.style.marginTop = '6px';
          $('autoFacts').append(d);
        }
        return d;
      };
    if (!articles?.length) {
      note().textContent = '먼저 [기사 찾기]로 기사를 찾아 주세요.';
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '구글 시트 읽는 중…';
    }
    $('autoRows')
      .querySelectorAll('.insheet')
      .forEach(x => x.remove());
    $('autoRows')
      .querySelectorAll('tr')
      .forEach(tr => {
        tr.style.background = '';
        const b = tr.querySelector('.autopick');
        if (b) delete b.dataset.insheet;
      });
    note().textContent = '구글 시트를 읽는 중입니다…';
    try {
      const r = await fetch('/api/sheet/lookup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fresh: byButton, items: articles.map(a => ({ url: a.url, title: a.title })) })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      let dup = 0,
        fresh = 0;
      d.found.forEach((f, k) => {
        const tr = $('autoRows').querySelector(`tr[data-k="${k}"]`);
        if (!tr) return;
        const box = tr.querySelector('.autopick');
        if (f) {
          dup++;
          showInSheet(tr, f);
        } else {
          fresh++;
          tr.children[2].insertAdjacentHTML(
            'beforeend',
            `<span class="insheet"><br><span class="badge good" style="font-size:11px">시트에 없음(새 기사)</span></span>`
          );
        }
      });
      pickCount();
      note().innerHTML = `<b>구글 시트와 비교: 찾은 기사 ${articles.length}건 중 겹침 ${dup}건 · 새 기사 ${fresh}건</b>(겹치는 기사는 회색 줄 · [모두 고르기]에서 빠짐) <span class="muted">시트 ${d.rows.toLocaleString()}줄 확인 (${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })})</span>`;
    } catch (error) {
      note().textContent = '구글 시트와 겹치는지 확인하지 못했습니다: ' + error.message;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '구글 겹치기 확인';
      }
    }
  }
  const pickBoxes = () => [...$('autoRows').querySelectorAll('.autopick')].filter(b => !b.disabled);
  function pickCount() {
    const n = pickBoxes().filter(b => b.checked).length;
    $('autoPickCount').textContent = n ? `${n}건 고름` : '';
    $('autoPickRun').textContent = n ? `고른 기사 ${n}건 검토` : '고른 기사 검토';
  }
  async function runPicked() {
    if (autoRunning || !lastRun) return;
    const ks = pickBoxes()
      .filter(b => b.checked)
      .map(b => Number(b.closest('tr').dataset.k));
    if (!ks.length) {
      alert('검토할 기사를 왼쪽 칸에서 골라 주세요.');
      return;
    }
    autoRunning = true;
    autoStop = false;
    $('autoRun').textContent = '멈추기';
    $('autoStatus').className = '';
    $('autoPickRun').disabled = true;
    for (const k of ks) {
      const c = $('autoRows').querySelector(`tr[data-k="${k}"] .autostate`);
      if (c) c.textContent = '기다리는 중';
    }
    try {
      await reviewRows(lastRun, ks);
    } catch (error) {
      $('autoStatus').className = 'error';
      $('autoStatus').textContent = '실패: ' + error.message;
    } finally {
      autoRunning = false;
      $('autoRun').textContent = FIND_LABEL;
      $('autoPickRun').disabled = false;
      pickCount();
    }
  }
  async function runMore() {
    if (autoRunning || !lastRun?.pending?.length) return;
    autoRunning = true;
    autoStop = false;
    $('autoRun').textContent = '멈추기';
    $('autoStatus').className = '';
    for (const k of lastRun.pending) {
      const c = $('autoRows').querySelector(`tr[data-k="${k}"] .autostate`);
      if (c) c.textContent = '기다리는 중';
    }
    try {
      await reviewRows(lastRun, lastRun.pending);
    } catch (error) {
      $('autoStatus').className = 'error';
      $('autoStatus').textContent = '실패: ' + error.message;
    } finally {
      autoRunning = false;
      $('autoRun').textContent = FIND_LABEL;
    }
  }
  // 조사 한 개의 찾기 결과 한 줄 설명.
  function factsLine(found, label) {
    const f = found.facts;
    return `${label}<b>등록번호 ${esc(f.number || '?')}</b> · ${esc(f.agency || '')} · 조사일 ${esc(f.surveyDays.join(', '))} · ${esc(f.sample || '?')}명<br>최초 공표 매체(_1): ${esc(f.media || '?')} · 지정일시 ${esc(f.designated || '?')} · ${(found.initial || []).map(i => (i.url ? `최초 공표 글 찾음(${esc(i.domain || '')})` : i.error ? (/지정일시/.test(i.error) ? `<span title="${esc(i.error)}">AI가 찾은 최초 공표 글의 날짜가 지정일시와 달라 뺐습니다 — 직접 확인</span>` : '최초 공표 찾기 실패') : `최초 공표 글 못 찾음${i.domain ? ' (매체 주소 ' + esc(i.domain) + ')' : ''} — 직접 확인`)).join(' · ')}<br><span class="muted">${found.seconds}초 · 기사 후보 ${found.articles.length}건 · 네이버 ${found.naver?.state === 'used' ? `${found.naver.count}건(검색 ${found.naver.calls}번, 받은 기사 ${found.naver.raw}건 중${found.naver.dropped ? `, 날짜·표본 수가 다른 조사 기사 ${found.naver.dropped}건 뺌` : ''})` : found.naver?.state === 'no_key' ? '열쇠 없음' : '실패: ' + esc(found.naver?.error || '')} · AI 검색 ${found.aiSkipped ? '안 함(네이버로 찾음 · 토큰 절약)' : found.aiError ? '실패: ' + esc(found.aiError) : `${found.aiCount}건(검색 ${found.searches}번)`}${found.alreadyReviewed ? ` · 이미 검토한 기사 ${found.alreadyReviewed}건은 목록에서 뺌` : ''}</span>`;
  }
  async function runAuto() {
    if (autoRunning) {
      autoStop = true;
      $('autoRun').textContent = '멈추는 중…';
      return;
    }
    const status = $('autoStatus');
    status.className = '';
    try {
      const grouped = currentSurveyGroups();
      if (grouped.problems.length) throw Error(grouped.problems.join(' '));
      if (!grouped.surveys.length) throw Error('등록현황·질문지 PDF를 올려 주세요.');
      // 조사 여러 개도 받는다(2026-12-16 담당자 요청). 조사마다 등록현황·질문지 한 쌍이 있어야 한다(결과통계표는 선택).
      grouped.surveys.forEach((survey, s) => {
        if (!survey.registration || !survey.questionnaire)
          throw Error(`${grouped.surveys.length > 1 ? `조사 ${s + 1}: ` : ''}등록현황·질문지 PDF를 올려 주세요.`);
      });
      autoRunning = true;
      autoStop = false;
      $('autoRun').textContent = '멈추기';
      $('autoMore').hidden = true;
      $('autoPick').hidden = true;
      lastRun = null;
      const surveys = [];
      for (const survey of grouped.surveys) {
        const item = {};
        for (const role of FILE_ROLES)
          if (survey[role]) item[role] = { name: survey[role].file.name, base64: await fileBase64(survey[role].file) };
        surveys.push({ item });
      }
      const many = surveys.length > 1;
      const model = $('aiModel').value || undefined,
        t0 = Date.now();
      const tick = setInterval(() => {
        status.textContent = `① 등록현황을 읽고 네이버 뉴스·AI 검색으로 기사를 찾는 중입니다${many ? `(조사 ${surveys.length}개)` : ''}(1~3분)… ${Math.round((Date.now() - t0) / 1000)}초`;
      }, 1000);
      let list;
      // 조사가 많으면(최대 12개) 네이버 검색이 한꺼번에 몰리지 않게 3개씩 찾는다(2026-12-21).
      try {
        list = await mapThree(surveys, async (sv, s) => {
          const r = await fetch('/api/auto/find', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ registration: sv.item.registration, model })
          });
          const found = await r.json();
          if (!r.ok) throw Error(`${many ? `조사 ${s + 1}: ` : ''}${found.error}`);
          return found;
        });
      } finally {
        clearInterval(tick);
      }
      list.forEach((found, s) => {
        surveys[s].f = found.facts;
        surveys[s].initialUrl = (found.initial || []).find(i => i.url)?.url || null;
      });
      if (many) {
        const numbers = list.map(x => x.facts.number).filter(Boolean);
        if (new Set(numbers).size !== numbers.length)
          throw Error('같은 등록번호의 조사가 두 번 올라왔습니다. 조사마다 다른 PDF를 올려 주세요.');
      }
      const articles = mergeFound(list),
        reviewLimit = list[0].reviewLimit;
      $('autoFacts').innerHTML =
        list
          .map((found, s) => factsLine(found, many ? `<b>조사 ${s + 1}</b> · ` : ''))
          .join('<hr style="border:0;border-top:1px solid #ddd;margin:6px 0">') +
        `<br><span class="muted">${many ? `조사 ${surveys.length}개 합쳐 기사 ${articles.length}건(같은 기사는 한 번만, 여러 조사가 함께 찾은 기사는 그 조사들을 함께 검토) · ` : ''}${articles.some(a => a.offTopic) ? `주제(정당 지지도·차기 대선 후보·차기 총선)가 안 보이는 기사 ${articles.filter(a => a.offTopic).length}건은 맨 뒤 · ` : ''}검토할 기사를 골라 주세요(한 번에 최대 ${reviewLimit}건 — 넘으면 [남은 기사 이어서 검토] 단추로, 기사 찾기를 다시 하지 않음)</span>`;
      const anyReviewed = list.some(x => x.alreadyReviewed);
      // 이미 검토한 기사는 목록에서 빠진다(2026-12-14 담당자 결정). 몇 건이 빠졌는지 목록 바로 위에 크게 알린다(2026-12-16: '하나도 못 찾았다'로 보임).
      {
        const skipped = list.reduce((n, x) => n + (x.alreadyReviewed || 0), 0);
        if (skipped)
          $('autoFacts').insertAdjacentHTML(
            'beforeend',
            `<div class="summary" style="margin-top:6px"><b>이 조사로 이미 검토한 기사 ${skipped}건은 다시 검토하지 않아 목록에서 뺐습니다.</b> 지난 결과는 화면 맨 아래 '관리자 보기'의 검토 History에서 볼 수 있습니다.</div>`
          );
      }
      // 제한 보류 중(2026-12-16 담당자)이면 알린다.
      if (list.some(x => x.strict === false))
        $('autoFacts').insertAdjacentHTML(
          'beforeend',
          '<div class="summary" style="margin-top:6px"><b>제한 보류 중:</b> 네이버가 찾은 기사를 요약 내용으로 거르지 않고, 주제(정당·대선·총선·대통령)로도 거르지 않습니다. 이미 검토한 기사는 저장된 결과로 보여 줍니다(다시 검토하지 않음). <b>근거가 약한 기사는 목록 뒤쪽이며 AI 없이 규칙만으로 검토합니다</b> — 필요한 기사만 그 줄의 [AI 확인]을 누르세요.</div>'
        );
      $('autoRows').innerHTML =
        articles.map((a, k) => row(a, k, many)).join('') ||
        `<tr><td colspan="5">${anyReviewed ? '새로 찾은 기사가 없습니다(찾은 기사는 모두 이미 검토함).' : '기사를 찾지 못했습니다.'} 반자동 모드로 직접 주소를 넣어 주세요.</td></tr>`;
      $('autoPanel').hidden = false;
      // 이어서 하기(12-14): 같은 등록번호로 이미 검토한 기사는 다시 검토하지 않고(AI도 안 씀) 저장된 결과만 보여 준다. 상한은 새로 검토한 기사만 센다.
      await Promise.all(
        surveys.map(async sv => {
          sv.before = await fetch('/api/auto/reviewed', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ number: sv.f.number, urls: articles.map(a => a.url) })
          })
            .then(x => (x.ok ? x.json() : {}))
            .then(x => x.reviewed || {})
            .catch(() => ({}));
        })
      );
      lastRun = { articles, reviewLimit, surveys, model, pending: [], picked: true };
      // 이미 검토한 기사는 저장된 결과를 바로 보여 주고(AI·접속 안 함), 나머지는 담당자가 고를 때까지 기다린다.
      const rowOf = k => $('autoRows').querySelector(`tr[data-k="${k}"]`);
      const staleRows = [];
      for (const [k, a] of articles.entries()) {
        const tr = rowOf(k),
          cell = tr.querySelector('.autostate'),
          box = tr.querySelector('.autopick'),
          key = sameUrl(a.url);
        const olds = a.which.map(s => surveys[s].before[key]);
        // 다시 검토(2026-12-24 담당자 "한 번 검토해도 또 검토할 수 있게"): 체크 상자는 잠그지 않고 비워 둔다 — 담당자가 체크해야만 다시 검토(비용).
        if (olds.every(Boolean)) {
          try {
            await showSaved(tr, cell, olds, model, a);
            // 옛 판 프로그램 결과(2026-12-30 담당자: "한 번 AI가 돌렸어도 지금 업데이트된 것이 다 적용되게"): 판정 규칙이 바뀐 뒤의 저장 결과는
            // 체크해 두어 [고른 기사 검토]로 최신 규칙으로 다시 판정한다. AI 답은 서버에 저장된 것을 다시 써 비용이 거의 없다.
            box.checked = false;
            box.dataset.reviewed = '1';
            // 옛 판 프로그램 결과(2026-12-30 담당자: "이전에 AI 돌렸던 것도 선거 문항이 있는지 · 업데이트한 것을 다 적용"): 목록을 보여 준 뒤
            // 서버가 저장된 PDF·본문·그림으로 최신 규칙(선거 문항 판단 포함) 다시 판정을 하고 줄을 새 결과로 바꾼다(아래 rejudgeRows).
            if (olds.some(o => o.stale)) staleRows.push({ tr, cell, olds, a });
            continue;
          } catch {}
        }
        cell.innerHTML = a.offTopic
          ? '<span class="badge review">주제 확인 필요</span><br><span class="muted" style="font-size:11px">제목·요약에 정당 지지도·차기 대선 후보·차기 총선 내용이 없음 — 고르면 검토</span>'
          : a.early
            ? '<span class="badge issue">지정일시 전 게재</span><br><span class="muted" style="font-size:11px">다른 조사이거나 사전 공표일 수 있음 — 고르면 검토</span>'
            : `<span class="muted">고르면 검토${a.weak ? ' (근거 약함 · AI 없이 규칙만)' : ''}</span>`;
      }
      markInSheet(articles);
      // 선거 문항 미리 알림(2026-12-29 담당자 요청, electioncheck.js): 아직 검토하지 않은 기사의 본문만 읽어 선거 문항이 있는지 줄마다 표시.
      window.precheckElection?.(
        articles.map((a, k) => ({ a, tr: rowOf(k) })).filter(x => x.tr && x.tr.querySelector('.autopick')?.dataset.reviewed !== '1')
      );
      $('autoPick').hidden = !articles.length;
      pickCount();
      $('autoRows').onchange = e => {
        if (e.target.classList.contains('autopick')) pickCount();
      };
      status.textContent = `기사 ${articles.length}건을 찾았습니다. 검토할 기사를 왼쪽 칸에서 골라 [고른 기사 검토]를 누르세요.${staleRows.length ? ` 이미 검토한 기사 중 ${staleRows.length}건은 옛 판 규칙 결과라 최신 규칙으로 다시 판정하는 중입니다(기사 사이트에 다시 접속하지 않음).` : ''}`;
      rejudgeRows(staleRows, model);
    } catch (error) {
      status.className = 'error';
      status.textContent = '실패: ' + error.message;
    } finally {
      autoRunning = false;
      $('autoRun').textContent = FIND_LABEL;
    }
  }
  fetch('/api/auto/available')
    .then(r => (r.ok ? r.json() : null))
    .then(info => {
      if (!info?.on) return;
      $('modeBar').hidden = false;
      document.querySelectorAll('.modebtn').forEach(
        b =>
          (b.onclick = () => {
            if (!autoRunning) setMode(b.dataset.mode);
          })
      );
      $('autoRun').onclick = runAuto;
      $('autoMore').onclick = runMore;
      $('autoRun').textContent = FIND_LABEL;
      $('autoPickRun').onclick = runPicked;
      $('autoSheetCheck').onclick = () => markInSheet(lastRun?.articles, true);
      $('autoPickAll').onclick = () => {
        pickBoxes().forEach(b => {
          if (!b.dataset.insheet && !b.dataset.notTarget) b.checked = true; // 선거 문항 없는 기사(12-29)는 고르지 않음
        });
        pickCount();
      };
      $('autoPickNone').onclick = () => {
        pickBoxes().forEach(b => (b.checked = false));
        pickCount();
      };
      setMode('semi');
    })
    .catch(() => {});
})();
