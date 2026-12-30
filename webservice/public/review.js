// 검토 화면의 주 코드(2026-12-28 index.html 안에서 꺼냄 — 내용 그대로, 줄 정리만). 결과 표시·PDF 보기·기사 색칠·수정·의견.
const pdfjs = window.pdfjsLib;
if (pdfjs) pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.js';
let current = null,
  selected = null,
  pdfDoc = null,
  pdfPage = 1,
  pdfScale = 1.2,
  pdfFit = true,
  articleScale = 1.1,
  pdfAnchor = null,
  renderSerial = 0;
const $ = id => document.getElementById(id);
// 지우기 전 한 번 더 묻기(2026-11-26): 앱 안 브라우저 등은 확인 창(confirm)을 띄우지 않고 바로 '취소'로 처리해
// ✕가 먹히지 않았다. 화면 안에서 버튼을 '정말 지우기'로 바꾸고, 10초 안에 한 번 더 누르면 지운다.
function confirmInline(button, label, run, onArm) {
  if (button.dataset.armed) {
    delete button.dataset.armed;
    button.disabled = true;
    run();
    return;
  }
  const old = button.textContent;
  button.dataset.armed = '1';
  button.textContent = label;
  button.classList.add('armed');
  onArm?.();
  setTimeout(() => {
    if (button.isConnected && button.dataset.armed) {
      delete button.dataset.armed;
      button.textContent = old;
      button.classList.remove('armed');
    }
  }, 10000);
}
// 저장된 검토 열기(2026-12-30 담당자: "AI가 검토한 부분이라도 업데이트한 것을 다 적용"): 옛 판 프로그램 결과(stale)면
// 서버가 저장된 PDF·본문·그림으로 최신 규칙 다시 판정(선거 문항 판단 포함)을 한 뒤 새 결과를 돌려준다. 실패하면 옛 결과를 그대로 연다.
async function loadReview(id) {
  const response = await fetch('/api/reviews/' + id);
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '검토 이력을 열지 못했습니다.');
  if (!data.stale) return data;
  const status = document.getElementById('status');
  if (status) status.textContent = '옛 판 결과라 최신 규칙으로 다시 판정하는 중입니다(기사 사이트에 다시 접속하지 않음, 몇 초~1분)…';
  try {
    const again = await fetch('/api/reviews/' + id + '/rejudge', { method: 'POST' });
    if (again.ok) return await again.json();
  } catch {}
  finally { if (status) status.textContent = ''; }
  return data;
}
function esc(s) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}
// 2026-12-22 담당자: "빨강은 틀린 거야(기사 숫자와 PDF 숫자가 다름)" — 누락 의심은 빨강이 아니라 주황(missing)으로 따로 보인다.
function statusClass(s) {
  return s === '누락 의심'
    ? 'missing'
    : s === '수치 불일치' || s === '내용 불일치'
      ? 'issue'
      : s === '충족·일치'
        ? 'good'
        : s === '비해당'
          ? 'na'
          : 'review';
}
function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
const FILE_ROLES = ['registration', 'questionnaire', 'statistics'],
  chosenFiles = { registration: [], questionnaire: [], statistics: [] },
  fileAssignments = {};
