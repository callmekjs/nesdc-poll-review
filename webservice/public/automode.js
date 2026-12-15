// 자동·반자동 모드(2026-12-13 시험판, 12-14 웹 배포·기본 켜짐). 끄려면 서버에 NESDC_AUTO_MODE=0.
// 반자동 = 지금 방식(기사 주소를 직접 붙여 넣음). 자동 = AI가 기사를 찾고, 찾은 기사마다 지금의 검토를 그대로 돌린다.
(function(){
  let autoRunning=false,autoStop=false,lastRun=null;
  const statusOf=data=>{const f=(data.findings||[]).filter(x=>x.article);const n=s=>f.filter(x=>x.status===s).length;
    return {red:n('수치 불일치')+n('내용 불일치')+n('누락 의심'),gray:n('추가 확인 필요'),green:n('충족·일치')};};
  function setMode(mode){
    document.body.dataset.mode=mode;
    document.querySelectorAll('.modebtn').forEach(b=>{b.classList.toggle('primary',b.dataset.mode===mode);b.setAttribute('aria-pressed',b.dataset.mode===mode);});
    document.querySelectorAll('.semi-only').forEach(el=>el.hidden=mode==='auto');
    document.querySelectorAll('.auto-only').forEach(el=>el.hidden=mode!=='auto');
    $('pasteField').hidden=mode==='auto';
    if(mode!=='auto')$('autoPanel').hidden=true;else if($('autoRows').children.length)$('autoPanel').hidden=false;
    $('modeHelp').textContent=mode==='auto'
      ?'자동 모드(시험판): 등록현황·질문지(결과통계표는 선택)만 올리면, 네이버 뉴스 목록으로 인용 기사를(네이버가 못 찾을 때만 AI 검색), AI로 최초 공표 글을 찾아 한 건씩 검토합니다. [AI로 회색 숫자도 확인]을 켜면 반자동과 똑같이 AI까지 검토하고(회색이 줄어듦), 끄면 규칙만으로 빨리 검토한 뒤 필요한 기사만 [AI 확인]을 누릅니다. 찾은 기사가 이 조사 기사가 맞는지는 꼭 확인하세요.'
      :'반자동 모드(지금 방식): 직접 찾은 기사 주소를 붙여 넣고 검토합니다.';
  }
  // 자동으로 못 읽은 기사(사이트 차단·연결 실패·본문 없음 등)는 이 단추로 바로 반자동 검토로 넘긴다(2026-12-13 담당자 요청):
  // 올린 PDF는 그대로 두고, 기사 주소·검토 종류를 채우고, 원래 기사를 새 탭에 열어 본문을 복사해 붙여 넣게 한다.
  function semiFor(a){
    setMode('semi');
    $('url').value=a.url;$('kind').value=a.kind==='initial'?'initial':'citation';
    $('pasteText').value='';
    window.open(a.url,'_blank','noopener');
    $('pasteField').scrollIntoView({block:'center'});$('pasteText').focus();
    $('pasteHelp').innerHTML='<b>자동 모드에서 넘어온 기사입니다.</b> 새 탭에 열린 기사에서 제목부터 본문 끝까지 복사해 여기에 붙여 넣고 검토 단추를 누르세요. 올린 PDF는 그대로 씁니다. 자동 검토 목록은 위의 "자동 모드" 단추를 누르면 다시 보입니다.';
  }
  function semiButton(tr,a){if(!tr)return;const box=tr.querySelector('.autoopen');const b=document.createElement('button');b.type='button';b.textContent='반자동으로 검토';b.title='기사 본문을 직접 붙여 넣어 검토합니다';b.onclick=()=>semiFor(a);box.append(' ',b);}
  // 비용 줄이기(2026-12-13): 자동 검토는 규칙만(AI 없음)으로 하고, AI는 담당자가 이 단추를 누른 기사에만 돌린다.
  // 저장된 PDF·본문·그림으로 다시 판정하므로 기사 사이트에 다시 접속하지 않는다. AI는 회색을 초록으로만 바꾸고(칸 확인), 끝나면 결과를 연다.
  function aiButton(tr,id,cell,doubt,model){
    const box=tr.querySelector('.autoopen');const b=document.createElement('button');b.type='button';b.textContent='AI 확인';b.title='이 기사만 AI로 회색 숫자를 한 번 더 확인합니다(비용 발생)';
    b.onclick=async()=>{b.disabled=true;b.textContent='AI 확인 중…';
      try{const r=await fetch('/api/reviews/'+id+'/ai',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model})});const d=await r.json();if(!r.ok)throw Error(d.error);
        const c=statusOf(d);cell.innerHTML=`<span class="badge issue">빨강 ${c.red}</span> <span class="badge review">회색 ${c.gray}</span> <span class="badge good">초록 ${c.green}</span> <span class="aichip">AI 확인함</span>${doubt}`;
        b.remove();await showReview(d);$('comparePanel').scrollIntoView({block:'start'});}
      catch(error){b.disabled=false;b.textContent='AI 확인';alert('AI 확인 실패: '+error.message);}};
    box.append(' ',b);
  }
  function row(a,k){return `<tr data-k="${k}"><td>${k+1}</td><td>${esc(a.outlet||'—')}<br><a href="${esc(a.url)}" target="_blank" rel="noreferrer noopener" class="muted" style="font-size:11px">${esc(a.title||a.url)}</a></td><td>${a.kind==='initial'?'<b>최초 공표</b>':'인용'}${a.weak?' <span class="muted" style="font-size:11px" title="제목·요약에 이번 조사 날짜·표본 수가 없고 기관 이름과 숫자만 있는 기사(해설·칼럼 등)">· 관련 근거 약함</span>':''}<br><span class="muted" style="font-size:11px">${{naver:'네이버',ai:'AI 검색',both:'네이버+AI',initial:'_1 매체(AI가 찾음)'}[a.source]||''}${a.published?' · '+esc(new Date(a.published).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})):''}</span></td><td class="autostate">대기</td><td class="autoopen"></td></tr>`;}
  // 남은 기사 이어서 검토(2026-12-15 담당자 요청): 상한에 걸렸거나 멈춘 뒤 남은 기사를, 기사 찾기(네이버·AI 검색)를 다시 하지 않고
  // 이미 찾은 목록 그대로 이어서 검토한다(찾기 토큰·시간 절약). 한 번에 검토하는 수는 같은 상한을 따른다.
  async function reviewRows(ctx,ks){
    const {found,f,item,model,before,sameUrl}=ctx,status=$('autoStatus'),useAi=$('autoAi')?.checked!==false;
    $('autoMore').hidden=true;
    let done=0,fresh=0,reused=0;const pending=[];
    for(const k of ks){
      const a=found.articles[k];
      if(autoStop){pending.push(k);const c=$('autoRows').querySelector(`tr[data-k="${k}"] .autostate`);if(c)c.textContent='검토 안 함(멈춤)';continue;}
      const old=before[sameUrl(a.url)];
      if(old){const tr=$('autoRows').querySelector(`tr[data-k="${k}"]`),cell=tr.querySelector('.autostate');
        try{const x=await fetch('/api/reviews/'+old.id);let d=await x.json();if(!x.ok)throw Error(d.error);
          // 이미 검토한 기사는 AI도 기사 접속도 다시 하지 않는다(2026-12-14 담당자: 비용). 필요하면 담당자가 [AI 확인]을 직접 누른다.
          const c=statusOf(d);
          cell.innerHTML=`<span class="badge issue">빨강 ${c.red}</span> <span class="badge review">회색 ${c.gray}</span> <span class="badge good">초록 ${c.green}</span><br><span class="muted" style="font-size:11px">이미 검토함(${esc(new Date(old.created_at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}))}) — 건너뜀(AI·접속 안 함)</span>${d.ai?.reason==='rules_only'?'':' <span class="aichip">AI 확인함</span>'}`;
          tr.querySelector('.autoopen').innerHTML=`<button type="button">결과 열기</button>`;
          tr.querySelector('.autoopen button').onclick=async()=>{await showReview(d);$('comparePanel').scrollIntoView({block:'start'});};
          if(d.ai?.reason==='rules_only')aiButton(tr,old.id,cell,'',model);
          reused++;done++;continue;}
        catch(error){/* 저장 결과를 못 열면 새로 검토한다 */}
      }
      if(a.early){$('autoRows').querySelector(`tr[data-k="${k}"] .autostate`).innerHTML='<span class="badge issue">지정일시 전 게재</span><br><span class="muted" style="font-size:11px">다른 조사이거나 사전 공표일 수 있어 자동 검토하지 않았습니다 — 직접 확인</span>';semiButton($('autoRows').querySelector(`tr[data-k="${k}"]`),a);continue;}
      if(fresh>=found.reviewLimit){pending.push(k);$('autoRows').querySelector(`tr[data-k="${k}"] .autostate`).textContent='검토 안 함(상한)';continue;}
      const tr=$('autoRows').querySelector(`tr[data-k="${k}"]`),cell=tr.querySelector('.autostate');
      fresh++;cell.textContent='검토 중…';status.textContent=`② 기사 ${k+1}/${found.articles.length} 검토 중입니다(한 건에 30초~2분): ${a.outlet||a.url}`;
      try{
        // PDF 보고서(최초 공표가 조사기관 홈페이지 보고서인 경우 등)는 서버가 내려받아 '기사 PDF'로 검토한다.
        const isPdf=/\.pdf(?:$|[?#])/i.test(a.url);
        let body={url:a.url,kind:a.kind,surveys:[item],files:{},model,ai:useAi};
        if(isPdf){const p=await fetch('/api/auto/pdf',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:a.url})});const pj=await p.json();if(!p.ok)throw Error(pj.error);body={kind:a.kind,surveys:[item],files:{articlePdf:pj},model,ai:useAi,sourceUrl:a.url};}
        const r=await fetch('/api/reviews',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
        const data=await r.json();if(!r.ok)throw Error(data.error);
        // 본문이 거의 없으면(예: '본문 하단 첨부 파일 참조' 게시글) 빨강은 믿을 수 없다 — 판정 대신 직접 확인으로.
        if((data.article?.text||'').replace(/\s+/g,'').length<300){cell.innerHTML=`<span class="badge review">본문 거의 없음(${(data.article?.text||'').replace(/\s+/g,'').length}자)</span><br><span class="muted" style="font-size:11px">내용이 첨부 파일에 있는 글일 수 있습니다 — 직접 확인</span>`;tr.querySelector('.autoopen').innerHTML=`<button type="button">결과 열기</button>`;tr.querySelector('.autoopen button').onclick=async()=>{const x=await fetch('/api/reviews/'+data.id);await showReview(await x.json());};semiButton(tr,a);done++;continue;}
        const c=statusOf(data);
        const h=await fetch('/api/auto/hints',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({facts:f,text:data.article?.text||''})}).then(x=>x.json()).catch(()=>({}));
        const doubt=!h.agency?'<br><span class="badge review">조사기관 이름이 기사에 없음 — 이 조사 기사인지 확인</span>':!h.sample?'<br><span class="muted">표본 수는 기사에 없음</span>':'';
        cell.innerHTML=`<span class="badge issue">빨강 ${c.red}</span> <span class="badge review">회색 ${c.gray}</span> <span class="badge good">초록 ${c.green}</span> ${data.ai?.reason==='rules_only'?'<span class="muted" style="font-size:11px">규칙만</span>':'<span class="aichip">AI 확인함</span>'}${doubt}`;
        tr.querySelector('.autoopen').innerHTML=`<button type="button">결과 열기</button>`;
        tr.querySelector('.autoopen button').onclick=async()=>{const x=await fetch('/api/reviews/'+data.id);await showReview(await x.json());$('comparePanel').scrollIntoView({block:'start'});};
        if(data.ai?.reason==='rules_only')aiButton(tr,data.id,cell,doubt,model);
        done++;
      }catch(error){const msg=/failed to fetch|networkerror|load failed/i.test(error.message)?'검토 서버와 연결이 끊겼습니다(failed to fetch)':error.message;cell.innerHTML=`<span class="badge review">기사 못 읽음</span> <span class="muted" style="font-size:11px">${esc(msg).slice(0,160)}</span>`;semiButton(tr,a);}
    }
    ctx.pending=pending;
    status.textContent=`${autoStop?'멈춤':'자동 검토 끝'} · 이번에 ${ks.length}건 중 ${done}건 검토${reused?`(이미 검토한 ${reused}건은 저장된 결과)`:''}${pending.length?` · 남은 기사 ${pending.length}건`:''} · 모두 "자동 검토 · 사람 확인 전" 결과입니다.`;
    if(pending.length){const b=$('autoMore');b.hidden=false;b.textContent=`남은 ${pending.length}건 이어서 검토(최대 ${Math.min(pending.length,found.reviewLimit)}건)`;}
    if(typeof loadHistory==='function')loadHistory();
  }
  async function runMore(){
    if(autoRunning||!lastRun?.pending?.length)return;
    autoRunning=true;autoStop=false;$('autoRun').textContent='멈추기';$('autoStatus').className='';
    for(const k of lastRun.pending){const c=$('autoRows').querySelector(`tr[data-k="${k}"] .autostate`);if(c)c.textContent='기다리는 중';}
    try{await reviewRows(lastRun,lastRun.pending);}
    catch(error){$('autoStatus').className='error';$('autoStatus').textContent='실패: '+error.message;}
    finally{autoRunning=false;$('autoRun').textContent='자동 검토 시작';}
  }
  async function runAuto(){
    if(autoRunning){autoStop=true;$('autoRun').textContent='멈추는 중…';return;}
    const status=$('autoStatus');status.className='';
    try{
      const grouped=currentSurveyGroups();
      if(grouped.problems.length)throw Error(grouped.problems.join(' '));
      if(grouped.surveys.length!==1)throw Error('자동 모드 시험판은 조사 1개(등록현황·질문지 한 쌍)만 받습니다.');
      const survey=grouped.surveys[0];
      if(!survey.registration||!survey.questionnaire)throw Error('등록현황·질문지 PDF를 올려 주세요.');
      autoRunning=true;autoStop=false;$('autoRun').textContent='멈추기';$('autoMore').hidden=true;lastRun=null;
      const item={};for(const role of FILE_ROLES)if(survey[role])item[role]={name:survey[role].file.name,base64:await fileBase64(survey[role].file)};
      const model=$('aiModel').value||undefined,t0=Date.now(),useAi=$('autoAi')?.checked!==false;
      const tick=setInterval(()=>{status.textContent=`① 등록현황을 읽고 네이버 뉴스·AI 검색으로 기사를 찾는 중입니다(1~3분)… ${Math.round((Date.now()-t0)/1000)}초`;},1000);
      let found;
      try{const r=await fetch('/api/auto/find',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({registration:item.registration,model})});found=await r.json();if(!r.ok)throw Error(found.error);}
      finally{clearInterval(tick);}
      const f=found.facts;
      const sameUrl=u=>{let raw=String(u||'').trim().replace(/\/+$/,'').replace(/%26/gi,'&').replace(/%3D/gi,'=').replace(/%3F/gi,'?');if(/^[^?]*&/.test(raw))raw=raw.replace('&','?');try{const x=new URL(raw);x.hash='';x.hostname=x.hostname.toLowerCase().replace(/^(?:www|m|mobile)\./,'');for(const k of [...x.searchParams.keys()])if(/^(?:utm_|input$|from$|ref$|fbclid$|gclid$)/i.test(k))x.searchParams.delete(k);return (x.hostname+x.pathname.replace(/\/+$/,'')+(x.searchParams.toString()?'?'+x.searchParams.toString():''));}catch{return raw.replace(/#.*$/,'').replace(/\/+$/,'');}};
      {const seen=new Set();found.articles=found.articles.filter(a=>{const k=sameUrl(a.url);if(seen.has(k))return false;seen.add(k);return true;});}
      $('autoFacts').innerHTML=`<b>등록번호 ${esc(f.number||'?')}</b> · ${esc(f.agency||'')} · 조사일 ${esc(f.surveyDays.join(', '))} · ${esc(f.sample||'?')}명<br>최초 공표 매체(_1): ${esc(f.media||'?')} · 지정일시 ${esc(f.designated||'?')} · ${(found.initial||[]).map(i=>i.url?`최초 공표 글 찾음(${esc(i.domain||'')})`:i.error?'최초 공표 찾기 실패':`최초 공표 글 못 찾음${i.domain?' (매체 주소 '+esc(i.domain)+')':''} — 직접 확인`).join(' · ')}<br><span class="muted">${found.seconds}초 · 기사 후보 ${found.articles.length}건 · 네이버 ${found.naver?.state==='used'?`${found.naver.count}건(검색 ${found.naver.calls}번, 받은 기사 ${found.naver.raw}건 중${found.naver.dropped?`, 날짜·표본 수가 다른 조사 기사 ${found.naver.dropped}건 뺌`:''})`:found.naver?.state==='no_key'?'열쇠 없음':'실패: '+esc(found.naver?.error||'')} · AI 검색 ${found.aiSkipped?'안 함(네이버로 찾음 · 토큰 절약)':found.aiError?'실패: '+esc(found.aiError):`${found.aiCount}건(검색 ${found.searches}번)`} · 검토는 앞에서부터 ${found.reviewLimit}건까지(남은 기사는 [남은 기사 이어서 검토] 단추로 — 기사 찾기를 다시 하지 않음)${found.alreadyReviewed?` · 이미 검토한 기사 ${found.alreadyReviewed}건은 목록에서 뺌`:''}</span>`;
      $('autoRows').innerHTML=found.articles.map(row).join('')||`<tr><td colspan="5">${found.alreadyReviewed?'새로 찾은 기사가 없습니다(찾은 기사는 모두 이미 검토함).':'기사를 찾지 못했습니다.'} 반자동 모드로 직접 주소를 넣어 주세요.</td></tr>`;
      $('autoPanel').hidden=false;
      // 이어서 하기(12-14): 같은 등록번호로 이미 검토한 기사는 다시 검토하지 않고(AI도 안 씀) 저장된 결과만 보여 준다. 상한은 새로 검토한 기사만 센다.
      const before=await fetch('/api/auto/reviewed',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({number:f.number,urls:found.articles.map(a=>a.url)})}).then(x=>x.ok?x.json():{}).then(x=>x.reviewed||{}).catch(()=>({}));
      lastRun={found,f,item,model,before,sameUrl,pending:[]};
      await reviewRows(lastRun,[...found.articles.keys()]);
    }catch(error){status.className='error';status.textContent='실패: '+error.message;}
    finally{autoRunning=false;$('autoRun').textContent='자동 검토 시작';}
  }
  fetch('/api/auto/available').then(r=>r.ok?r.json():null).then(info=>{
    if(!info?.on)return;
    $('modeBar').hidden=false;
    document.querySelectorAll('.modebtn').forEach(b=>b.onclick=()=>{if(!autoRunning)setMode(b.dataset.mode);});
    $('autoRun').onclick=runAuto;$('autoMore').onclick=runMore;
    setMode('semi');
  }).catch(()=>{});
})();