let fileSerial = 0;
async function start() {
  const button = $('run');
  const status = $('status');
  const url = $('url').value.trim();
  const initialUrl = $('initialUrl')?.value.trim() || '';
  const initialText = $('initialText')?.value.trim() || '';
  const kind = $('kind').value;
  const articleText = $('pasteText').value.trim();
  const articleFiles = url || articleText ? [] : ['articlePdf', 'articleHtml'].map(role => [role, $(role).files[0]]);
  button.disabled = true;
  renderSurveyInputs();
  status.className = '';
  try {
    if (!url && !articleText && !articleFiles.some(([, file]) => file))
      throw Error('기사 URL을 입력하거나 기사 본문을 붙여 넣으세요.');
    if (url && !/^https?:\/\//i.test(url)) throw Error('http:// 또는 https://로 시작하는 기사 URL을 입력하세요.');
    if (initialUrl && !/^https?:\/\//i.test(initialUrl))
      throw Error('최초 공표 기사 주소는 http:// 또는 https://로 시작해야 합니다.');
    // 2026-11-27: 배포 중이거나 연결이 잠깐 끊겨 파일 묶기 도구(surveygroups.mjs)를 못 불러오면 화면이 계속 실패했다. 누를 때 다시 불러온다.
    if (!window.groupSurveyFiles) {
      try {
        window.groupSurveyFiles = (await import('/surveygroups.mjs?retry=' + Date.now())).groupSurveyFiles;
      } catch {
        throw Error(
          '화면 구성 파일을 불러오지 못했습니다. 로그인이 풀렸거나 연결이 잠시 끊겼을 수 있습니다. 새로고침(F5)한 뒤 다시 눌러 주세요.'
        );
      }
    }
    const grouped = currentSurveyGroups();
    if (grouped.problems.length) throw Error(grouped.problems.join(' '));
    status.textContent =
      grouped.surveys.length > 1
        ? `기사와 조사 ${grouped.surveys.length}개의 PDF 수치를 대조 중입니다…`
        : '기사 본문과 PDF 수치를 대조 중입니다…';
    const encode = async file => {
      if (file.size > 20 * 1024 * 1024) throw Error(file.name + '은 20MB를 초과합니다.');
      return { name: file.name, base64: await fileBase64(file) };
    };
    const surveys = [];
    for (const survey of grouped.surveys) {
      const item = {};
      for (const role of FILE_ROLES) if (survey[role]) item[role] = await encode(survey[role].file);
      surveys.push(item);
    }
    const files = {};
    for (const [role, file] of articleFiles) if (file) files[role] = await encode(file);
    // 진행 상황(2026-11-27): 1초마다 서버에 지금 단계를 물어 '무엇을 하는 중인지·몇 초째인지'를 보여 준다.
    const progressId = (
      crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)
    ).replace(/[^\w-]/g, '');
    const waiting = status.textContent,
      clockStart = Date.now();
    // 먼저 보여 주기(2026-12-05 속도): 숫자 대조가 끝나면 AI를 기다리지 않고 프로그램 판정을 먼저 그린다.
    // AI 확인이 끝나면 같은 검토 번호의 최종 결과로 바꾼다(보던 PDF 쪽·고른 항목은 그대로).
    let finalArrived = false,
      previewAsked = false,
      previewShown = null;
    progressTimer = setInterval(async () => {
      const p = await fetch('/api/progress/' + progressId)
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null);
      const seconds = p && !p.unknown ? p.elapsed : Math.round((Date.now() - clockStart) / 1000);
      if (p?.preview && !previewAsked) {
        previewAsked = true;
        const d = await fetch('/api/progress/' + progressId + '/preview')
          .then(r => (r.ok ? r.json() : null))
          .catch(() => null);
        if (d && !finalArrived) {
          previewShown = showReview(d).catch(() => {});
          await previewShown;
        }
      }
      if (finalArrived) return;
      status.textContent =
        (previewShown
          ? '프로그램 판정을 먼저 보여 드립니다(AI 확인 전이라 회색이 초록·빨강으로 바뀔 수 있음).'
          : waiting) +
        ' ' +
        progressLabel(p) +
        ' (' +
        seconds +
        '초)';
    }, 1000);
    const response = await fetch('/api/reviews', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url,
        kind,
        surveys,
        files,
        articleText: articleText || undefined,
        initialUrl: initialUrl || undefined,
        initialText: initialText || undefined,
        progressId,
        model: $('aiModel').value || undefined
      })
    });
    clearInterval(progressTimer);
    finalArrived = true;
    const data = await response.json();
    if (!response.ok) {
      if (current?.preview) {
        current = null;
        $('resultPanel').hidden = true;
        $('comparePanel').hidden = true;
        $('inputPanel').classList.remove('collapsed');
      }
      throw Error(data.error);
    }
    status.textContent = '검토가 끝났습니다. 결과와 PDF를 화면에 그리는 중입니다…';
    const renderStart = performance.now();
    if (previewShown) await previewShown;
    if (current?.preview && current.id === data.id)
      await showReview(data, { role: $('pdfRole').value, page: pdfPage, findingId: selected?.id });
    else await showReview(data);
    const render = Math.round(performance.now() - renderStart);
    await loadHistory();
    // 단계별 시간(2026-11-22): 기사 수집·PDF 추출은 동시에 진행되어 합이 전체보다 클 수 있다.
    const t = data.timings || {},
      sec = ms => (ms / 1000).toFixed(1) + '초';
    const steps = [
      ['기사 수집', t.article],
      ['PDF 추출', t.pdf],
      ['수치 대조', t.compare],
      ['AI 표 읽기', t.aipages],
      ['AI 확인', t.ai],
      ['화면 표시', render]
    ]
      .filter(([, ms]) => ms != null)
      .map(([name, ms]) => name + ' ' + sec(ms))
      .join(' · ');
    console.info('[검토 시간]', { ...t, render });
    status.textContent = '검토 완료 · ' + new Date(data.created_at).toLocaleString() + (steps ? ' · ' + steps : '');
  } catch (error) {
    status.className = 'error';
    status.textContent = '실패: ' + error.message;
    // 사이트가 막혀 기사를 못 불러왔으면 붙여넣기 칸으로 안내한다(2026-12-07).
    if (/본문 붙여넣기/.test(error.message) && !$('pasteText').value.trim()) {
      $('pasteField').scrollIntoView({ block: 'center' });
      $('pasteText').focus();
    }
  } finally {
    clearInterval(progressTimer);
    button.disabled = false;
    renderSurveyInputs();
  }
}
let progressTimer = null;
// 동시에 여러 단계가 돌 때는 가장 오래 걸리는 단계를 보여 준다.
function progressLabel(p) {
  const a = new Set(p?.active || []);
  if (a.has('aipages') || a.has('aipages_render')) return '— AI가 결과표 그림을 읽는 중입니다(처음 보는 표는 20~30초).';
  if (['ai', 'ai_confirm', 'ai_images', 'ai_numeric', 'ai_answer'].some(x => a.has(x)))
    return '— AI가 회색 숫자와 그림 숫자를 확인하는 중입니다.';
  if (a.has('article') && a.has('pdf')) return '— 기사 본문과 PDF를 읽는 중입니다.';
  if (a.has('article')) return '— 기사 본문을 읽는 중입니다.';
  if (a.has('pdf')) return '— PDF를 읽는 중입니다.';
  if (a.has('compare')) return '— 숫자를 대조하는 중입니다.';
  if (a.has('ai_evidence')) return '— AI가 근거 구절을 찾는 중입니다.';
  return p && !p.unknown ? '— 결과를 정리하는 중입니다.' : '';
}
function placeBox(el, [x0, y0, x1, y1]) {
  const pad = 4;
  el.style.left = x0 * pdfScale - pad + 'px';
  el.style.top = y0 * pdfScale - pad + 'px';
  el.style.width = (x1 - x0) * pdfScale + pad * 2 + 'px';
  el.style.height = (y1 - y0) * pdfScale + pad * 2 + 'px';
}
function drawPdfMarks() {
  const layer = $('pdfMarks');
  layer.innerHTML = '';
  if (!current) return;
  const role = $('pdfRole').value;
  for (const f of current.findings) {
    const k = markClass(f.status);
    if (k === 'review' || k === 'na' || !f.pdf?.rect || f.pdf.role !== role || f.pdf.page !== pdfPage || f === selected)
      continue;
    const d = document.createElement('div');
    d.className = 'pdfbox mini ' + k;
    placeBox(d, f.pdf.rect);
    d.title = f.detail;
    for (const r of f.pdf.extraRects || []) {
      const e = document.createElement('div');
      e.className = 'pdfbox mini ' + k;
      placeBox(e, r);
      e.title = f.detail;
      layer.appendChild(e);
    }
    if (k === 'issue') {
      const t = document.createElement('span');
      t.className = 'pdftag';
      t.textContent = '기사 ' + (f.article?.quote || '');
      d.appendChild(t);
    }
    layer.appendChild(d);
  }
  drawFindMarks(layer);
}
function outsidePdf(f) {
  return !!f.outsidePdf && !/충족·일치|불일치/.test(f.status);
}
// 어림 표현(2026-12-22 담당자 결정 '가'): "20%대·40% 안팎·30% 아래로"는 PDF 칸 하나와 비교할 수 없는 말이라 '못 읽은 회색'과 따로 보인다(판정은 그대로).
function approxNum(f) {
  return f.status === '추가 확인 필요' && !outsidePdf(f) && f.comparisonReason === 'approximate_expression';
}
function findingClass(f) {
  return outsidePdf(f) ? 'outside' : approxNum(f) ? 'approx' : markClass(f.status);
}
function markClass(s) {
  return s === '충족·일치'
    ? 'good'
    : s === '누락 의심'
      ? 'missing'
      : s === '수치 불일치' || s === '내용 불일치'
        ? 'issue'
        : s === '비해당'
          ? 'na'
          : 'review';
}
// 조사 여러 개 합쳐 보기(2026-12-29 담당자: "17426·17427 두 개를 쓰면 탭을 바꿀 때마다 회색·보라가 바뀌어 번갈아 읽어야 한다 → 결과도 다 합쳐서"):
// 같은 기사 숫자(본문 같은 자리, 그림은 같은 그림·같은 이름·같은 값)마다 조사들의 판정 중 가장 확실한 것을 고른다.
// 초록 > 빨강 > 회색(누락 의심 포함) > 어림 표현 > 연보라(PDF에 없음·다른 조사 숫자) > 비해당. 같으면 앞(지금 탭) 조사.
// 예: 17426이 '다른 조사 숫자(연보라)'로 넘긴 숫자를 17427이 초록으로 맞췄으면 초록(17427 번호표).
// 점검 항목(①~⑫ 등 숫자 아닌 것)은 조사마다 따로라 합치지 않고 조사별로 모두 보인다.
const MERGE_RANK = { good: 5, issue: 4, missing: 3, review: 3, approx: 2, outside: 1, na: 0 };
function mergeKey(f, text) {
  if (f.image) return `img:${f.image.index}:${f.image.label || ''}:${f.image.raw}`;
  if (f.id.startsWith('number-') && f.article && f.article.end > f.article.start && f.article.end <= text.length)
    return `txt:${f.article.start}:${f.article.end}`;
  return null;
}
// entries: [{ id, text, findings }] — 첫째가 지금 탭. 돌려주는 것: [{ f, survey, surveys, cls }] (surveys: 같은 판정을 낸 조사들)
function mergeSurveyFindings(entries) {
  const base = entries[0]?.text || '',
    byKey = new Map(),
    out = [];
  for (const e of entries) {
    for (const f of e.findings || []) {
      const key = e.text === base ? mergeKey(f, base) : null,
        cls = findingClass(f);
      const hit = key && byKey.get(key);
      if (!hit) {
        const x = { f, survey: e.id, surveys: [e.id], cls };
        if (key) byKey.set(key, x);
        out.push(x);
      } else if (MERGE_RANK[cls] > MERGE_RANK[hit.cls]) Object.assign(hit, { f, survey: e.id, surveys: [e.id], cls });
      else if (MERGE_RANK[cls] === MERGE_RANK[hit.cls] && (cls === 'good' || cls === 'issue')) hit.surveys.push(e.id);
    }
  }
  return out;
}
// 지금 화면의 판정 목록: 조사가 여럿이고 다른 조사 결과를 다 불러왔으면 합친 것, 아니면 지금 조사 것만.
function viewFindings() {
  const members = current.group?.members || [];
  const mine = { id: current.id, text: current.article.text || '', findings: current.findings };
  if (members.length < 2 || members.some(m => m.id !== current.id && !groupFindings.has(m.id)))
    return current.findings.map(f => ({ f, survey: current.id, surveys: [current.id], cls: findingClass(f) }));
  return mergeSurveyFindings([
    mine,
    ...members.filter(m => m.id !== current.id).map(m => ({ id: m.id, ...groupFindings.get(m.id) }))
  ]);
}
const isMerged = () => (current.group?.members || []).length > 1 && viewFindings().some(x => x.survey !== current.id);
function articleImageHtml(image) {
  const items = viewFindings().filter(x => x.f.image?.index === image.index);
  const chip = ({ f, survey, surveys }) =>
    survey === current.id
      ? `<mark id="mark-${esc(f.id)}" class="mark ${findingClass(f)}${f.aiConfirmed ? ' ai' : ''}" title="${esc(f.detail)}">${esc((f.image.label ? f.image.label + ' ' : '') + f.image.raw)}</mark>${tagList(surveys, findingClass(f))}`
      : `<mark id="mark-other-${esc(survey)}-${esc(f.id)}" class="mark ${findingClass(f)} othersurvey${f.aiConfirmed ? ' ai' : ''}" data-survey="${esc(survey)}" data-fid="${esc(f.id)}" title="${esc(f.detail)}">${esc((f.image.label ? f.image.label + ' ' : '') + f.image.raw)}</mark>${tagList(surveys, findingClass(f))}`;
  const good = items.filter(({ f }) => f.status === '충족·일치'),
    past = items.filter(({ f }) => f.status !== '충족·일치' && outsidePdf(f)),
    check = items.filter(({ f }) => f.status !== '충족·일치' && !outsidePdf(f));
  const sum = items.length
    ? `<div class="imgsum"><b>AI가 이 그림에서 숫자 ${items.length}개를 읽었습니다</b> · 결과표와 일치 ${good.length}개 · 이번 PDF에 없는 값 ${past.length}개 · 직접 확인 ${check.length}개</div>`
    : '';
  const nums =
    sum +
    (check.length ? `<div class="imgnums"><b>직접 확인 ${check.length}개</b>${check.map(chip).join('')}</div>` : '') +
    (good.length
      ? `<details class="imgok" open><summary>결과표와 일치 ${good.length}개</summary><div class="imgnums">${good.map(chip).join('')}</div></details>`
      : '') +
    (past.length
      ? `<details class="imgok out"${good.length || check.length ? '' : ' open'}><summary>이번 PDF에 없는 값(지난 시점·다른 조사) ${past.length}개</summary><div class="imgnums">${past.map(chip).join('')}</div></details>`
      : '');
  const photo = !items.length && /사진/.test(image.note || '');
  return `<figure class="artimg"><img src="/api/reviews/${esc(current.id)}/images/${Number(image.index)}" alt="${esc(image.alt || image.caption || '기사 그림 ' + (image.index + 1))}" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'imgnote',textContent:'저장 공간을 아끼려고 3일 지난 기사 그림은 지웠습니다. 그림 판정 결과는 아래에 그대로 있습니다.'}))"><figcaption><b>그림 ${Number(image.index) + 1}</b>${image.caption ? ' · ' + esc(image.caption) : ''}</figcaption>${nums}${photo ? '<div class="imgphoto">사진으로 보여 숫자 대조 대상이 아닙니다.</div>' : image.note ? `<div class="imgnote">${esc(image.note)}</div>` : ''}</figure>`;
}
// 초록·빨강 숫자 옆 조사 번호표(조사가 여럿일 때만)
function tagList(surveys, cls) {
  if ((current.group?.members || []).length < 2 || !/^(good|issue)$/.test(cls)) return '';
  return surveys.map(svTag).join('');
}
function renderArticle() {
  const text = current.article.text || '';
  const inText = f => f.article && f.article.end > f.article.start && f.article.end <= text.length;
  // 합쳐 보기(2026-12-29): 숫자는 조사들의 판정을 합친 것, 숫자 아닌 항목(조사기관 이름 등)은 지금 탭 조사 것만 칠한다.
  // 다른 조사 판정을 쓴 숫자는 점선 테두리 — 누르면 그 조사 탭·PDF로 바뀐다.
  const all = viewFindings()
    .filter(({ f, survey }) => inText(f) && !f.image && (survey === current.id || f.id.startsWith('number-')))
    .map(({ f, survey, surveys }) => {
      const kind =
        findingClass(f) +
        (f.aiConfirmed ? ' ai' : '') +
        (f.answerConfirmed ? ' answer' : '') +
        (f.initialCompare ? ' init-' + f.initialCompare.state : '');
      const other = survey !== current.id ? groupFindings.get(survey) : null;
      return other
        ? {
            start: f.article.start,
            end: f.article.end,
            id: `other-${survey}-${f.id}`,
            kind: kind + ' othersurvey',
            number: true,
            survey,
            surveys,
            fid: f.id,
            label: other.label,
            short: other.short,
            cls: findingClass(f)
          }
        : { start: f.article.start, end: f.article.end, id: f.id, kind, number: f.id.startsWith('number-'), surveys, cls: findingClass(f) };
    });
  const taken = [];
  for (const r of [...all.filter(r => r.number), ...all.filter(r => !r.number)])
    if (!taken.some(t => r.start < t.end && t.start < r.end)) taken.push(r);
  const ranges = taken.sort((a, b) => a.start - b.start);
  const images = [...(current.article.images || [])].sort((a, b) => a.offset - b.offset);
  let nextImage = 0;
  const plain = (from, to) => {
    let html = '',
      at = from;
    while (nextImage < images.length && images[nextImage].offset <= to) {
      const spot = Math.max(at, images[nextImage].offset);
      html += esc(text.slice(at, spot)) + articleImageHtml(images[nextImage++]);
      at = spot;
    }
    return html + esc(text.slice(at, to));
  }; // 2026-12-06 담당자 의견 "어떤 초록색이 17383 것인지 17378 것인지, 버튼 누를 필요 없이": 조사가 여럿이면 초록·빨강 숫자마다
  // 그 판정을 낸 조사의 등록번호를 조사별 색 이름표로 붙인다. 두 조사 모두에서 같은 자리가 맞으면(공통 문장) 이름표 둘.
  const tagsFor = r => tagList(r.surveys || [], r.cls);
  let output = '',
    pos = 0;
  for (const r of ranges) {
    if (r.start < pos || r.end > text.length) continue;
    output += plain(pos, r.start);
    output += r.survey
      ? `<mark id="mark-${esc(r.id)}" class="mark ${r.kind}" data-survey="${esc(r.survey)}" data-fid="${esc(r.fid)}" title="${esc(r.label)} 조사의 숫자 — 누르면 그 조사로 바뀝니다">${esc(text.slice(r.start, r.end))}</mark>${tagsFor(r)}`
      : `<mark id="mark-${esc(r.id)}" class="mark ${r.kind}">${esc(text.slice(r.start, r.end))}</mark>${tagsFor(r)}`;
    pos = r.end;
  }
  output += plain(pos, text.length);
  $('articleText').innerHTML = output;
  $('articleText')
    .querySelectorAll('mark')
    .forEach(m => {
      m.style.cursor = 'pointer';
      m.onclick = () =>
        m.dataset.survey ? openSurveyTab(m.dataset.survey, m.dataset.fid) : selectFinding(m.id.slice(5), true);
    });
  $('articleText').style.fontSize = 14 * articleScale + 'px';
}
// D5(2026-12-03 담당자 결정, "인용모드(5개), 최초공표모드(12개) 이거 있으면 표시하자 체크표시로"): 이 검토 모드의 점검 항목을
// 결과표 위에 한눈에 보이게 ✓(충족·일치) ✗(불일치) !(누락 의심, 12-22 주황으로 따로) ?(추가 확인 필요) –(비해당)로 표시한다. 누르면 그 항목으로 간다.
const CK = {
  good: ['✓', '충족'],
  issue: ['✗', '문제'],
  missing: ['!', '누락 의심'],
  review: ['?', '확인 필요'],
  na: ['–', '비해당']
};
// 2026-12-06: 조사가 여럿이면 점검 항목도 조사마다 한 줄씩 함께 보여 준다(탭을 누르지 않아도 비교).
function renderChecklist() {
  const box = $('checklistBox'),
    items = current.findings.filter(f => f.id.startsWith('check-'));
  if (!items.length) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const members = current.group?.members || [];
  const rows =
    members.length < 2
      ? [{ id: current.id, items }]
      : members
          .map(m => ({
            id: m.id,
            items: (m.id === current.id ? current.findings : groupFindings.get(m.id)?.findings || []).filter(f =>
              f.id.startsWith('check-')
            )
          }))
          .filter(r => r.items.length);
  const count = k => items.filter(f => statusClass(f.status) === k).length;
  const list = row =>
    `<ul>${row.items
      .map(f => {
        const k = statusClass(f.status);
        return `<li data-survey="${esc(row.id)}" data-id="${esc(f.id)}" title="${esc(f.status)}: ${esc(f.detail || '')}"><span class="mark ck-${k}" aria-label="${CK[k][1]}">${CK[k][0]}</span><span>${esc(f.item)}${k === 'good' ? '' : ` <span class="why">(${esc(f.status)})</span>`}</span></li>`;
      })
      .join('')}</ul>`;
  box.innerHTML = `<div class="cktitle">${current.kind === 'initial' ? '최초 공표·보도' : '인용 공표·보도'} 점검 항목 ${items.length}개 <span class="muted">${members.length < 2 ? `· ✓ ${count('good')} · ✗ ${count('issue')}${count('missing') ? ` · ! ${count('missing')}` : ''} · ? ${count('review')}${count('na') ? ` · – ${count('na')}` : ''}` : '· 조사마다 한 줄'}</span></div>${members.length < 2 ? list(rows[0]) : rows.map(row => `<div class="ckrow">${svTag(row.id)}${list(row)}</div>`).join('')}`;
  box
    .querySelectorAll('li')
    .forEach(
      li =>
        (li.onclick = () =>
          li.dataset.survey && li.dataset.survey !== current.id
            ? openSurveyTab(li.dataset.survey, li.dataset.id)
            : selectFinding(li.dataset.id, true))
    );
}
// 후보자 경력 확인(2026-12-06 담당자 의견, 17070 질문지 문6): AI 인터넷 검색 결과를 참고용으로 보여 준다. 빨강 없음.
const CAREER_CHIP = {
  '확인됨': ['cg', '확인됨'],
  '다르게 나옴': ['cw', '확인 필요'],
  '못 찾음': ['cn', '못 찾음'],
  '확인 못 함': ['cn', '확인 못 함']
};
function renderCareers() {
  const box = $('careerBox'),
    cc = current.ai?.careerCheck;
  if (!cc?.items?.length) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  box.innerHTML = `<div class="cktitle">후보자 경력 확인 <span class="muted" style="font-weight:400">(AI 인터넷 검색 · 참고용 — 근거 링크를 열어 직접 확인하세요)</span></div><table>${cc.items
    .map(i => {
      const [cls, label] = CAREER_CHIP[i.status] || ['cn', i.status];
      const extra = i.status === '다르게 나옴' ? i.note : i.status === '확인됨' ? '' : i.reason;
      return `<tr><td>${esc(i.question || '')} ${esc(i.election || '')}<br><b>${esc(i.name)}</b> · ${esc(i.tense)} ${esc(i.career)}</td><td><span class="chip ${cls}">${esc(label)}</span>${extra ? `<div class="why">${esc(extra)}</div>` : ''}</td><td>${i.quote ? `“${esc(i.quote)}”` : ''}</td><td>${/^https?:\/\//.test(i.url || '') ? `<a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">출처</a>` : ''}</td></tr>`;
    })
    .join('')}</table>`;
}
// 최초 공표 기사와 비교(2026-12-16): 판정 색은 그대로 두고 표시만 덧붙인다.
function initChip(f) {
  const c = f.initialCompare;
  if (!c) return '';
  return c.state === 'same'
    ? `<span class="initchip same" title="최초 공표 기사에도 같은 값: ${esc(c.quote || '')}">최초 공표와 같음</span>`
    : c.state === 'differ'
      ? `<span class="initchip differ" title="최초 공표 기사: ${esc(c.quote || '')}">최초 공표와 다름: ${esc(c.value || '')}</span>`
      : `<span class="initchip absent" title="${c.via === 'rule' ? '프로그램이 최초 공표 기사에서 짝을 찾지 못했습니다([AI 확인]을 누르면 AI가 다시 찾습니다).' : 'AI가 최초 공표 기사에서 같은 사실의 숫자를 찾지 못했습니다.'}">최초 공표에서 ${c.via === 'rule' ? '짝 못 찾음' : '없음'}</span>`;
}
function renderInitial() {
  const box = $('initialBox'),
    ia = current?.initialArticle;
  if (!ia) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  if (ia.error) {
    box.innerHTML = `<b>최초 공표 기사와 비교하지 못했습니다</b> — 기사를 읽지 못했습니다(${esc(ia.error)}). 최초 공표 기사 주소 칸 아래 <b>[본문 붙여넣기]</b>에 본문을 넣고 다시 검토하세요. <a href="${esc(ia.url)}" target="_blank" rel="noreferrer noopener">최초 공표 기사 열기</a>`;
    return;
  }
  const fs = current.findings.filter(f => f.initialCompare),
    c = { same: 0, differ: 0, absent: 0 };
  fs.forEach(f => c[f.initialCompare.state]++);
  const list = st =>
    fs
      .filter(f => f.initialCompare.state === st)
      .map(
        f =>
          `<button type="button" class="initlink" data-id="${esc(f.id)}">${esc(f.article.quote)}${st === 'differ' ? ` → 최초 ${esc(f.initialCompare.value || '')}` : ''}</button>`
      )
      .join(' ');
  box.innerHTML =
    `<b>최초 공표 기사와 비교</b> <span class="muted">(회색 숫자 ${fs.length}개 · 판정 색은 그대로)</span> — <span class="initchip same">같음 ${c.same}</span> <span class="initchip differ">다름 ${c.differ}</span> <span class="initchip absent">못 찾음 ${c.absent}</span> · ${ia.url ? `<a href="${esc(ia.url)}" target="_blank" rel="noreferrer noopener">${esc(ia.title || '최초 공표 기사')}</a>` : esc(ia.title || '최초 공표 기사')}` +
    (c.differ ? `<div style="margin-top:4px"><b>다름(직접 확인):</b> ${list('differ')}</div>` : '') +
    (c.same ? `<details style="margin-top:4px"><summary>같음 ${c.same}개</summary>${list('same')}</details>` : '') +
    (c.absent
      ? `<details style="margin-top:4px"><summary>못 찾음 ${c.absent}개</summary>${list('absent')}</details>`
      : '');
  box.querySelectorAll('.initlink').forEach(b => (b.onclick = () => selectFinding(b.dataset.id, true)));
}
function renderFindings() {
  renderChecklist();
  renderCareers();
  renderInitial();
  const body = $('findings');
  // 합쳐 보기(2026-12-29): 조사가 여럿이면 모든 조사의 판정을 한 표에. 숫자는 합친 판정 하나, 점검 항목은 조사마다. 다른 조사 줄을 누르면 그 조사 탭·PDF로.
  const many = (current.group?.members || []).length > 1;
  const order = many ? current.group.members.map(m => m.id) : [current.id];
  const imageAt = i => (current.article.images || []).find(x => x.index === i)?.offset ?? 1e9;
  const place = ({ f }) => (f.image ? imageAt(f.image.index) : (f.article?.start ?? 1e9));
  const rows = viewFindings()
    .map((x, k) => ({ ...x, k }))
    .sort((a, b) => {
      const ca = a.f.id.startsWith('check-'),
        cb = b.f.id.startsWith('check-');
      if (ca !== cb) return ca ? -1 : 1;
      if (ca) return order.indexOf(a.survey) - order.indexOf(b.survey) || a.k - b.k;
      return place(a) - place(b) || a.k - b.k;
    });
  updateMergedNote(rows);
  body.innerHTML = rows
    .map(
      ({ f, survey, surveys }) =>
        `<tr data-id="${esc(f.id)}" data-survey="${esc(survey)}"${survey !== current.id ? ' class="othersurvey-row" title="다른 조사의 판정 — 누르면 그 조사 탭·PDF로 바뀝니다"' : ''}><td>${esc(f.item)}${many ? (f.id.startsWith('check-') || !/^(good|issue)$/.test(findingClass(f)) ? svTag(survey) : surveys.map(svTag).join('')) : ''}</td><td${f.aiConfirmed ? ' style="white-space:nowrap"' : ''}>${approxNum(f) ? `<span class="badge approx" title="'20%대·40% 안팎·30% 아래로'처럼 범위나 기준선으로 말한 숫자라 PDF 칸 하나와 비교하지 않았습니다. 틀린 것이 아닙니다.">어림 표현</span>` : outsidePdf(f) ? `<span class="badge outside" title="지난 시점의 값이나 다른 조사의 수치라 이번 PDF에 원래 없는 정보입니다(판정: ${esc(f.status)}).">PDF에 없음</span>` : `<span class="badge ${statusClass(f.status)}">${esc(f.status)}</span>`}${f.aiConfirmed ? '<span class="aichip" title="AI가 결과표 칸을 고르고, 프로그램이 그 칸의 값이 기사 숫자와 같음을 확인했습니다.">AI 확인</span>' : ''}${initChip(f)}${f.aiRedCheck === 'agree' ? '<span class="aichip" title="AI가 다시 읽어도 같은 결과였습니다(빨강 유지).">AI도 같음</span>' : f.aiRedCheck === 'lowered' ? '<span class="aichip" title="규칙은 빨강이었지만 AI가 다시 읽고 다르게 보아 직접 확인으로 바꿨습니다. 판정 설명을 확인하세요.">AI 다시 읽음 · 빨강→확인</span>' : f.aiRedCheck ? '<span class="aichip" title="AI가 다시 읽었지만 확신이 없거나 다른 칸을 골랐습니다. 판정 설명을 확인하세요.">AI 다시 읽음</span>' : ''}${f.answerConfirmed ? '<span class="answerchip" title="AI가 정답지에서 같은 항목을 고르고, 프로그램이 그 값과 기사 숫자를 비교했습니다.">정답지</span>' : ''}</td><td>${esc(f.article?.quote || (f.image ? `그림 ${f.image.index + 1}: ${f.image.label ? f.image.label + ' ' : ''}${f.image.raw}` : '—'))}</td><td>${esc(f.pdf ? `${{ registration: '등록현황', questionnaire: '질문지', statistics: '결과통계표' }[f.pdf.role]} ${f.pdf.page}쪽 ${f.pdf.quote}` : f.answer ? `정답지 ${f.answer.quote} · ${f.answer.snippet}` : '—')}</td></tr>`
    )
    .join('');
  body.querySelectorAll('tr').forEach(
    row =>
      (row.onclick = () =>
        row.dataset.survey !== current.id
          ? openSurveyTab(row.dataset.survey, row.dataset.id)
          : selectFinding(row.dataset.id, true))
  );
  if (selected) markSelectedRow(selected.id);
}
const markSelectedRow = id =>
  document
    .querySelectorAll('#findings tr')
    .forEach(r => r.classList.toggle('selected', r.dataset.id === id && r.dataset.survey === current.id));
// 합친 결과 한 줄 요약(조사가 여럿일 때): 숫자는 같은 숫자를 한 번만 센다.
function updateMergedNote(rows) {
  const box = $('mergedNote');
  if (!box) return;
  const members = current.group?.members || [];
  const ready = members.length > 1 && members.every(m => m.id === current.id || groupFindings.has(m.id));
  box.hidden = !ready;
  if (!ready) return;
  const nums = rows.filter(({ f }) => !f.id.startsWith('check-') && (f.article || f.image));
  const n = c => nums.filter(x => x.cls === c).length;
  box.innerHTML = `<b>조사 ${members.length}개 결과를 합쳐서 보여 줍니다</b> — 기사 숫자 ${nums.length}개: 초록 ${n('good')} · 빨강 ${n('issue')} · 회색 ${n('review') + n('missing')}${n('approx') ? ` · 어림 표현 ${n('approx')}` : ''} · 연보라(PDF에 없음) ${n('outside')}${n('na') ? ` · 비해당 ${n('na')}` : ''}<br><span class="muted">숫자마다 조사들의 판정 중 가장 확실한 것을 보여 줍니다(초록 > 빨강 > 회색 > 연보라). 탭을 바꿔도 색은 그대로이고, 아래 PDF만 그 조사 것으로 바뀝니다. 점선 테두리·흐린 줄은 지금 탭이 아닌 조사의 판정입니다.</span>`;
}
// 한 기사에 조사가 여럿이면 조사별 탭을 보여 준다. 탭마다 별도 검토 기록이다(2026-11-23).
let surveyTabSerial = 0;
const groupFindings = new Map();
let groupLoadKey = '';
// 같은 기사 다른 조사의 판정을 한 번 불러와 둔다(조사 탭을 바꿔도 다시 받지 않음).
async function loadGroupFindings(data) {
  const members = data.group?.members || [];
  if (members.length < 2) return;
  const key = data.group.id || members.map(m => m.id).join();
  if (groupLoadKey !== key) {
    groupLoadKey = key;
    groupFindings.clear();
  }
  groupFindings.set(data.id, {
    text: data.article.text || '',
    findings: data.findings,
    label: surveyLabel(members.find(m => m.id === data.id) || {}),
    short: surveyShort(members.find(m => m.id === data.id) || {})
  });
  const missing = members.filter(m => !groupFindings.has(m.id));
  if (!missing.length) return;
  await Promise.all(
    missing.map(async m => {
      try {
        const r = await fetch('/api/reviews/' + m.id);
        if (!r.ok) return;
        const d = await r.json();
        if (groupLoadKey === key)
          groupFindings.set(m.id, {
            text: d.article?.text || '',
            findings: d.findings || [],
            label: surveyLabel(m),
            short: surveyShort(m)
          });
      } catch {}
    })
  );
  if (current?.id === data.id && groupLoadKey === key) {
    renderArticle();
    renderFindings();
    if (selected) $('mark-' + selected.id)?.classList.add('active');
  }
}
// 2026-12-06 담당자 의견: 두 조사가 다 ARS·1천 명대면 번호만으로 구분이 안 된다 → 조사기관(의뢰자)을 맨 앞에 쓴다.
const surveyOwner = m =>
  m.agency
    ? `${m.agency}${m.requester && m.requester !== m.agency && !/자체\s*조사/.test(m.requester) ? ` (${m.requester} 의뢰)` : ''}`
    : '';
const SV_COLORS = [
  ['#1f4fa8', '#dde8ff'],
  ['#a34d00', '#ffe8d1'],
  ['#5b3a99', '#ece3fa'],
  ['#1f6b33', '#dcf1e0'],
  ['#9c2741', '#fde3e9'],
  ['#00646e', '#d6f3f5'],
  ['#7a5c00', '#fbf0c8'],
  ['#8a2f8a', '#f8e0f8'],
  ['#3d5a1f', '#e6f0d6'],
  ['#b0361e', '#fde4dc'],
  ['#2d3a8c', '#e1e4fb'],
  ['#555555', '#e8e8e8']
];
function svTag(id) {
  const ms = current?.group?.members || [];
  const k = ms.findIndex(m => m.id === id);
  if (ms.length < 2 || k < 0) return '';
  const m = ms[k],
    [c, b] = SV_COLORS[k % SV_COLORS.length];
  return `<sup class="svtag" style="color:${c};background:${b};border-color:${c}" title="${esc(surveyLabel(m))} 조사의 판정">${esc(m.registration_number || m.agency || '조사' + (k + 1))}</sup>`;
}
const surveyShort = m => m.agency || m.registration_number || '다른 조사';
const surveyLabel = m =>
  `${surveyOwner(m) ? surveyOwner(m) + ' · ' : ''}${m.registration_number || '번호 미확인'} · ${m.method || '방법 미확인'}${m.sample ? ' ' + Number(m.sample).toLocaleString() + '명' : ''}`;
function renderSurveyTabs(data) {
  const box = $('surveyTabs'),
    menu = $('pdfSurvey'),
    members = data.group?.members || [];
  const now = members.find(m => m.id === data.id);
  $('surveyCurrent').hidden = members.length < 2 || !now;
  $('surveyCurrent').textContent =
    members.length < 2 || !now
      ? ''
      : `지금 보는 조사(PDF): ${surveyLabel(now)} — 기사 숫자 색·결과표는 모든 조사를 합친 것이고, 옆 색 번호가 어느 조사의 판정인지 알려 줍니다. 탭은 아래 PDF만 바꿉니다.`;
  box.hidden = menu.hidden = $('legendOther').hidden = members.length < 2;
  $('legendOther').innerHTML =
    members.length < 2
      ? ''
      : `<br><b>숫자 옆 색 번호 = 그 판정이 어느 조사 것인지</b>: ${members.map(m => `${svTag(m.id)} ${esc(surveyLabel(m))}`).join(' · ')} <span class="muted">(점선 테두리 숫자는 지금 탭이 아닌 조사 것 — 누르면 그 조사 PDF로 바뀜)</span> `;
  menu.innerHTML =
    members.length < 2 ? '' : members.map(m => `<option value="${esc(m.id)}">${esc(surveyLabel(m))}</option>`).join('');
  menu.value = data.id;
  box.innerHTML =
    members.length < 2
      ? ''
      : members
          .map(
            m =>
              `<button type="button" role="tab" class="surveytab${m.id === data.id ? ' primary' : ''}" aria-selected="${m.id === data.id}" data-id="${esc(m.id)}">${esc(surveyLabel(m))} · ${m.hasStatistics ? '_3 있음' : '_3 없음'} · 빨강 ${Number(m.issues) || 0}</button>`
          )
          .join('');
  box.querySelectorAll('button').forEach(b => (b.onclick = () => openSurveyTab(b.dataset.id)));
}
// 조사를 바꾸면 기사·판정·PDF가 함께 바뀐다. 보던 자료 종류와 쪽, 화면 위치는 유지한다(2026-11-23).
async function openSurveyTab(id, findingId = null) {
  const serial = ++surveyTabSerial;
  if (current?.id === id) {
    if (findingId) await selectFinding(findingId, true);
    return;
  }
  try {
    const data = await loadReview(id);
    if (serial === surveyTabSerial) {
      await showReview(data, {
        role: findingId ? 'statistics' : $('pdfRole').value,
        page: pdfPage,
        findingId: selected?.id
      });
      if (findingId && serial === surveyTabSerial) await selectFinding(findingId, true);
    }
  } catch {
    if (serial === surveyTabSerial) {
      $('pdfSurvey').value = current?.id || '';
      $('findingDetail').textContent = '이 조사의 결과를 불러오지 못했습니다. 다시 골라 주세요.';
    }
  }
}
async function keepPdfView(data, keep) {
  if (keep.role === 'answer' && !data.answerSheets?.length) keep = { ...keep, role: 'registration', page: 1 };
  const noStatistics = keep.role === 'statistics' && !data.pdfs.statistics,
    role = noStatistics ? 'registration' : keep.role;
  // ① ② 같은 기재사항은 조사가 바뀌어도 같은 항목을 이어서 보여 준다. 숫자 항목은 조사마다 달라 잇지 않는다.
  const same =
    !noStatistics && keep.findingId?.startsWith('check-')
      ? data.findings.find(f => f.id === keep.findingId && (!f.pdf || f.pdf.role === role))
      : null;
  $('pdfRole').value = role;
  pdfPage = noStatistics ? 1 : keep.page;
  pdfAnchor = null;
  resetFeedbackCell();
  $('correctedQuote').value = '';
  $('errorType').value = '';
  $('feedbackNote').value = '';
  $('verified').checked = false;
  $('feedbackStatus').textContent = '';
  $('findingDetail').textContent = noStatistics ? '이 조사에는 결과통계표(_3)가 없어 등록현황을 보여 줍니다.' : '';
  await openPdf();
  if (same) await selectFinding(same.id);
}
async function showReview(data, keep = null) {
  if (data?.pruned) {
    const c = data.pruned.counts || {};
    alert(
      `7일이 지나 자세한 결과(PDF·기사 본문·판정 목록)를 정리한 검토입니다.\n남은 기록: 등록번호 ${data.registration_number || '?'} · 빨강 ${c.red ?? '?'} · 회색 ${c.gray ?? '?'} · 초록 ${c.green ?? '?'}\n기사: ${data.article?.url || data.article?.title || ''}\n다시 보려면 같은 PDF와 기사로 새로 검토해 주세요.`
    );
    return;
  }
  current = data;
  selected = null;
  clearPdfFind();
  if (!current.notes) current.notes = [];
  renderNotes();
  noteMessage('');
  renderSurveyTabs(data);
  showCompletion();
  window.showSheetBox?.();
  renderArticle();
  loadGroupFindings(data);
  renderFindings();
  $('resultPanel').hidden = false;
  $('comparePanel').hidden = false;
  $('inputPanel').classList.add('collapsed');
  if (!keep) $('comparePanel').scrollIntoView();
  $('summary').innerHTML =
    (data.notTarget
      ? `<span class="nostats" style="font-weight:bold">⛔ 모니터링 대상 아님(선거 문항 없음) — 선거 문항(정당 지지도·차기 총선·차기 대선) 결과가 기사에 없어, 틀린 숫자가 있어도 그냥 둡니다. AI 확인·시트 작성도 하지 않습니다.<br><span style="font-weight:normal">AI 이유: ${esc(data.notTarget.reason || '')}${data.notTarget.evidence ? ` · 근거: “${esc(data.notTarget.evidence.slice(0, 160))}”` : ''}</span></span>`
      : data.election && !data.election.decided
        ? `<span class="nostats">? 선거 문항이 있는지 AI가 판단하지 못했습니다 — 대상으로 두었으니 직접 확인하세요. ${esc(data.election.reason || '')}</span>`
        : '') +
    `<span>등록번호 ${esc(data.registration_number || '미확인')}</span><span>${data.kind === 'initial' ? '최초 공표·보도' : '인용 공표·보도'}</span><span>${esc(data.article.title || data.article.url || '기사')}</span><span>수집 ${esc(new Date(data.created_at).toLocaleString())}</span>${data.pdfHealth && !data.pdfHealth.ok ? `<span class="nostats" title="${esc(data.pdfHealth.problems.map(p => p.text).join(' '))}">⚠ 이 결과통계표는 표를 제대로 읽지 못한 것 같습니다. 회색이 많을 수 있습니다. 개선 요청을 자동으로 남겼습니다.</span>` : ''}${data.ai?.budget ? `<span class="nostats">⚠ ${esc(data.ai.budget.note || '오늘 AI 비용 상한에 닿아 규칙만 검토했습니다.')}</span>` : ''}${data.article?.imagesMissed ? `<span class="nostats">⚠ 기사 그림 ${data.article.imagesMissed}개를 받아 오지 못했습니다. 그 그림 속 숫자는 확인하지 않았으니 원본 사이트에서 직접 보세요.</span>` : ''}${data.pdfs.statistics ? '' : data.answerSheets?.length ? `<span class="nostats">결과통계표 없이 검토 · 결과 수치(%)는 정답지 ${data.answerSheets.length}개와 대조${data.ai.answerCheck?.state === 'used' ? ` (초록 ${data.ai.answerCheck.confirmed} · 빨강 ${data.ai.answerCheck.mismatched} · 나머지는 회색)` : data.ai.answerCheck?.state === 'unavailable' ? ' (AI 대조 실패 — 회색으로 둠)' : ''}</span>` : '<span class="nostats">결과통계표 없이 검토 · 결과 수치(%)는 자동 대조하지 않음</span>'}`;
  {
    const option = $('pdfRole').querySelector('option[value=statistics]');
    option.disabled = !data.pdfs.statistics;
    option.textContent = data.pdfs.statistics ? '결과통계표' : '결과통계표 (없음)';
    $('pdfRole').querySelector('option[value=answer]').hidden = !data.answerSheets?.length;
  }
  $('articleMeta').textContent =
    data.article.source === 'url-copy'
      ? '수집 시각이 보존된 검토용 복사본'
      : data.article.source === 'paste'
        ? '담당자가 붙여 넣은 기사 본문'
        : data.article.source === 'pdf'
          ? '기사 PDF 추출본'
          : '업로드한 HTML 추출본';
  {
    const nc = data.ai.numberCheck;
    $('aiState').textContent = data.preview
      ? `AI ${data.ai.model}: 확인하는 중입니다. 지금 보이는 것은 프로그램 판정이며, AI 확인이 끝나면 자동으로 바뀝니다(그동안 수정·의견 저장은 잠시 막힘).`
      : (data.ai.state === 'used'
          ? `AI ${data.ai.model}: 원문으로 재확인한 근거 후보 ${data.ai.suggestions.length}개`
          : data.ai.reason === 'not_target'
            ? 'AI: 선거 문항이 없는 기사(모니터링 대상 아님)라 하지 않았습니다(비용 0).'
          : data.ai.budget
            ? 'AI: 오늘 비용 상한에 닿아 하지 않았습니다(규칙 판정은 그대로).'
            : data.ai.state === 'skipped'
              ? 'AI: 추가 근거 탐색 대상이 없습니다.'
              : `AI ${data.ai.model}: ${data.ai.reason}. 규칙 검사 결과는 표시됩니다.`) +
        (nc?.state === 'used'
          ? ` · AI 수치 확인: 회색 ${nc.asked}개 중 ${nc.confirmed}개를 칸 값 확인 후 초록으로${nc.mismatched ? `, ${nc.mismatched}개는 AI가 고른 칸 값이 달라 회색 유지` : ''}${nc.red ? `, ${nc.red}개는 프로그램이 줄·칸을 다시 확인해 빨강` : ''}${nc.failed ? ` (요청 ${nc.failed}건 실패)` : ''}`
          : nc?.state === 'unavailable'
            ? ` · AI 수치 확인 실패: ${nc.reason || ''}`
            : '') +
        (data.ai.imageCheck
          ? data.ai.imageCheck.state === 'no_statistics'
            ? ' · 결과통계표가 없어 그림 숫자는 대조하지 않았습니다.'
            : data.ai.imageCheck.state === 'used'
              ? ` · 그림 ${data.ai.imageCheck.images}개 읽음: 숫자 ${data.ai.imageCheck.values}개 중 ${data.ai.imageCheck.confirmed}개 일치${data.ai.imageCheck.other ? `, 다른 조사 그림 ${data.ai.imageCheck.other}개 제외` : ''}${data.ai.imageCheck.timedOut ? `, 시간 안에 못 읽은 그림 ${data.ai.imageCheck.timedOut}개(직접 확인)` : ''}`
              : ` · 그림 숫자 읽기 실패: ${data.ai.imageCheck.reason || '그림은 표시됩니다.'}`
          : '') +
        (() => {
          const a = data.ai.answerCheck;
          if (!a) return '';
          if (a.state !== 'used')
            return a.state === 'skipped'
              ? ' · 정답지 대조: 대조할 회색 % 수치가 없습니다.'
              : ` · 정답지 대조 실패: ${a.reason || a.state}`;
          return ` · 정답지 대조${a.withStatistics ? '(_3에 없는 숫자)' : ''}: 회색 ${a.asked}개 중 초록 ${a.confirmed}개${a.withStatistics ? '' : `, 빨강 ${a.mismatched}개`}${a.held ? `, 정답지와 다르지만 단정 못함 ${a.held}개` : ''}${a.duplicate ? `, 겹침 ${a.duplicate}개` : ''}${a.failed ? ` (요청 ${a.failed}건 실패)` : ''}`;
        })();
  }
  $('originalTab').disabled = !(data.article.url || data.article.source === 'pdf');
  $('originalTab').textContent = data.article.source === 'pdf' ? '기사 PDF 원본' : '원본 사이트';
  showCopy();
  if (keep) return keepPdfView(data, keep);
  $('pdfRole').value = 'registration';
  pdfPage = 1;
  await openPdf();
  const firstIssue = data.findings.find(f => (f.status === '수치 불일치' || f.status === '내용 불일치') && f.pdf);
  if (data.findings.length) await selectFinding((firstIssue || data.findings[0]).id);
}
function showCopy() {
  $('originalFrame').style.display = 'none';
  $('articleScroll').style.display = 'block';
}
function showOriginal() {
  if (!current?.article.url && current?.article.source !== 'pdf') return;
  $('originalFrame').src =
    current.article.source === 'pdf' ? `/api/reviews/${current.id}/files/articlePdf` : current.article.url;
  $('articleScroll').style.display = 'none';
  $('originalFrame').style.display = 'block';
}
const pdfDocs = new Map();
let pdfDocKey = null,
  pdfRenderTask = null;
async function openPdf() {
  if (current && $('pdfRole').value === 'answer') return renderAnswerView();
  showPdfArea();
  if (!current || !pdfjs) return;
  const role = $('pdfRole').value;
  const key = current.id + '/' + role;
  const serial = ++renderSerial;
  if (!pdfDocs.has(key)) pdfDocs.set(key, pdfjs.getDocument(`/api/reviews/${current.id}/files/${role}`).promise);
  const doc = await pdfDocs.get(key);
  if (serial !== renderSerial) return;
  pdfDoc = doc;
  pdfDocKey = key;
  pdfPage = Math.min(Math.max(pdfPage, 1), pdfDoc.numPages);
  await renderPdf();
}
async function renderPdf() {
  if (current && $('pdfRole').value === 'answer') return renderAnswerView();
  showPdfArea();
  if (!pdfDoc) return;
  if (current && pdfDocKey !== current.id + '/' + $('pdfRole').value) return openPdf();
  const serial = ++renderSerial;
  const page = await pdfDoc.getPage(pdfPage);
  if (serial !== renderSerial) return;
  if (pdfFit) {
    const base = page.getViewport({ scale: 1 });
    pdfScale = Math.max(0.5, Math.min(3, ($('pdfScroll').clientWidth - 32) / base.width));
  }
  const viewport = page.getViewport({ scale: pdfScale });
  if (pdfRenderTask) {
    pdfRenderTask.cancel();
    try {
      await pdfRenderTask.promise;
    } catch {}
  }
  if (serial !== renderSerial) return;
  const canvas = $('pdfCanvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  canvas.style.width = viewport.width + 'px';
  canvas.style.height = viewport.height + 'px';
  const task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
  pdfRenderTask = task;
  try {
    await task.promise;
  } catch (e) {
    if (e?.name === 'RenderingCancelledException') return;
    throw e;
  } finally {
    if (pdfRenderTask === task) pdfRenderTask = null;
  }
  if (serial !== renderSerial) return;
  $('pageLabel').textContent = `${pdfPage} / ${pdfDoc.numPages}`;
  drawPdfMarks();
  const box = $('pdfBox');
  const anchor = pdfAnchor && pdfAnchor.role === $('pdfRole').value && pdfAnchor.page === pdfPage ? pdfAnchor : null;
  if (anchor?.rect) {
    placeBox(box, anchor.rect);
    box.className = 'pdfbox sel ' + (selected ? markClass(selected.status) : '');
    box.innerHTML =
      selected && markClass(selected.status) === 'issue'
        ? `<span class="pdftag">기사 ${esc(selected.article?.quote || '')}</span>`
        : '';
    box.hidden = false;
    $('pdfMessage').textContent = '';
    if (selected?.pdf?.extraRects && selected.pdf.page === pdfPage && selected.pdf.role === $('pdfRole').value)
      for (const r of selected.pdf.extraRects) {
        const e = document.createElement('div');
        e.className = 'pdfbox sel ' + markClass(selected.status);
        placeBox(e, r);
        $('pdfMarks').appendChild(e);
      }
    {
      const ps = $('pdfScroll');
      const br = box.getBoundingClientRect(),
        pr = ps.getBoundingClientRect();
      ps.scrollTop += br.top - pr.top - ps.clientHeight / 3;
      ps.scrollLeft += br.left - pr.left - ps.clientWidth / 3;
    }
  } else {
    box.hidden = true;
    $('pdfMessage').textContent = anchor
      ? '이 페이지의 근거 구절 위치를 특정하지 못했습니다.'
      : 'PDF 페이지를 직접 확인하세요.';
  }
}
// PDF 안에서 찾기(2026-12-01 담당자 의견): 지금 보는 자료에서 숫자·글자를 찾아 노란색으로 표시하고, 엔터로 다음 위치로 간다.
// 숫자는 그 숫자 전체가 같을 때만 찾는다(42를 찾을 때 423·42.1은 빼고, 쉼표와 뒤의 %·명은 무시). 글자는 띄어쓰기를 무시한다.
// 정답지는 보통 글이라 브라우저의 Ctrl+F로 찾을 수 있다.
let pdfFind = { key: '', hits: [], at: -1 };
function findInPages(pages, query) {
  const text = query.replace(/\s+/g, '').toLowerCase(),
    number = /^([\d,]+(?:\.\d+)?)(?:%p|%|명)?$/.exec(text)?.[1].replace(/,/g, '');
  const hits = [];
  if (!text) return hits;
  for (const page of pages || []) {
    const seen = new Set(),
      words = page.words || [];
    const add = list => {
      const rect = [
        Math.min(...list.map(w => w.rect[0])),
        Math.min(...list.map(w => w.rect[1])),
        Math.max(...list.map(w => w.rect[2])),
        Math.max(...list.map(w => w.rect[3]))
      ];
      const key = rect.map(Math.round).join(',');
      if (!seen.has(key)) {
        seen.add(key);
        hits.push({ page: page.number, rect });
      }
    };
    if (number) {
      const same = new RegExp('(^|[^\\d.])' + number.replace('.', '\\.') + '(?!\\d|\\.\\d)');
      for (const word of words) if (same.test(word.text.replace(/,(?=\d{3})/g, ''))) add([word]);
      continue;
    }
    let joined = '';
    const owner = [];
    for (const word of words)
      for (const ch of word.text.replace(/\s+/g, '').toLowerCase()) {
        joined += ch;
        for (let i = 0; i < ch.length; i++) owner.push(word);
      }
    for (let at = joined.indexOf(text); at >= 0; at = joined.indexOf(text, at + text.length)) {
      const list = [...new Set(owner.slice(at, at + text.length))],
        first = list[0];
      add(list.filter(w => Math.abs(w.rect[1] - first.rect[1]) < 8)); // 줄이 바뀌면 첫 줄만 표시
    }
  }
  return hits;
}
const pdfFindKey = () => (current ? current.id + '/' + $('pdfRole').value + '/' + $('pdfFindText').value.trim() : '');
function drawFindMarks(layer) {
  if (pdfFind.at < 0 || pdfFind.key !== pdfFindKey()) return;
  pdfFind.hits.forEach((hit, k) => {
    if (hit.page !== pdfPage) return;
    const d = document.createElement('div');
    d.className = 'findhit' + (k === pdfFind.at ? ' now' : '');
    placeBox(d, hit.rect);
    layer.appendChild(d);
  });
}
function clearPdfFind() {
  pdfFind = { key: '', hits: [], at: -1 };
  $('pdfFindCount').textContent = '';
  document.querySelectorAll('#pdfMarks .findhit').forEach(d => d.remove());
}
async function findInPdf(step) {
  const query = $('pdfFindText').value.trim(),
    pdf = current?.pdfs[$('pdfRole').value];
  if (!query || !pdf) return clearPdfFind();
  const key = pdfFindKey();
  if (pdfFind.key !== key) {
    const hits = findInPages(pdf.pages, query),
      near = hits.findIndex(hit => hit.page >= pdfPage);
    pdfFind = { key, hits, at: hits.length ? Math.max(0, near) : -1 };
  } else if (pdfFind.hits.length) pdfFind.at = (pdfFind.at + step + pdfFind.hits.length) % pdfFind.hits.length;
  const unread = pdf.pages.filter(page => page.method !== 'text').map(page => page.number);
  const hit = pdfFind.hits[pdfFind.at];
  $('pdfFindCount').textContent =
    (hit ? `${pdfFind.at + 1} / ${pdfFind.hits.length} · ${hit.page}쪽` : '찾는 내용이 없습니다') +
    (unread.length ? ` (글자를 못 읽은 ${unread.join('·')}쪽은 빠졌을 수 있음)` : '');
  if (hit) {
    pdfPage = hit.page;
    pdfAnchor = null;
  }
  await renderPdf();
  const now = document.querySelector('#pdfMarks .findhit.now');
  if (now) {
    const ps = $('pdfScroll'),
      br = now.getBoundingClientRect(),
      pr = ps.getBoundingClientRect();
    ps.scrollTop += br.top - pr.top - ps.clientHeight / 3;
    ps.scrollLeft += br.left - pr.left - ps.clientWidth / 3;
  }
}
$('pdfFindText').addEventListener('input', clearPdfFind);
$('pdfFindText').addEventListener('keydown', event => {
  if (event.isComposing) return; // 한글을 조합하는 중의 엔터
  if (event.key === 'Enter') {
    event.preventDefault();
    findInPdf(event.shiftKey ? -1 : 1);
  }
  if (event.key === 'Escape') {
    $('pdfFindText').value = '';
    clearPdfFind();
  }
});
$('pdfFindPrev').onclick = () => findInPdf(-1);
$('pdfFindNext').onclick = () => findInPdf(1);
// Ctrl+F: 오른쪽 PDF 칸에 마우스가 있을 때만 이 찾기 칸으로 간다. 기사 쪽에서는 브라우저의 찾기가 그대로 열린다.
document.addEventListener('keydown', event => {
  if (
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.shiftKey ||
    event.code !== 'KeyF' ||
    !current ||
    $('pdfRole').value === 'answer'
  )
    return;
  if ($('comparePanel').hidden || !$('pdfScroll').closest('.pane').matches(':hover')) return;
  event.preventDefault();
  $('pdfFindText').focus();
  $('pdfFindText').select();
});
let correctedCell = null,
  pickingFeedbackCell = false;
function resetFeedbackCell() {
  correctedCell = null;
  pickingFeedbackCell = false;
  $('pdfCanvas').style.cursor = '';
  $('pdfScroll').classList.remove('picking-cell');
  $('feedbackCellStatus').textContent = '';
  $('feedbackCell').hidden =
    !selected?.id.startsWith('number-') ||
    !/^([\d,]+(?:\.\d+)?)\s*%$/.test(selected.article?.quote || '') ||
    !!selected.registrationField ||
    !!selected.changeKind ||
    selected.comparisonReason === 'approximate_expression' ||
    !!(selected.scope && selected.scope !== 'own') ||
    !current.pdfs.statistics?.table_values?.length;
}
$('pickFeedbackCell').onclick = async () => {
  if ($('feedbackCell').hidden) return;
  pickingFeedbackCell = true;
  $('pdfCanvas').style.cursor = 'crosshair';
  $('pdfScroll').classList.add('picking-cell');
  $('feedbackCellStatus').textContent = '결과통계표에서 정답 셀을 누르세요.';
  if ($('pdfRole').value !== 'statistics') {
    $('pdfRole').value = 'statistics';
    pdfPage = 1;
    pdfAnchor = null;
    await openPdf();
  }
  $('pdfScroll').scrollIntoView({ block: 'nearest' });
};
$('pdfCanvas').onclick = async event => {
  if (!pickingFeedbackCell || $('pdfRole').value !== 'statistics' || pdfDocKey !== current.id + '/statistics') return;
  const bounds = $('pdfCanvas').getBoundingClientRect();
  const x = (event.clientX - bounds.left) / pdfScale,
    y = (event.clientY - bounds.top) / pdfScale;
  const cells = current.pdfs.statistics.table_values.filter(
    c =>
      c.page === pdfPage &&
      c.unit === '%' &&
      c.source === 'detected_table' &&
      c.table_title &&
      c.rect &&
      x >= c.rect[0] &&
      y >= c.rect[1] &&
      x < c.rect[2] &&
      y < c.rect[3]
  );
  if (cells.length !== 1) {
    $('feedbackCellStatus').textContent = '제목이 있는 표에서 비율이 적힌 셀을 눌러주세요.';
    return;
  }
  const cell = cells[0];
  correctedCell = { page: cell.page, rect: cell.rect };
  pickingFeedbackCell = false;
  $('pdfCanvas').style.cursor = '';
  $('pdfScroll').classList.remove('picking-cell');
  $('verified').checked = false;
  $('feedbackCellStatus').textContent =
    `${cell.page}쪽 · ${cell.table_title} / ${cell.row_label} / ${cell.column_label}`;
  pdfAnchor = { role: 'statistics', ...correctedCell };
  await renderPdf();
};
// 네모를 눌렀을 때 PDF에서 보여 줄 곳(2026-11-23). 판정은 바꾸지 않고 볼 위치만 찾는다.
// 회색은 기사 숫자와 같은 값이 있는 칸을 먼저 보여 주고, 여러 곳이면 네모를 다시 누를 때마다 다음 위치로 간다.
let pdfTurn = null;
const plainText = s => String(s || '').replace(/\s+/g, '');
function sameValuePlaces(f) {
  if (
    !f.id.startsWith('number-') ||
    f.registrationField ||
    f.changeKind ||
    f.comparisonReason === 'approximate_expression'
  )
    return [];
  const m = /^([\d,]+(?:\.\d+)?)\s*(%|명)$/.exec(f.article?.quote || '');
  if (!m) return [];
  const value = Number(m[1].replace(/,/g, '')),
    unit = m[2];
  const cells = (current.pdfs.statistics?.table_values || []).filter(
    c => c.unit === unit && c.value === value && c.rect && c.source === 'detected_table'
  );
  const near = plainText((current.article.text || '').slice(Math.max(0, f.article.start - 60), f.article.start));
  const mentions = label => Boolean(plainText(label) && near.includes(plainText(label)));
  const score = c =>
    (mentions(c.column_label) ? 4 : 0) +
    (mentions(c.row_label) ? 2 : 0) +
    (/^(?:전체|합계|총계|계)$/.test(plainText(c.row_label)) ? 1 : 0);
  const seen = new Set();
  return cells
    .sort(
      (a, b) =>
        Number(Boolean(b.table_title)) - Number(Boolean(a.table_title)) ||
        score(b) - score(a) ||
        a.page - b.page ||
        a.rect[1] - b.rect[1] ||
        a.rect[0] - b.rect[0]
    )
    .filter(c => {
      const k = c.page + '/' + c.rect.join(',');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map(c => ({
      role: 'statistics',
      page: c.page,
      rect: c.rect,
      quote: c.raw,
      table: c.table_title,
      row: c.row_label,
      column: c.column_label,
      locationKind: 'same'
    }));
}
function pdfPlaces(f) {
  if (f.answer && !f.pdf && current.answerSheets?.some(s => s.id === f.answer.sheetId))
    return [{ role: 'answer', page: 1, answer: f.answer }];
  if (f.status !== '추가 확인 필요') return f.pdf ? [f.pdf] : [];
  const same = sameValuePlaces(f);
  const preferred =
    f.pdf?.role === 'statistics'
      ? same.findIndex(p => p.page === f.pdf.page && String(p.rect) === String(f.pdf.rect))
      : -1;
  if (preferred >= 0) return [...same.splice(preferred, 1), ...same];
  if (same.length) return f.pdf ? [...same, { ...f.pdf, locationKind: 'compared' }] : same;
  return f.pdf ? [f.pdf] : (f.comparisonCandidates || []).map(p => ({ ...p, locationKind: 'candidate' }));
}
function placeNote(f, places, turn) {
  if (f.status !== '추가 확인 필요' || !f.id.startsWith('number-')) return '';
  if (!places.length)
    return f.comparisonReason === 'statistics_unavailable'
      ? ''
      : ' · PDF에서 같은 값을 찾지 못해 이동할 위치가 없습니다. 직접 확인하세요.';
  if ((places.length === 1 && places[0] === f.pdf) || places[turn]?.role === 'answer') return '';
  const p = places[turn],
    where = [`${p.page}쪽`, p.table, p.row, p.column].filter(Boolean).join(' / ');
  const kind = { same: '같은 값이 있는 칸', compared: '프로그램이 비교한 칸', candidate: 'PDF 비교 후보' }[
    p.locationKind
  ];
  const value = p.quote ? ` ${p.quote}` : '';
  const noSame = p.locationKind === 'candidate' ? ' · PDF에서 같은 값을 찾지 못했습니다.' : '';
  return (
    `${noSame} · ${kind}: ${where}${value}. 어느 문항의 값인지는 확정되지 않았으니 직접 확인하세요.` +
    (places.length > 1 ? ` (위치 ${turn + 1}/${places.length}, 네모를 다시 누르면 다음 위치)` : '')
  );
}
async function selectFinding(id, clicked = false) {
  const finding = current?.findings.find(f => f.id === id);
  if (!finding) return;
  if (selected !== finding) {
    selected = finding;
    resetFeedbackCell();
    $('correctedStatus').value = finding.status;
    $('correctedQuote').value = finding.article?.quote || finding.pdf?.quote || '';
    $('errorType').value = '';
    $('feedbackNote').value = '';
    $('verified').checked = false;
    $('feedbackStatus').textContent = '';
  }
  markSelectedRow(id);
  updateNoteWhere();
  document.querySelectorAll('.mark').forEach(m => m.classList.remove('active'));
  showCopy();
  const mark = $('mark-' + id);
  if (mark) {
    mark.closest('details')?.setAttribute('open', '');
    mark.classList.add('active');
    const sc = $('articleScroll');
    sc.scrollTop += mark.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight / 2;
  }
  const places = pdfPlaces(finding),
    turnKey = current.id + '/' + id;
  const turn = clicked && places.length > 1 && pdfTurn?.key === turnKey ? (pdfTurn.turn + 1) % places.length : 0;
  const selection = { key: clicked ? turnKey : null, turn };
  pdfTurn = selection;
  pdfAnchor = correctedCell ? { role: 'statistics', ...correctedCell } : places[turn] || null;
  // 새 위치를 그리는 동안 이전 네모와 안내가 남아 실패처럼 보이지 않게 한다.
  if (pdfAnchor) {
    $('pdfBox').hidden = true;
    $('pdfMessage').textContent = '해당 위치로 이동하는 중입니다.';
    $('pdfRole').value = pdfAnchor.role;
    pdfPage = pdfAnchor.page;
    await openPdf();
  } else await renderPdf();
  if (selected !== finding || pdfTurn !== selection) return;
  const ai = current.ai.suggestions.find(s => s.id === id);
  $('findingDetail').textContent =
    finding.detail +
    (finding.initialCompare
      ? ` · 최초 공표 기사: ${finding.initialCompare.state === 'same' ? '같은 값' : finding.initialCompare.state === 'differ' ? '다른 값 ' + finding.initialCompare.value : '짝을 찾지 못함'}${finding.initialCompare.quote ? ` — "${finding.initialCompare.quote}"` : ''}`
      : '') +
    (ai
      ? ` · AI 근거 후보: 기사 "${ai.article_quote || '없음'}", PDF "${ai.pdf_quote?.quote || '없음'}". ${ai.note}`
      : '') +
    (finding.grayCause && finding.status === '추가 확인 필요' && !outsidePdf(finding)
      ? ` · 회색 이유: ${finding.grayCause.label && finding.grayCause.label !== finding.grayCause.groupLabel ? finding.grayCause.groupLabel + ' — ' + finding.grayCause.label : finding.grayCause.groupLabel}${finding.grayCause.mixedWith ? ` (같은 문장의 다른 숫자 ${finding.grayCause.mixedWith}개는 확인됨)` : ''}`
      : '') +
    (correctedCell ? '' : placeNote(finding, places, turn));
}
// 정답지(2026-11-26): _3이 없을 때 이미 확인한 같은 조사 기사(주소·사진)의 숫자를 정답으로 삼아 대조한다.
// 오른쪽 칸에서 '정답지'를 고르면 정답지 글을 보여 주고, 대조한 숫자에 표시한다.
function showPdfArea() {
  $('answerView').hidden = true;
  $('pdfPage').hidden = false;
  $('pdfFind').hidden = false;
}
function renderAnswerView() {
  const view = $('answerView'),
    sheets = current?.answerSheets || [];
  $('pdfPage').hidden = true;
  $('pdfBox').hidden = true;
  $('pdfFind').hidden = true;
  view.hidden = false;
  $('pageLabel').textContent = '정답지';
  $('pdfMessage').textContent = '';
  const sel = pdfAnchor?.role === 'answer' ? pdfAnchor.answer : null;
  view.innerHTML = sheets.length
    ? sheets
        .map(
          (sheet, s) =>
            `<h3>정답지 ${s + 1}: ${esc(sheet.title || '제목 없음')} <small class="muted">${esc(new Date(sheet.created_at).toLocaleString())} 저장${sheet.url ? ' · ' + esc(sheet.url) : ''}</small></h3>` +
            sheet.parts
              .map((part, p) => {
                const text = String(part.text || ''),
                  marks = current.findings
                    .filter(f => f.answer?.sheetId === sheet.id && f.answer.part === p && f.answer.end <= text.length)
                    .sort((a, b) => a.answer.start - b.answer.start);
                let html = '',
                  at = 0;
                for (const f of marks) {
                  if (f.answer.start < at) continue;
                  const chosen = sel && sel.sheetId === sheet.id && sel.part === p && sel.start === f.answer.start;
                  html +=
                    esc(text.slice(at, f.answer.start)) +
                    `<mark class="${markClass(f.status) === 'issue' ? 'issue' : ''}"${chosen ? ' id="answerSel" style="outline:3px solid #f0a000"' : ''} title="기사 ${esc(f.article?.quote || '')} · ${esc(f.status)}">${esc(text.slice(f.answer.start, f.answer.end))}</mark>`;
                  at = f.answer.end;
                }
                return `<h4>${esc(part.label || '')}</h4><pre>${html + esc(text.slice(at))}</pre>`;
              })
              .join('')
        )
        .join('')
    : '<p class="muted">이 검토에 쓴 정답지가 없습니다.</p>';
  const target = $('answerSel');
  if (target) {
    const ps = $('pdfScroll');
    ps.scrollTop += target.getBoundingClientRect().top - ps.getBoundingClientRect().top - ps.clientHeight / 3;
  }
}
// 실패한 기사 주소(2026-12-03 담당자 요청): 서버에 쌓아 둔 주소를 보여 주고, 한꺼번에 복사하거나 비울 수 있다.
async function showFailedUrls(message = '') {
  const box = $('failedUrls');
  let rows = [];
  try {
    const r = await fetch('/api/failed-urls');
    if (r.ok) rows = await r.json();
  } catch {}
  box.hidden = false;
  box.innerHTML =
    `<b>실패한 기사 주소 ${rows.length}개</b> <button type="button" id="copyFailed"${rows.length ? '' : ' disabled'}>주소 모두 복사</button> <button type="button" id="clearFailed"${rows.length ? '' : ' disabled'}>목록 비우기</button> <button type="button" id="closeFailed">닫기</button> <span class="muted">${esc(message)}</span>` +
    (rows.length
      ? `<ol>${rows.map(r => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a> <span class="why">${esc(new Date(r.created_at).toLocaleString('ko-KR'))} · ${esc(r.reason)}</span></li>`).join('')}</ol>`
      : '<div class="muted">아직 없습니다.</div>');
  $('closeFailed').onclick = () => {
    box.hidden = true;
  };
  $('copyFailed').onclick = async () => {
    const text = [...new Set(rows.map(r => r.url))].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showFailedUrls('복사했습니다.');
    } catch {
      showFailedUrls('복사하지 못했습니다. 목록에서 직접 선택해 복사하세요.');
    }
  };
  $('clearFailed').onclick = () =>
    confirmInline(
      $('clearFailed'),
      '정말 비우기',
      async () => {
        await fetch('/api/failed-urls', { method: 'DELETE' });
        showFailedUrls('목록을 비웠습니다.');
      },
      () => {}
    );
}
$('failedUrlsBtn').onclick = () => {
  if (!$('failedUrls').hidden) {
    $('failedUrls').hidden = true;
    return;
  }
  showFailedUrls();
};
// AI 모델 선택 칸(2026-11-24): 서버가 알려 주는 목록으로 채우고, 마지막에 고른 모델을 기억한다.
// 목록을 못 받으면(배포 중·연결 끊김) 1초·3초 뒤 다시 묻고, 그래도 안 되면 안내를 띄운다. 모델 칸을 누르면 한 번 더 시도한다.
const MODEL_HINT = $('aiModelHint').textContent;
let modelsLoaded = false,
  modelsLoading = false;
async function loadModels() {
  const box = $('aiModel');
  box.onchange = () => {
    try {
      localStorage.setItem('nesdc-ai-model', box.value);
    } catch {}
  };
  if (modelsLoaded || modelsLoading) return;
  modelsLoading = true;
  for (const wait of [0, 1000, 3000]) {
    if (wait) await new Promise(r => setTimeout(r, wait));
    try {
      const r = await fetch('/api/models');
      if (!r.ok) continue;
      const m = await r.json();
      if (!Array.isArray(m.choices) || !m.choices.length) continue;
      let saved = '';
      try {
        saved = localStorage.getItem('nesdc-ai-model') || '';
      } catch {}
      box.innerHTML = m.choices
        .map(c => `<option value="${esc(c)}">${esc(c)}${c === m.default ? ' (기본)' : ''}</option>`)
        .join('');
      box.value = m.choices.includes(saved) ? saved : m.default;
      $('aiModelHint').textContent = m.ai ? MODEL_HINT : '서버에 AI 열쇠가 없어 AI 확인 없이 규칙으로만 검토합니다.';
      modelsLoaded = true;
      break;
    } catch {}
  }
  modelsLoading = false;
  if (!modelsLoaded)
    $('aiModelHint').textContent =
      '모델 목록을 서버에서 못 불러왔습니다. 이 칸을 다시 누르거나 화면을 새로고침해 주세요. 이대로 검토하면 서버의 기본 모델로 합니다.';
}
$('aiModel').addEventListener('focus', () => {
  if (!modelsLoaded) loadModels();
});
async function loadHistory() {
  const response = await fetch('/api/reviews');
  const rows = await response.json();
  $('historyList').innerHTML = rows.length
    ? rows
        .map(
          r =>
            `<button class="history-item" data-id="${esc(r.id)}">${esc(new Date(r.created_at).toLocaleString('ko-KR'))} · ${esc(r.registration_number || '등록번호 미확인')} · ${esc(r.article_url || '업로드 기사')}</button>`
        )
        .join('')
    : '저장된 검토가 없습니다.';
  $('historyList')
    .querySelectorAll('button')
    .forEach(
      b =>
        (b.onclick = async () => {
          await showReview(await loadReview(b.dataset.id));
        })
    );
}
async function saveFeedback() {
  if (!selected) return;
  if (current?.preview) {
    $('feedbackStatus').textContent = 'AI 확인이 끝나 저장된 뒤에 수정을 저장할 수 있습니다.';
    return;
  }
  const finding = selected;
  const body = {
    finding_id: finding.id,
    corrected_status: $('correctedStatus').value,
    error_type: $('errorType').value,
    corrected_quote: $('correctedQuote').value,
    note: $('feedbackNote').value,
    verified: $('verified').checked,
    corrected_cell: correctedCell
  };
  const response = await fetch(`/api/reviews/${current.id}/feedback`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (selected === finding)
    $('feedbackStatus').textContent = response.ok
      ? correctedCell
        ? '검증한 정답 셀을 저장했습니다.'
        : '수정 이력을 저장했습니다.'
      : data.error;
  if (response.ok) loadAccuracy();
}
// 담당자 의견(2026-11-25): 고른 항목·보던 쪽을 함께 저장하고, zip 꾸러미로 내려받아 Claude에게 건넨다.
const NOTE_ROLE = { registration: '등록현황', questionnaire: '질문지', statistics: '결과통계표' };
function noteView() {
  return { role: $('pdfRole').value, page: pdfPage };
}
function updateNoteWhere() {
  const v = noteView(),
    parts = [];
  if (selected) parts.push(`선택한 항목 "${selected.item}"(${selected.status})`);
  if (current && pdfDoc) parts.push(`보고 있는 ${NOTE_ROLE[v.role] || v.role} ${v.page}쪽`);
  $('noteWhere').textContent = parts.length ? parts.join('과 ') + '을 함께 저장' : '지금 보고 있는 항목·쪽을 함께 저장';
}
function noteWhereText(c) {
  const f = c?.finding,
    v = c?.view,
    parts = [];
  if (f) parts.push(`${f.item} · ${f.status}${f.article_quote ? ` · 기사 "${f.article_quote}"` : ''}`);
  if (v) parts.push(`${NOTE_ROLE[v.role] || v.role} ${v.page}쪽`);
  return parts.join(' · ');
}
function renderNotes() {
  const list = current?.notes || [];
  $('noteList').innerHTML = list
    .map(
      n =>
        `<li><div><div class="notewhere">${esc(new Date(n.created_at).toLocaleString())}${n.delivered_at ? ' · Claude에게 전달됨 (' + esc(new Date(n.delivered_at).toLocaleString()) + ')' : ' · 아직 전달 전'}${noteWhereText(n.context) ? ' · ' + esc(noteWhereText(n.context)) : ''}</div><div class="notetext">${esc(n.text)}</div></div><button type="button" data-id="${esc(n.id)}" title="이 의견 지우기" aria-label="이 의견 지우기">✕</button></li>`
    )
    .join('');
  $('noteList')
    .querySelectorAll('button')
    .forEach(
      b =>
        (b.onclick = () =>
          confirmInline(
            b,
            '정말 지우기',
            () => deleteNote(b.dataset.id),
            () => noteMessage('한 번 더 누르면 이 의견이 지워집니다(되돌릴 수 없음).')
          ))
    );
  updateNoteWhere();
}
function showNoteCounts(c) {
  if (!c) return;
  $('downloadNotes').textContent = `새 의견 내려받기 (${c.fresh || 0}건)`;
  $('downloadNotes').disabled = !c.fresh;
}
async function loadNoteCounts() {
  try {
    const r = await fetch('/api/notes/counts');
    if (r.ok) showNoteCounts(await r.json());
  } catch {}
}
function noteMessage(text, error = false) {
  $('noteStatus').textContent = text;
  $('noteStatus').className = error ? 'error' : '';
}
async function saveNote() {
  if (!current) return;
  if (current.preview) {
    noteMessage('AI 확인이 끝나 저장된 뒤에 의견을 저장할 수 있습니다.', true);
    return;
  }
  const text = $('noteText').value.trim();
  if (!text) {
    noteMessage('의견 내용을 적어 주세요.', true);
    return;
  }
  const review = current,
    link = $('noteLink').checked,
    body = { text, ...(link ? { finding_id: selected?.id, view: noteView() } : {}) };
  $('saveNote').disabled = true;
  try {
    const r = await fetch(`/api/reviews/${review.id}/notes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await r.json();
    if (!r.ok) throw Error(data.error);
    review.notes = [data.note, ...(review.notes || [])];
    if (current === review) {
      $('noteText').value = '';
      renderNotes();
      noteMessage('의견을 저장했습니다.');
    }
    showNoteCounts(data.counts);
  } catch (error) {
    noteMessage('저장 실패: ' + error.message, true);
  } finally {
    $('saveNote').disabled = false;
  }
}
async function deleteNote(id) {
  if (!current) return;
  const review = current;
  try {
    const r = await fetch(`/api/reviews/${review.id}/notes/${id}`, { method: 'DELETE' });
    const data = await r.json();
    if (!r.ok) throw Error(data.error);
    review.notes = (review.notes || []).filter(n => n.id !== id);
    if (current === review) {
      renderNotes();
      noteMessage('의견을 지웠습니다.');
    }
    showNoteCounts(data.counts);
  } catch (error) {
    if (current === review) renderNotes();
    noteMessage('지우기 실패: ' + error.message, true);
  }
}
async function downloadNotes(scope) {
  const button = scope === 'all' ? $('downloadAllNotes') : $('downloadNotes');
  button.disabled = true;
  noteMessage('꾸러미를 만드는 중입니다…');
  try {
    const r = await fetch('/api/feedback-bundle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope })
    });
    if (!r.ok) {
      const data = await r.json().catch(() => ({}));
      throw Error(data.error || '내려받지 못했습니다.');
    }
    const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'feedback.zip';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await r.blob());
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    noteMessage(
      `${name} 파일을 내려받았습니다. 프로젝트의 feedback-inbox 폴더에 넣고 Claude에게 "의견 확인해 줘"라고 말해 주세요.`
    );
    if (current) {
      const again = await fetch('/api/reviews/' + current.id);
      if (again.ok) {
        current.notes = (await again.json()).notes;
        renderNotes();
      }
    }
  } catch (error) {
    noteMessage(error.message, true);
  } finally {
    button.disabled = false;
    loadNoteCounts();
  }
}
$('saveNote').onclick = saveNote;
$('downloadNotes').onclick = () => downloadNotes('new');
$('downloadAllNotes').onclick = () => downloadNotes('all');
$('noteText').addEventListener('focus', updateNoteWhere);
$('noteText').addEventListener('input', () => {
  updateNoteWhere();
  if ($('noteStatus').className !== 'error') noteMessage('');
});
loadNoteCounts();
$('run').onclick = start;
loadModels();
$('saveFeedback').onclick = saveFeedback;
$('copyTab').onclick = showCopy;
$('originalTab').onclick = showOriginal;
$('pdfSurvey').onchange = () => openSurveyTab($('pdfSurvey').value);
$('pdfRole').onchange = () => {
  pdfPage = 1;
  pdfAnchor = null;
  clearPdfFind();
  openPdf();
};
$('prevPage').onclick = () => {
  pdfPage = Math.max(1, pdfPage - 1);
  renderPdf();
};
$('nextPage').onclick = () => {
  pdfPage = Math.min(pdfDoc?.numPages || 1, pdfPage + 1);
  renderPdf();
};
$('pdfDown').onclick = () => {
  pdfFit = false;
  pdfScale = Math.max(0.5, pdfScale - 0.2);
  renderPdf();
};
$('pdfUp').onclick = () => {
  pdfFit = false;
  pdfScale = Math.min(3, pdfScale + 0.2);
  renderPdf();
};
$('articleDown').onclick = () => {
  articleScale = Math.max(0.7, articleScale - 0.1);
  renderArticle();
};
$('articleUp').onclick = () => {
  articleScale = Math.min(2, articleScale + 0.1);
  renderArticle();
};
loadHistory();
// 화면 개편(2026-11-21): 관리자 보기 토글(브라우저에 기억), 입력 다시 열기, 폭 맞춤, 창 크기 변경 시 다시 맞춤
function setAdmin(on) {
  document.body.classList.toggle('admin', on);
  $('adminToggle').textContent = on ? '관리자 보기 닫기' : '관리자 보기 (검토 결과·정확도·History)';
  try {
    localStorage.setItem('nesdc-admin', on ? '1' : '0');
  } catch {}
}
try {
  setAdmin(localStorage.getItem('nesdc-admin') === '1');
} catch {
  setAdmin(false);
}
$('adminToggle').onclick = () => setAdmin(!document.body.classList.contains('admin'));
$('reopenInputs').onclick = () => {
  $('inputPanel').classList.remove('collapsed');
  $('inputPanel').scrollIntoView();
};
// 파일 칸은 이전 검토의 파일을 계속 들고 있으므로, 이번 건에 _3이 없으면 비울 수 있게 한다(다른 조사 표와 대조 방지).
// 칸마다 PDF를 여러 개 넣는다. 다시 고르면 추가되고 ✕로 하나씩 뺀다. 묶음 규칙은 surveygroups.mjs(2026-11-23).
function currentSurveyGroups() {
  return window.groupSurveyFiles
    ? window.groupSurveyFiles(chosenFiles, fileAssignments)
    : { surveys: [], problems: [], unassigned: [] };
}
function clearInputStatus() {
  if ($('run').disabled) return;
  $('status').className = '';
  $('status').textContent = '';
}
function addSurveyFiles(role) {
  for (const file of [...$(role).files]) {
    if (
      chosenFiles[role].some(
        x => x.name === file.name && x.size === file.size && x.file.lastModified === file.lastModified
      )
    )
      continue;
    chosenFiles[role].push({ id: 'file-' + ++fileSerial, name: file.name, size: file.size, file });
  }
  $(role).value = '';
  clearInputStatus();
  renderSurveyInputs();
}
function removeSurveyFile(role, id) {
  if ($('run').disabled) return;
  chosenFiles[role] = chosenFiles[role].filter(x => x.id !== id);
  delete fileAssignments[id];
  clearInputStatus();
  renderSurveyInputs();
}
// 새로 시작: 로그아웃 없이 다음 기사를 검토하도록 입력과 결과 화면을 처음 상태로 비운다. 저장된 검토 기록은 그대로 둔다(2026-11-23).
function startOver() {
  if ($('run').disabled) return;
  surveyTabSerial++;
  renderSerial++;
  if (pdfRenderTask) pdfRenderTask.cancel();
  current = null;
  selected = null;
  pdfDoc = null;
  pdfDocKey = null;
  pdfAnchor = null;
  pdfPage = 1;
  for (const role of FILE_ROLES) {
    chosenFiles[role] = [];
    $(role).value = '';
  }
  for (const id of Object.keys(fileAssignments)) delete fileAssignments[id];
  $('articlePdf').value = '';
  $('articleHtml').value = '';
  $('pasteText').value = '';
  $('url').value = '';
  if ($('initialUrl')) $('initialUrl').value = '';
  if ($('initialText')) $('initialText').value = '';
  $('kind').value = 'initial';
  showPdfArea();
  $('answerView').innerHTML = '';
  $('status').className = '';
  $('status').textContent = '';
  $('resultPanel').hidden = true;
  $('comparePanel').hidden = true;
  $('inputPanel').classList.remove('collapsed');
  $('surveyTabs').hidden = true;
  $('surveyTabs').innerHTML = '';
  $('surveyCurrent').hidden = true;
  $('surveyCurrent').textContent = '';
  $('mergedNote').hidden = true;
  $('pdfSurvey').hidden = true;
  $('pdfSurvey').innerHTML = '';
  for (const id of ['summary', 'articleText', 'findings', 'pdfMarks', 'aiState', 'articleMeta']) $(id).innerHTML = '';
  $('findingDetail').textContent = '';
  $('pdfMessage').textContent = '';
  $('pageLabel').textContent = '1 / 1';
  $('pdfBox').hidden = true;
  $('pdfFindText').value = '';
  clearPdfFind();
  $('pdfCanvas').width = 0;
  $('pdfCanvas').height = 0;
  $('originalFrame').src = 'about:blank';
  showCopy();
  resetFeedbackCell();
  $('correctedQuote').value = '';
  $('errorType').value = '';
  $('feedbackNote').value = '';
  $('verified').checked = false;
  $('feedbackStatus').textContent = '';
  $('noteText').value = '';
  $('noteList').innerHTML = '';
  noteMessage('');
  updateNoteWhere();
  renderSurveyInputs();
  window.scrollTo(0, 0);
  $('url').focus();
}
function renderSurveyInputs() {
  const running = $('run').disabled;
  document.querySelectorAll('.startover').forEach(b => (b.disabled = running));
  for (const role of FILE_ROLES) {
    const box = $('list-' + role);
    box.innerHTML = chosenFiles[role].length
      ? chosenFiles[role]
          .map(
            x =>
              `<span class="filechip">${esc(x.name)}<button type="button" data-id="${esc(x.id)}" aria-label="${esc(x.name)} 빼기" title="이 파일 빼기"${running ? ' disabled' : ''}>✕</button></span>`
          )
          .join('')
      : '<span class="empty">선택된 파일 없음</span>';
    box.querySelectorAll('button').forEach(b => (b.onclick = () => removeSurveyFile(role, b.dataset.id)));
  }
  const any = FILE_ROLES.some(role => chosenFiles[role].length),
    groups = currentSurveyGroups(),
    panel = $('surveyGroups');
  panel.hidden = !any;
  const name = s => s.number || s.registration.name;
  $('surveyNow').textContent = groups.surveys.length
    ? `조사 ${groups.surveys.length}개: ` +
      groups.surveys.map(s => `${name(s)}(${s.statistics ? '_3 있음' : '_3 없음'})`).join(' · ')
    : '';
  if (!any) {
    panel.innerHTML = '';
    return;
  }
  const has = (s, role, label, none) => `<span>${label} ${s[role] ? '있음' : none}</span>`;
  panel.innerHTML =
    '<b>조사 묶음 확인</b>' +
    groups.surveys
      .map(
        (s, k) =>
          `<div class="grouprow"><b>조사 ${k + 1}</b><span>${esc(name(s))}</span>${has(s, 'registration', '_1', '없음')}${has(s, 'questionnaire', '_2', '없음')}${has(s, 'statistics', '_3', '없음(결과 수치는 회색)')}</div>`
      )
      .join('') +
    groups.unassigned
      .map(
        x =>
          `<label class="groupassign">${esc(x.name)} <select data-id="${esc(x.id)}" aria-label="${esc(x.name)}의 조사 선택"${running ? ' disabled' : ''}><option value="">어느 조사 파일인가요?</option>${groups.surveys.map((s, k) => `<option value="${esc(s.key)}">조사 ${k + 1} (${esc(name(s))})</option>`).join('')}</select></label>`
      )
      .join('') +
    (groups.problems.length
      ? `<ul class="groupproblems">${groups.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`
      : '');
  panel.querySelectorAll('select').forEach(
    select =>
      (select.onchange = () => {
        if (select.value) fileAssignments[select.dataset.id] = select.value;
        else delete fileAssignments[select.dataset.id];
        clearInputStatus();
        renderSurveyInputs();
      })
  );
}
for (const role of FILE_ROLES) $(role).addEventListener('change', () => addSurveyFiles(role));
document.querySelectorAll('.addfile').forEach(b => (b.onclick = () => $(b.dataset.role).click()));
document.querySelectorAll('.startover').forEach(b => (b.onclick = startOver));
renderSurveyInputs();
$('pdfFitBtn').onclick = () => {
  pdfFit = true;
  renderPdf();
};
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (pdfFit && pdfDoc) renderPdf();
  }, 200);
});
