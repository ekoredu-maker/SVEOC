
(() => {
  'use strict';

  const STORAGE_KEY = 'sv_office_program_v1';
  const DRAFT_KEY = 'sv_office_program_draft_v1';
  const VIOLENCE_TYPES = ['신체폭력','언어폭력','금품갈취','강요','따돌림','성폭력','사이버폭력','복합','기타'];
  const STATUS_LIST = ['접수중','자료보완중','조사중','사례회의 예정','사례회의 완료','심의중','심의완료','종결'];
  const HEADER_ALIASES = {
    caseNo:['사안번호','접수번호'],
    receivedAt:['접수일시','접수일','보고일시'],
    schoolName:['학교명','소속학교'],
    violenceTypes:['폭력유형','유형'],
    status:['상태','처리상태'],
    committeeResult:['심의결과','결과'],
    actionCode:['가해조치','조치','조치사항']
  };

  const state = {
    settings: defaultSettings(),
    cases: [],
    counter: 1,
    privacy: false,
    currentCaseId: null,
    currentPage: 'page-dashboard',
    notifiedDeadlines: {},
    lastActivity: Date.now(),
    autoLockTimer: null,
    draftTimer: null
  };

  function defaultSettings(){
    return {
      office:'', dept:'', manager:'', position:'', phone:'', email:'', memo:'',
      pinHash:'', autoLockMinutes:0, alertHours:24, notifications:false
    };
  }

  function $(id){ return document.getElementById(id); }
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, s => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
  const now = () => new Date();
  const todayISO = () => formatDate(now(), true);
  const nowInput = () => {
    const d = new Date();
    const tzOffset = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - tzOffset).toISOString().slice(0,16);
  };
  function formatDate(dateOrString, onlyDate=false){
    if(!dateOrString) return '';
    const d = dateOrString instanceof Date ? dateOrString : new Date(dateOrString);
    if(Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth()+1).padStart(2,'0');
    const da = String(d.getDate()).padStart(2,'0');
    const hh = String(d.getHours()).padStart(2,'0');
    const mm = String(d.getMinutes()).padStart(2,'0');
    return onlyDate ? `${y}-${m}-${da}` : `${y}-${m}-${da} ${hh}:${mm}`;
  }
  function safeDate(v){ const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; }
  function toast(msg, ms=1800){
    const t = $('toast');
    t.textContent = msg;
    t.style.display = 'block';
    clearTimeout(t._timer);
    t._timer = setTimeout(()=>t.style.display='none', ms);
  }
  function downloadBlob(name, blob){
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href), 1200);
  }
  async function sha256(text){
    if(window.crypto && crypto.subtle){
      const buf = new TextEncoder().encode(text);
      const hash = await crypto.subtle.digest('SHA-256', buf);
      return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');
    }
    return 'plain:' + text;
  }

  function saveState(){
    const payload = {
      settings: state.settings,
      cases: state.cases,
      counter: state.counter,
      notifiedDeadlines: state.notifiedDeadlines
    };
    try{
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return true;
    }catch(err){
      console.error(err);
      toast('저장 공간이 부족하거나 저장에 실패했습니다.', 2200);
      return false;
    }
  }
  function loadState(){
    try{
      const raw = localStorage.getItem(STORAGE_KEY);
      if(!raw){ return; }
      const data = JSON.parse(raw);
      if(data && typeof data === 'object'){
        state.settings = {...defaultSettings(), ...(data.settings || {})};
        state.cases = Array.isArray(data.cases) ? data.cases : [];
        state.counter = Number.isFinite(Number(data.counter)) ? Number(data.counter) : (state.cases.length + 1);
        state.notifiedDeadlines = data.notifiedDeadlines || {};
      }
    }catch(err){ console.error(err); }
  }
  function saveDraft(){
    const draft = collectReceptionForm(false);
    try{ localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); }catch(err){ console.error(err); }
  }
  function loadDraft(){
    try{
      const raw = localStorage.getItem(DRAFT_KEY);
      if(!raw) return;
      fillReceptionForm(JSON.parse(raw), true);
    }catch(err){ console.error(err); }
  }
  function clearDraft(){ localStorage.removeItem(DRAFT_KEY); }

  function newCaseNo(){
    const y = now().getFullYear();
    return `${y}-${String(state.counter).padStart(4,'0')}`;
  }

  function markActivity(){ state.lastActivity = Date.now(); }
  function activateAutoLock(){
    clearInterval(state.autoLockTimer);
    const minutes = Number(state.settings.autoLockMinutes || 0);
    if(!minutes) return;
    state.autoLockTimer = setInterval(() => {
      if(Date.now() - state.lastActivity > minutes * 60 * 1000){
        toast('자동 잠금되었습니다.');
        lockApp();
      }
    }, 20000);
  }

  function lockApp(){
    $('loginPw').value = '';
    $('loginScreen').style.display = 'flex';
    $('app').style.display = 'none';
  }
  async function ensureDefaultPin(){
    if(!state.settings.pinHash){
      state.settings.pinHash = await sha256('1234');
      saveState();
    }
  }
  async function login(){
    const input = $('loginPw').value;
    const hash = await sha256(input);
    if(hash !== state.settings.pinHash){
      toast('비밀번호가 올바르지 않습니다.');
      return;
    }
    $('loginScreen').style.display = 'none';
    $('app').style.display = 'flex';
    markActivity();
    activateAutoLock();
    renderAll();
  }

  function buildViolenceChecks(){
    const host = $('violenceTypeChecks');
    host.innerHTML = VIOLENCE_TYPES.map(type => `
      <label class="checkItem"><input type="checkbox" value="${type}"> <span>${type}</span></label>
    `).join('');
  }
  function selectedViolenceTypes(){
    return [...$('violenceTypeChecks').querySelectorAll('input:checked')].map(el => el.value);
  }
  function setViolenceTypes(list){
    const values = new Set(Array.isArray(list) ? list : []);
    [...$('violenceTypeChecks').querySelectorAll('input')].forEach(el => { el.checked = values.has(el.value); });
  }

  function normalizeNames(text){
    return String(text || '')
      .split(/\n|,/)
      .map(v => v.trim())
      .filter(Boolean);
  }

  function collectReceptionForm(strict=true){
    const data = {
      id: state.currentCaseId || `case_${Date.now()}`,
      caseNo: $('fCaseNo').value.trim() || newCaseNo(),
      receivedAt: $('fReceivedAt').value,
      incidentDate: $('fIncidentDate').value,
      schoolName: $('fSchoolName').value.trim(),
      schoolLevel: $('fSchoolLevel').value,
      reportSource: $('fReportSource').value,
      incidentPlace: $('fIncidentPlace').value.trim(),
      urgency: $('fUrgency').value,
      investRoute: $('fInvestRoute').value,
      violenceTypes: selectedViolenceTypes(),
      victims: normalizeNames($('fVictims').value),
      perps: normalizeNames($('fPerps').value),
      schoolContact: $('fSchoolContact').value.trim(),
      schoolSubmission: $('fSchoolSubmission').value,
      deadlineAt: $('fDeadlineAt').value,
      summary: $('fSummary').value.trim(),
      initialAction: $('fInitialAction').value.trim(),
      memo: $('fMemo').value.trim(),
      status: state.currentCaseId ? undefined : '접수중',
      reviewStage: state.currentCaseId ? undefined : '접수중',
      investigator: undefined,
      committee: undefined,
      createdAt: undefined,
      updatedAt: new Date().toISOString(),
      office: state.settings.office,
      manager: state.settings.manager
    };

    if(strict){
      clearErrorFields();
      if(!data.receivedAt) return failField('fReceivedAt', '접수일시를 입력하세요.');
      if(!data.incidentDate) return failField('fIncidentDate', '사건발생일을 입력하세요.');
      if(!data.schoolName) return failField('fSchoolName', '학교명을 입력하세요.');
      if(!data.violenceTypes.length) return failField('violenceTypeChecks', '폭력 유형을 1개 이상 선택하세요.');
      if(!data.summary) return failField('fSummary', '사안 개요를 입력하세요.');
    }
    return data;
  }
  function failField(id, msg){
    const el = $(id);
    if(el){ el.classList.add('errorField'); }
    toast(msg, 2200);
    return null;
  }
  function clearErrorFields(){
    document.querySelectorAll('.errorField').forEach(el => el.classList.remove('errorField'));
  }

  function fillReceptionForm(data, preserveId=false){
    if(!data) return;
    state.currentCaseId = preserveId ? (data.id || null) : (data.id || null);
    $('fCaseNo').value = data.caseNo || newCaseNo();
    $('fReceivedAt').value = data.receivedAt || nowInput();
    $('fIncidentDate').value = data.incidentDate || todayISO();
    $('fSchoolName').value = data.schoolName || '';
    $('fSchoolLevel').value = data.schoolLevel || '';
    $('fReportSource').value = data.reportSource || '';
    $('fIncidentPlace').value = data.incidentPlace || '';
    $('fUrgency').value = data.urgency || '일반';
    $('fInvestRoute').value = data.investRoute || '';
    setViolenceTypes(data.violenceTypes || []);
    $('fVictims').value = Array.isArray(data.victims) ? data.victims.join(', ') : (data.victims || '');
    $('fPerps').value = Array.isArray(data.perps) ? data.perps.join(', ') : (data.perps || '');
    $('fSchoolContact').value = data.schoolContact || '';
    $('fSchoolSubmission').value = data.schoolSubmission || '자료 대기';
    $('fDeadlineAt').value = data.deadlineAt || defaultDeadlineFrom(data.receivedAt || nowInput());
    $('fSummary').value = data.summary || '';
    $('fInitialAction').value = data.initialAction || '';
    $('fMemo').value = data.memo || '';
  }
  function resetReceptionForm(){
    state.currentCaseId = null;
    fillReceptionForm({
      caseNo:newCaseNo(), receivedAt:nowInput(), incidentDate:todayISO(), urgency:'일반', schoolSubmission:'자료 대기', deadlineAt:defaultDeadlineFrom(nowInput())
    });
    setViolenceTypes([]);
    clearDraft();
    clearErrorFields();
  }
  function defaultDeadlineFrom(receivedAt){
    const d = safeDate(receivedAt);
    if(!d) return '';
    d.setHours(d.getHours() + 48);
    const tzOffset = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - tzOffset).toISOString().slice(0,16);
  }

  function mergeCase(existing, incoming){
    const keep = existing || {};
    return {
      ...keep,
      ...incoming,
      id: keep.id || incoming.id || `case_${Date.now()}`,
      status: keep.status || incoming.status || '접수중',
      reviewStage: keep.reviewStage || incoming.reviewStage || '접수중',
      investigator: incoming.investigator ? {...(keep.investigator || {}), ...incoming.investigator} : (keep.investigator || null),
      committee: incoming.committee ? {...(keep.committee || {}), ...incoming.committee} : (keep.committee || null),
      createdAt: keep.createdAt || incoming.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }

  function saveCurrentCase(){
    const form = collectReceptionForm(true);
    if(!form) return;
    const idx = state.cases.findIndex(c => c.id === form.id || c.caseNo === form.caseNo);
    let record;
    if(idx >= 0){
      record = mergeCase(state.cases[idx], form);
      state.cases[idx] = record;
      toast('사안을 수정 저장했습니다.');
    }else{
      record = mergeCase(null, form);
      state.cases.unshift(record);
      state.counter += 1;
      toast('사안을 저장했습니다.');
    }
    saveState();
    clearDraft();
    state.currentCaseId = record.id;
    renderAll();
    fillReceptionForm(record, true);
  }

  function getCaseById(id){ return state.cases.find(c => c.id === id); }

  function renderAll(){
    syncTopbar();
    renderDashboard();
    renderCaseTable();
    renderFilters();
    renderStatsTable();
    renderManagePanel();
    checkDeadlineNotifications();
    saveState();
  }

  function syncTopbar(){
    const office = state.settings.office || '기본설정 필요';
    const manager = state.settings.manager ? `담당자 ${state.settings.manager}` : '담당자 미설정';
    $('topOffice').textContent = `${office} · ${manager}`;
    document.body.classList.toggle('hidePrivacy', state.privacy);
  }

  function renderDashboard(){
    const total = state.cases.length;
    const counts = {
      receipt: state.cases.filter(c => (c.status || '') === '접수중').length,
      invest: state.cases.filter(c => (c.status || '').includes('조사')).length,
      review: state.cases.filter(c => (c.status || '').includes('심의')).length,
      done: state.cases.filter(c => c.status === '종결' || c.reviewStage === '종결').length,
      due: dueCases().length
    };
    $('dashStats').innerHTML = [
      ['전체 사안', total],
      ['접수중', counts.receipt],
      ['조사중', counts.invest],
      ['심의중', counts.review],
      ['종결', counts.done],
      ['기한 도래', counts.due]
    ].map(([label, num]) => `<div class="statBox"><div class="num">${num}</div><div class="label">${label}</div></div>`).join('');

    renderBarChart('chartMonth', monthCountMap(), label => `${label}월`);
    renderBarChart('chartType', typeCountMap(), label => label);
    renderBarChart('chartSchool', schoolCountMap(8), label => label);

    const items = dueCases();
    $('deadlineList').innerHTML = !items.length
      ? '<div class="small muted">기한 도래 사안이 없습니다.</div>'
      : items.map(c => {
          const diff = diffText(c.deadlineAt);
          return `<div class="alert ${isOverdue(c.deadlineAt) ? 'danger' : 'warn'}"><strong>${esc(c.caseNo)}</strong> · <span class="privacyMask">${esc(c.schoolName)}</span><br><span class="small">기한 ${esc(formatDate(c.deadlineAt))} · ${esc(diff)}</span></div>`;
        }).join('');
  }

  function dueCases(){
    const thresholdHours = Number(state.settings.alertHours || 24);
    const nowMs = Date.now();
    return state.cases
      .filter(c => c.deadlineAt)
      .filter(c => ['종결'].indexOf(c.status) === -1)
      .filter(c => {
        const d = safeDate(c.deadlineAt);
        if(!d) return false;
        const diffHours = (d.getTime() - nowMs) / 3600000;
        return diffHours <= thresholdHours;
      })
      .sort((a,b) => new Date(a.deadlineAt) - new Date(b.deadlineAt));
  }
  function diffText(deadlineAt){
    const d = safeDate(deadlineAt);
    if(!d) return '미산정';
    const diffMs = d.getTime() - Date.now();
    const sign = diffMs < 0 ? '경과 ' : '남음 ';
    const abs = Math.abs(diffMs);
    const h = Math.floor(abs / 3600000);
    const m = Math.floor((abs % 3600000) / 60000);
    return `${sign}${h}시간 ${m}분`;
  }
  function isOverdue(deadlineAt){
    const d = safeDate(deadlineAt); return d ? d.getTime() < Date.now() : false;
  }

  function monthCountMap(){
    const map = {};
    for(let i=1;i<=12;i++) map[i] = 0;
    state.cases.forEach(c => {
      const d = safeDate(c.receivedAt);
      if(d) map[d.getMonth()+1] += 1;
    });
    return map;
  }
  function typeCountMap(){
    const map = {};
    VIOLENCE_TYPES.forEach(t => map[t] = 0);
    state.cases.forEach(c => (c.violenceTypes || []).forEach(t => map[t] = (map[t] || 0) + 1));
    return map;
  }
  function schoolCountMap(limit=10){
    const m = {};
    state.cases.forEach(c => { const k = c.schoolName || '미입력'; m[k] = (m[k] || 0) + 1; });
    return Object.fromEntries(Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,limit));
  }
  function renderBarChart(id, map, labelFormatter){
    const host = $(id);
    const rows = Object.entries(map || {}).filter(([,v]) => v > 0 || id === 'chartMonth');
    if(!rows.length){ host.innerHTML = '<div class="small muted">데이터가 없습니다.</div>'; return; }
    const max = Math.max(...rows.map(([,v]) => Number(v) || 0), 1);
    host.innerHTML = rows.map(([label, value]) => `
      <div class="barRow">
        <div class="small">${esc(labelFormatter ? labelFormatter(label) : label)}</div>
        <div class="barTrack"><div class="barFill" style="width:${(Number(value)/max)*100}%"></div></div>
        <div class="small mono">${value}</div>
      </div>`).join('');
  }

  function renderFilters(){
    const statusSel = $('filterStatus');
    const monthSel = $('filterMonth');
    const currentStatus = statusSel.value;
    const currentMonth = monthSel.value;
    statusSel.innerHTML = '<option value="">전체</option>' + STATUS_LIST.map(v => `<option>${v}</option>`).join('');
    monthSel.innerHTML = '<option value="">전체</option>' + Array.from({length:12}, (_,i)=>`<option value="${i+1}">${i+1}월</option>`).join('');
    statusSel.value = currentStatus;
    monthSel.value = currentMonth;
  }

  function renderCaseTable(){
    const q = $('searchCase').value.trim().toLowerCase();
    const fStatus = $('filterStatus').value;
    const fMonth = $('filterMonth').value;
    const rows = state.cases.filter(c => {
      const text = [c.caseNo,c.schoolName,(c.victims||[]).join(' '),(c.perps||[]).join(' '),(c.violenceTypes||[]).join(' '),c.summary].join(' ').toLowerCase();
      if(q && !text.includes(q)) return false;
      if(fStatus && c.status !== fStatus) return false;
      if(fMonth){ const d = safeDate(c.receivedAt); if(!d || String(d.getMonth()+1) !== String(fMonth)) return false; }
      return true;
    });
    $('caseTableBody').innerHTML = rows.length ? rows.map(c => `
      <tr>
        <td class="mono">${esc(c.caseNo)}</td>
        <td class="privacyMask">${esc(c.schoolName || '')}</td>
        <td>${esc(formatDate(c.receivedAt))}</td>
        <td>${esc((c.violenceTypes || []).join(', '))}</td>
        <td>${statusPill(c.status || '접수중')}</td>
        <td><span class="small ${isOverdue(c.deadlineAt) ? 'dangerText' : 'muted'}">${esc(c.deadlineAt ? diffText(c.deadlineAt) : '-')}</span></td>
        <td>
          <div class="tableBtns">
            <button class="miniBtn" data-act="edit" data-id="${c.id}">편집</button>
            <button class="miniBtn" data-act="select" data-id="${c.id}">관리</button>
            <button class="miniBtn" data-act="preview" data-id="${c.id}">미리보기</button>
            <button class="miniBtn danger" data-act="delete" data-id="${c.id}">삭제</button>
          </div>
        </td>
      </tr>
    `).join('') : '<tr><td colspan="7" class="muted">조건에 맞는 사안이 없습니다.</td></tr>';
  }
  function statusPill(status){
    const cls = status.includes('심의') ? 's-review' : status.includes('조사') ? 's-invest' : status.includes('종결') ? 's-close' : status.includes('완료') ? 's-done' : 's-receipt';
    return `<span class="statusPill ${cls}">${esc(status)}</span>`;
  }

  function renderManagePanel(){
    const c = state.currentCaseId ? getCaseById(state.currentCaseId) : null;
    $('mStatus').innerHTML = STATUS_LIST.map(v => `<option>${v}</option>`).join('');
    if(!c){
      $('manageEmpty').classList.remove('hidden');
      $('manageHost').classList.add('hidden');
      $('selectedSummary').innerHTML = '선택된 사안이 없습니다.';
      return;
    }
    $('manageEmpty').classList.add('hidden');
    $('manageHost').classList.remove('hidden');

    $('mStatus').value = c.status || '접수중';
    $('mReviewStage').value = c.reviewStage || '접수중';
    $('mInvestigatorName').value = c.investigator?.name || '';
    $('mInvestigatorOrg').value = c.investigator?.org || '';
    $('mInvestigatorDate').value = c.investigator?.date || '';
    $('mInvestigatorSummary').value = c.investigator?.summary || '';
    $('mCaseMeetingDate').value = c.committee?.caseMeetingDate || '';
    $('mCommitteeDate').value = c.committee?.committeeDate || '';
    $('mCommitteeResult').value = c.committee?.result || '';
    $('mActionCode').value = c.committee?.actionCode || '';
    $('mVictimMeasure').value = c.committee?.victimMeasure || '';
    $('mReviewMemo').value = c.committee?.memo || '';

    $('selectedSummary').innerHTML = summarizeCase(c);
  }
  function summarizeCase(c){
    return `
      <div class="alert info">
        <strong>${esc(c.caseNo)}</strong> · <span class="privacyMask">${esc(c.schoolName)}</span><br>
        접수: ${esc(formatDate(c.receivedAt))}<br>
        유형: ${esc((c.violenceTypes || []).join(', ') || '-') }<br>
        피해학생: <span class="privacyMask">${esc((c.victims || []).join(', ') || '-')}</span><br>
        피신고학생: <span class="privacyMask">${esc((c.perps || []).join(', ') || '-')}</span><br>
        상태: ${esc(c.status || '접수중')} / 단계: ${esc(c.reviewStage || '-')}
      </div>
      <div class="small" style="line-height:1.7;white-space:pre-wrap">${esc(c.summary || '')}</div>
    `;
  }
  function saveManagePanel(){
    const c = getCaseById(state.currentCaseId);
    if(!c) return;
    c.status = $('mStatus').value;
    c.reviewStage = $('mReviewStage').value;
    c.investigator = {
      ...(c.investigator || {}),
      name: $('mInvestigatorName').value.trim(),
      org: $('mInvestigatorOrg').value.trim(),
      date: $('mInvestigatorDate').value,
      summary: $('mInvestigatorSummary').value.trim()
    };
    c.committee = {
      ...(c.committee || {}),
      caseMeetingDate: $('mCaseMeetingDate').value,
      committeeDate: $('mCommitteeDate').value,
      result: $('mCommitteeResult').value,
      actionCode: $('mActionCode').value.trim(),
      victimMeasure: $('mVictimMeasure').value.trim(),
      memo: $('mReviewMemo').value.trim()
    };
    c.updatedAt = new Date().toISOString();
    saveState();
    renderAll();
    toast('관리 내용을 저장했습니다.');
  }

  function renderStatsTable(){
    $('statsTableBody').innerHTML = state.cases.length ? state.cases.map(c => `
      <tr>
        <td class="mono">${esc(c.caseNo)}</td>
        <td>${esc(formatDate(c.receivedAt))}</td>
        <td class="privacyMask">${esc(c.schoolName || '')}</td>
        <td>${esc((c.violenceTypes || []).join(', '))}</td>
        <td>${esc(c.status || '')}</td>
        <td>${esc(c.committee?.result || '')}</td>
        <td>${esc(c.committee?.actionCode || '')}</td>
      </tr>
    `).join('') : '<tr><td colspan="7" class="muted">사안이 없습니다.</td></tr>';
  }

  function editCase(id){
    const c = getCaseById(id); if(!c) return;
    state.currentCaseId = id;
    fillReceptionForm(c, true);
    showPage('page-reception');
    toast('사안 내용을 편집합니다.');
  }
  function selectCase(id){
    state.currentCaseId = id;
    renderManagePanel();
    showPage('page-manage');
  }
  function deleteCase(id){
    const c = getCaseById(id); if(!c) return;
    if(!confirm(`정말 삭제하시겠습니까?\n${c.caseNo} ${c.schoolName}`)) return;
    state.cases = state.cases.filter(x => x.id !== id);
    if(state.currentCaseId === id) state.currentCaseId = null;
    saveState();
    renderAll();
    toast('삭제했습니다.');
  }

  function buildPreview(type, c){
    if(!c) return '<div class="alert danger">선택된 사안이 없습니다.</div>';
    const s = state.settings;
    const commonMeta = `${esc(s.office || '')} ${esc(s.dept || '')} / 담당 ${esc(s.manager || '')}`;
    const checkItems = [
      '학교폭력 전담기구 심의결과 보고서 [양식3-1]',
      '학교폭력 사안조사 보고서 [양식2-4]',
      '관련 학생 및 목격학생 확인서 [양식2-1]',
      '보호자 확인서 [양식2-2]',
      '(피해·가해학생) 긴급조치 보고서 [양식2-3]',
      '피해·가해학생 보호자 개인정보 [양식2-5]'
    ];

    if(type === 'overview'){
      return `
        <div class="printable" id="previewPrintable">
          <h1>심의용 사안개요서</h1>
          <div class="printMeta">${commonMeta}</div>
          <table class="printTable">
            <tr><th>사안번호</th><td>${esc(c.caseNo)}</td><th>학교명</th><td class="privacyMask">${esc(c.schoolName)}</td></tr>
            <tr><th>접수일시</th><td>${esc(formatDate(c.receivedAt))}</td><th>발생일</th><td>${esc(c.incidentDate || '')}</td></tr>
            <tr><th>유형</th><td colspan="3">${esc((c.violenceTypes || []).join(', '))}</td></tr>
            <tr><th>피해학생</th><td colspan="3" class="privacyMask">${esc((c.victims || []).join(', ') || '-')}</td></tr>
            <tr><th>피신고학생</th><td colspan="3" class="privacyMask">${esc((c.perps || []).join(', ') || '-')}</td></tr>
            <tr><th>사안 개요</th><td colspan="3" style="white-space:pre-wrap">${esc(c.summary || '')}</td></tr>
            <tr><th>초기 조치</th><td colspan="3" style="white-space:pre-wrap">${esc(c.initialAction || '-')}</td></tr>
            <tr><th>조사결과 요약</th><td colspan="3" style="white-space:pre-wrap">${esc(c.investigator?.summary || '-')}</td></tr>
            <tr><th>심의 참고</th><td colspan="3" style="white-space:pre-wrap">${esc(c.committee?.memo || '-')}</td></tr>
          </table>
          <div class="signatureRow"><div class="signatureBox">${esc(formatDate(now()))}<br>${esc(s.office || '')}<br>담당자 ${esc(s.manager || '')} (인)</div></div>
        </div>`;
    }
    if(type === 'meeting'){
      return `
        <div class="printable" id="previewPrintable">
          <h1>사례회의 검토 자료</h1>
          <div class="printMeta">${commonMeta}</div>
          <table class="printTable">
            <tr><th>사안번호</th><td>${esc(c.caseNo)}</td><th>사례회의 일시</th><td>${esc(c.committee?.caseMeetingDate ? formatDate(c.committee.caseMeetingDate) : '-')}</td></tr>
            <tr><th>학교명</th><td class="privacyMask">${esc(c.schoolName)}</td><th>조사방식</th><td>${esc(c.investRoute || '-')}</td></tr>
            <tr><th>조사관</th><td>${esc(c.investigator?.name || '-')}</td><th>조사일</th><td>${esc(c.investigator?.date || '-')}</td></tr>
            <tr><th>사안 개요</th><td colspan="3" style="white-space:pre-wrap">${esc(c.summary || '')}</td></tr>
            <tr><th>조사결과</th><td colspan="3" style="white-space:pre-wrap">${esc(c.investigator?.summary || '-')}</td></tr>
            <tr><th>검토 메모</th><td colspan="3" style="white-space:pre-wrap">${esc(c.committee?.memo || '-')}</td></tr>
          </table>
        </div>`;
    }
    if(type === 'checklist'){
      return `
        <div class="printable" id="previewPrintable">
          <h1>심의 제출서류 점검표</h1>
          <div class="printMeta">${commonMeta}</div>
          <table class="printTable">
            <tr><th>사안번호</th><td>${esc(c.caseNo)}</td><th>학교명</th><td class="privacyMask">${esc(c.schoolName)}</td></tr>
          </table>
          <h2>필수 점검</h2>
          <table class="printTable">
            <tr><th style="width:60px">확인</th><th>서류명</th><th>비고</th></tr>
            ${checkItems.map(item => `<tr><td>□</td><td>${esc(item)}</td><td></td></tr>`).join('')}
          </table>
          <h2>검토 메모</h2>
          <p style="white-space:pre-wrap">${esc(c.committee?.memo || '')}</p>
        </div>`;
    }
    return `
      <div class="printable" id="previewPrintable">
        <h1>사안 미리보기</h1>
        <div class="printMeta">${commonMeta}</div>
        <table class="printTable">
          <tr><th>사안번호</th><td>${esc(c.caseNo)}</td><th>상태</th><td>${esc(c.status || '')}</td></tr>
          <tr><th>학교명</th><td class="privacyMask">${esc(c.schoolName)}</td><th>유형</th><td>${esc((c.violenceTypes || []).join(', '))}</td></tr>
          <tr><th>사안 개요</th><td colspan="3" style="white-space:pre-wrap">${esc(c.summary || '')}</td></tr>
        </table>
      </div>`;
  }

  function openPreview(title, html){
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modalBg').style.display = 'flex';
  }
  function closePreview(){ $('modalBg').style.display = 'none'; }
  function printPreview(){
    const body = $('modalBody').innerHTML;
    const prevPage = state.currentPage || 'page-dashboard';
    $('printHost').innerHTML = body;
    showPage('page-print');
    setTimeout(() => { window.print(); showPage(prevPage); }, 120);
  }

  function prepareCurrentPreview(){
    const c = state.currentCaseId ? getCaseById(state.currentCaseId) : collectReceptionForm(false);
    openPreview('현재 사안 요약', buildPreview('basic', c));
  }

  function exportBackup(){
    const data = { version:'1.0', exportedAt:new Date().toISOString(), ...structuredCloneState() };
    downloadBlob(`학교폭력업무_백업_${todayISO()}.json`, new Blob([JSON.stringify(data, null, 2)], {type:'application/json;charset=utf-8'}));
  }
  function structuredCloneState(){
    return {
      settings: state.settings,
      cases: state.cases,
      counter: state.counter,
      notifiedDeadlines: state.notifiedDeadlines
    };
  }
  function restoreBackupFromObject(data){
    if(!data || !Array.isArray(data.cases)) throw new Error('형식 오류');
    state.settings = {...defaultSettings(), ...(data.settings || {})};
    state.cases = data.cases;
    state.counter = Number(data.counter || data.cases.length + 1);
    state.notifiedDeadlines = data.notifiedDeadlines || {};
    saveState();
    renderAll();
  }

  function sampleCaseJson(){
    return {
      caseNo:'2026-0001',
      receivedAt:nowInput(),
      incidentDate:todayISO(),
      schoolName:'샘플초등학교',
      schoolLevel:'초등학교',
      reportSource:'학교 직접 보고',
      incidentPlace:'교실',
      urgency:'일반',
      investRoute:'조사관 배정 요청',
      violenceTypes:['언어폭력','따돌림'],
      victims:['김OO(5-2)'],
      perps:['이OO(5-2)'],
      schoolContact:'생활교육부장 홍길동',
      schoolSubmission:'자료 제출 완료',
      deadlineAt:defaultDeadlineFrom(nowInput()),
      summary:'피해학생이 쉬는 시간 중 반복적인 언어폭력과 따돌림을 당했다는 내용으로 학교가 보고한 사안입니다.',
      initialAction:'피해학생 보호자 통보, 학생 분리 지도',
      memo:'내부 검토용 샘플'
    };
  }
  function sampleInvestJson(){
    return {
      targetCaseNo:'2026-0001',
      investigator:{
        name:'조사관 홍길동',
        org:'학교폭력제로센터',
        date:todayISO(),
        summary:'관련 학생 면담 및 자료 확인 결과, 반복적 언어폭력 정황이 확인되어 심의 요청 검토가 필요합니다.'
      },
      committee:{
        result:'심의위원회 요청',
        memo:'목격학생 진술 추가 확보 후 사례회의 상정',
        committeeDate:todayISO(),
        actionCode:''
      },
      status:'조사중',
      reviewStage:'사례회의 예정'
    };
  }

  function exportCurrentCaseJson(){
    const data = collectReceptionForm(false);
    if(!data) return;
    downloadBlob(`${data.caseNo || 'current_case'}.json`, new Blob([JSON.stringify(data, null, 2)], {type:'application/json;charset=utf-8'}));
  }
  function exportSelectedCaseJson(){
    const c = state.currentCaseId ? getCaseById(state.currentCaseId) : null;
    if(!c){ toast('선택된 사안이 없습니다.'); return; }
    downloadBlob(`${c.caseNo}.json`, new Blob([JSON.stringify(c, null, 2)], {type:'application/json;charset=utf-8'}));
  }
  function importCaseJsonObject(obj){
    if(!obj || typeof obj !== 'object') throw new Error('JSON 형식 오류');
    if(obj.targetCaseNo && obj.investigator){
      const target = state.cases.find(c => c.caseNo === obj.targetCaseNo || c.id === obj.targetCaseNo);
      if(!target) throw new Error('대상 사안을 찾을 수 없습니다.');
      Object.assign(target, mergeCase(target, obj));
      state.currentCaseId = target.id;
      saveState();
      renderAll();
      toast('조사결과 JSON을 반영했습니다.');
      return;
    }
    if(obj.schemaVersion === '2026-cb-school-violence-report-v1' && obj.exportType === 'school_case_report'){
      const incoming = mapSchoolReportV1(obj);
      state.currentCaseId = incoming.id || null;
      fillReceptionForm(incoming, true);
      showPage('page-reception');
      toast('학교 보고서 JSON(v1)을 불러왔습니다.');
      return;
    }
    const incoming = collectReceptionCompatible(obj);
    state.currentCaseId = incoming.id || null;
    fillReceptionForm(incoming, true);
    showPage('page-reception');
    toast('학교 접수 JSON을 불러왔습니다.');
  }
  function collectReceptionCompatible(obj){
    return {
      id: obj.id || null,
      caseNo: obj.caseNo || newCaseNo(),
      receivedAt: obj.receivedAt || nowInput(),
      incidentDate: obj.incidentDate || todayISO(),
      schoolName: obj.schoolName || '',
      schoolLevel: obj.schoolLevel || '',
      reportSource: obj.reportSource || '',
      incidentPlace: obj.incidentPlace || '',
      urgency: obj.urgency || '일반',
      investRoute: obj.investRoute || '',
      violenceTypes: Array.isArray(obj.violenceTypes) ? obj.violenceTypes : normalizeNames(obj.violenceTypes || ''),
      victims: Array.isArray(obj.victims) ? obj.victims : normalizeNames(obj.victims || ''),
      perps: Array.isArray(obj.perps) ? obj.perps : normalizeNames(obj.perps || ''),
      schoolContact: obj.schoolContact || '',
      schoolSubmission: obj.schoolSubmission || '자료 대기',
      deadlineAt: obj.deadlineAt || defaultDeadlineFrom(obj.receivedAt || nowInput()),
      summary: obj.summary || '',
      initialAction: obj.initialAction || '',
      memo: obj.memo || '',
      investigator: obj.investigator || null,
      committee: obj.committee || null,
      status: obj.status || '접수중',
      reviewStage: obj.reviewStage || '접수중'
    };
  }

  function mapSchoolReportV1(report){
    const meta = report.reportMeta || {};
    const sum = report.caseSummary || {};
    const init = report.initialResponse || {};
    const rel = report.relatedStudents || {};
    const victims = Array.isArray(rel.victimRelatedStudents) ? rel.victimRelatedStudents : (rel.victimRelatedStudents || []);
    const offenders = Array.isArray(rel.offenderRelatedStudents) ? rel.offenderRelatedStudents : (rel.offenderRelatedStudents || []);

    const recvAt = (meta.recvAt || report.exportedAt || '').toString();
    const receivedAt = recvAt ? recvAt.replace(' ','T').slice(0,16) : nowInput();

    const deadlineRaw = (meta.reportDeadline || '').toString();
    let deadlineAt = '';
    const m = deadlineRaw.match(/^(\d{4}-\d{2}-\d{2})\s*(\d{2}:\d{2})/);
    if(m) deadlineAt = `${m[1]}T${m[2]}`;
    if(!deadlineAt) deadlineAt = defaultDeadlineFrom(receivedAt);

    const school = report.school || {};
    const schoolName = (school.school || '').trim();
    const schoolContact = [school.teacher, school.teacherPosition].filter(Boolean).join(' ');

    const vTypes = normalizeNames((sum.violenceType || '').toString().replace(/\//g, ','));

    const vList = victims.map(s => {
      const nm = (s.name || '').trim();
      const gr = (s.grade || '').toString().trim();
      return nm ? (gr ? `${nm}(${gr})` : nm) : '';
    }).filter(Boolean);
    const pList = offenders.map(s => {
      const nm = (s.name || '').trim();
      const gr = (s.grade || '').toString().trim();
      return nm ? (gr ? `${nm}(${gr})` : nm) : '';
    }).filter(Boolean);

    const athleteVictimCount = victims.filter(s => !!(s.athlete)).length;
    const athleteOffenderCount = offenders.filter(s => !!(s.athlete)).length;

    const initialAction = [
      init.separation ? `즉시분리: ${init.separation}` : '',
      init.separationPeriod ? `분리기간: ${init.separationPeriod}` : '',
      init.police ? `경찰: ${init.police}` : '',
      init.initialActions || ''
    ].filter(Boolean).join(' / ');

    return {
      id: null,
      caseNo: meta.caseNo || newCaseNo(),
      receivedAt,
      incidentDate: sum.incidentDate || todayISO(),
      schoolName: schoolName || '',
      schoolLevel: '',
      reportSource: sum.reportType || '',
      incidentPlace: sum.incidentPlace || '',
      urgency: sum.urgency || '일반',
      investRoute: report.investigation?.useInvestigator ? '조사관 배정 요청' : '',
      violenceTypes: vTypes,
      victims: vList,
      perps: pList,
      schoolContact,
      schoolSubmission: '자료 제출(학교 JSON)',
      deadlineAt,
      summary: sum.summary || '',
      initialAction,
      memo: '',
      status: sum.status || '접수중',
      reviewStage: sum.status || '접수중',

      // 엑셀 템플릿 매핑용 확장 필드
      officeDocDate: init.officeDate ? `${init.officeDate}T09:00` : '',
      separation: init.separation || '',
      separationDays: (init.separationPeriod||'').toString().match(/(\d+)/)?.[1] ? Number((init.separationPeriod||'').toString().match(/(\d+)/)[1]) : '',
      relationRecoveryUsed: init.relationRecoveryUsed ?? '',
      policeReport: init.police || '',
      athleteVictimCount,
      athleteOffenderCount,
    };
  }

  function exportExcelXml(){
    const sheets = [
      {
        name:'사안목록',
        rows:[
          ['사안번호','접수일시','학교명','학교급','폭력유형','피해학생','피신고학생','상태','단계','심의결과','가해조치','기한'],
          ...state.cases.map(c => [
            c.caseNo, formatDate(c.receivedAt), c.schoolName, c.schoolLevel,
            (c.violenceTypes || []).join(', '), (c.victims || []).join(', '), (c.perps || []).join(', '),
            c.status || '', c.reviewStage || '', c.committee?.result || '', c.committee?.actionCode || '', formatDate(c.deadlineAt)
          ])
        ]
      },
      {
        name:'월별현황',
        rows:[['월','건수'], ...Object.entries(monthCountMap()).map(([k,v]) => [`${k}월`, v])]
      },
      {
        name:'유형별현황',
        rows:[['유형','건수'], ...Object.entries(typeCountMap()).map(([k,v]) => [k,v])]
      },
      {
        name:'학교별현황',
        rows:[['학교명','건수'], ...Object.entries(schoolCountMap(999)).map(([k,v]) => [k,v])]
      },
      {
        name:'심의현황',
        rows:[['사안번호','학교명','사례회의','심의일','심의결과','피해보호조치','가해학생조치','메모'],
          ...state.cases.map(c => [c.caseNo, c.schoolName, formatDate(c.committee?.caseMeetingDate), c.committee?.committeeDate || '', c.committee?.result || '', c.committee?.victimMeasure || '', c.committee?.actionCode || '', c.committee?.memo || ''])]
      }
    ];
    const xml = workbookXml(sheets);
    downloadBlob(`학교폭력_통계관리_${todayISO()}.xls`, new Blob([xml], {type:'application/vnd.ms-excel;charset=utf-8'}));
    toast('엑셀(.xls) 파일을 저장했습니다.');
  }

  function workbookXml(sheets){
    const xmlRows = (rows) => rows.map(row => `<Row>${row.map(cell => `<Cell><Data ss:Type="${cellType(cell)}">${xmlText(cell)}</Data></Cell>`).join('')}</Row>`).join('');
    return `<?xml version="1.0"?>
      <?mso-application progid="Excel.Sheet"?>
      <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
        xmlns:o="urn:schemas-microsoft-com:office:office"
        xmlns:x="urn:schemas-microsoft-com:office:excel"
        xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
        xmlns:html="http://www.w3.org/TR/REC-html40">
        <Styles>
          <Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center"/><Font ss:FontName="Malgun Gothic" ss:Size="10"/></Style>
          <Style ss:ID="Header"><Font ss:Bold="1"/><Interior ss:Color="#EAF1F8" ss:Pattern="Solid"/></Style>
        </Styles>
        ${sheets.map(sheet => `<Worksheet ss:Name="${xmlAttr(sheet.name)}"><Table>${sheet.rows.map((row, idx) => `<Row>${row.map(cell => `<Cell ss:StyleID="${idx===0?'Header':'Default'}"><Data ss:Type="${cellType(cell)}">${xmlText(cell)}</Data></Cell>`).join('')}</Row>`).join('')}</Table></Worksheet>`).join('')}
      </Workbook>`;
  }
  function xmlText(v){ return esc(String(v ?? '')).replace(/\n/g, '&#10;'); }
  function xmlAttr(v){ return String(v).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function cellType(v){ return typeof v === 'number' ? 'Number' : 'String'; }

  function importStatsXml(text){
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    if(doc.querySelector('parsererror')) throw new Error('XML 읽기 실패');
    const worksheets = [...doc.getElementsByTagName('Worksheet')];
    if(!worksheets.length) throw new Error('워크시트를 찾을 수 없습니다.');
    const rows = worksheetRows(worksheets[0]);
    if(rows.length < 2) throw new Error('데이터 행이 부족합니다.');
    const header = rows[0].map(v => String(v || '').trim());
    const mapped = rows.slice(1).map(r => mapRowByHeader(header, r)).filter(v => v.caseNo || v.schoolName);
    if(!mapped.length) throw new Error('인식 가능한 행이 없습니다.');
    mapped.forEach(item => {
      const incoming = collectReceptionCompatible(item);
      const existingIndex = state.cases.findIndex(c => c.caseNo === incoming.caseNo);
      if(existingIndex >= 0) state.cases[existingIndex] = mergeCase(state.cases[existingIndex], incoming);
      else { state.cases.push(mergeCase(null, incoming)); }
    });
    saveState();
    renderAll();
    toast('통계 파일을 반영했습니다.');
  }
  function worksheetRows(ws){
    const rows = [...ws.getElementsByTagName('Row')];
    return rows.map(row => [...row.getElementsByTagName('Cell')].map(cell => cell.textContent || ''));
  }
  function mapRowByHeader(header, row){
    const obj = {};
    header.forEach((h, i) => {
      const val = row[i] ?? '';
      for(const [key, aliases] of Object.entries(HEADER_ALIASES)){
        if(aliases.includes(h)){ obj[key] = val; }
      }
    });
    if(obj.violenceTypes) obj.violenceTypes = normalizeNames(String(obj.violenceTypes).replace(/\//g, ','));
    if(obj.receivedAt && /^\d{4}-\d{2}-\d{2}$/.test(obj.receivedAt)) obj.receivedAt += ' 09:00';
    if(obj.committeeResult || obj.actionCode){ obj.committee = { result: obj.committeeResult || '', actionCode: obj.actionCode || '' }; }
    return obj;
  }

  function importStatsHtmlTable(text){
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const table = doc.querySelector('table');
    if(!table) throw new Error('읽을 수 있는 표가 없습니다.');
    const rows = [...table.querySelectorAll('tr')].map(tr => [...tr.children].map(td => td.textContent?.trim() || ''));
    if(rows.length < 2) throw new Error('표 형식 데이터가 부족합니다.');
    const header = rows[0];
    const mapped = rows.slice(1).map(r => mapRowByHeader(header, r)).filter(v => v.caseNo || v.schoolName);
    if(!mapped.length) throw new Error('인식 가능한 행이 없습니다.');
    mapped.forEach(item => {
      const incoming = collectReceptionCompatible(item);
      const existingIndex = state.cases.findIndex(c => c.caseNo === incoming.caseNo);
      if(existingIndex >= 0) state.cases[existingIndex] = mergeCase(state.cases[existingIndex], incoming);
      else state.cases.push(mergeCase(null, incoming));
    });
    saveState();
    renderAll();
    toast('표 형식 엑셀 파일을 반영했습니다.');
  }

  async function readFileAsText(file){
    return await file.text();
  }
  async function readFileAsJson(file){
    return JSON.parse(await file.text());
  }

  async function handleCaseJsonFile(file){
    const obj = await readFileAsJson(file);
    importCaseJsonObject(obj);
  }
  async function handleStatsFile(file){
    const name = file.name.toLowerCase();
    if(name.endsWith('.json')){
      restoreBackupFromObject(await readFileAsJson(file));
      toast('JSON 백업을 복원했습니다.');
      return;
    }
    const text = await readFileAsText(file);
    try{
      importStatsXml(text);
    }catch(err){
      importStatsHtmlTable(text);
    }
  }

  async function handleXlsxTemplateFile(file){
    if(!file.name.toLowerCase().endsWith('.xlsx')) throw new Error('엑셀(.xlsx) 파일만 가능합니다.');
    if(!('DecompressionStream' in window)) throw new Error('이 기능은 최신 Edge/Chrome(DecompressionStream 지원)이 필요합니다.');
    const buf = await file.arrayBuffer();
    state.xlsxTemplate = { name: file.name, buf };
    toast('월별 통계 템플릿을 불러왔습니다. "템플릿 채워서 다운로드"를 눌러주세요.', 2600);
  }

  async function fillAndDownloadXlsxTemplate(){
    if(!state.xlsxTemplate?.buf) return toast('먼저 월별 통계 템플릿(.xlsx)을 업로드하세요.');
    const outU8 = await buildFilledTemplateXlsx(new Uint8Array(state.xlsxTemplate.buf));
    const outName = state.xlsxTemplate.name.replace(/\.xlsx$/i,'') + '_자동채움.xlsx';
    downloadBlob(outName, new Blob([outU8], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    toast('템플릿을 채워 내려받았습니다.');
  }

  // --- XLSX(=ZIP) 패치: 외부 라이브러리 없이(브라우저 DecompressionStream 사용) ---
  const _td = new TextDecoder('utf-8');
  const _te = new TextEncoder();
  function u8ToStr(u8){ return _td.decode(u8); }
  function strToU8(str){ return _te.encode(str); }
  function u16(dv, o){ return dv.getUint16(o, true); }
  function u32(dv, o){ return dv.getUint32(o, true); }

  function findEOCD(u8){
    const min = Math.max(0, u8.length - 65557);
    for(let i=u8.length-22; i>=min; i--){
      if(u8[i]===0x50 && u8[i+1]===0x4b && u8[i+2]===0x05 && u8[i+3]===0x06) return i;
    }
    throw new Error('XLSX ZIP 구조(EOCD)를 찾지 못했습니다.');
  }

  async function inflateRaw(u8){
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  const CRC_TABLE = (()=>{
    const tbl = new Uint32Array(256);
    for(let i=0;i<256;i++){
      let c=i;
      for(let k=0;k<8;k++) c = (c & 1) ? (0xEDB88320 ^ (c>>>1)) : (c>>>1);
      tbl[i]=c>>>0;
    }
    return tbl;
  })();
  function crc32(u8){
    let c = 0xFFFFFFFF;
    for(let i=0;i<u8.length;i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c>>>8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  async function unzipXlsx(u8){
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const eocd = findEOCD(u8);
    const cdCount = u16(dv, eocd+10);
    const cdOff = u32(dv, eocd+16);
    let ptr = cdOff;
    const files = {};
    for(let i=0;i<cdCount;i++){
      if(u32(dv, ptr)!==0x02014b50) throw new Error('중앙 디렉터리 헤더를 찾지 못했습니다.');
      const method = u16(dv, ptr+10);
      const modTime = u16(dv, ptr+12);
      const modDate = u16(dv, ptr+14);
      const ccrc = u32(dv, ptr+16);
      const csize = u32(dv, ptr+20);
      const usize = u32(dv, ptr+24);
      const nlen = u16(dv, ptr+28);
      const xlen = u16(dv, ptr+30);
      const clen = u16(dv, ptr+32);
      const extAttr = u32(dv, ptr+38);
      const lhoff = u32(dv, ptr+42);
      const name = u8ToStr(u8.slice(ptr+46, ptr+46+nlen));
      ptr = ptr + 46 + nlen + xlen + clen;

      const lp = lhoff;
      if(u32(dv, lp)!==0x04034b50) throw new Error('로컬 헤더를 찾지 못했습니다.');
      const lnlen = u16(dv, lp+26);
      const lxlen = u16(dv, lp+28);
      const dataStart = lp + 30 + lnlen + lxlen;
      const comp = u8.slice(dataStart, dataStart + csize);

      let data;
      if(method===0) data = comp;
      else if(method===8) data = await inflateRaw(comp);
      else throw new Error('지원하지 않는 압축 방식: '+method);

      files[name] = { data, meta:{ method, modTime, modDate, extAttr, ccrc, csize, usize } };
    }
    return files;
  }

  function concatU8(parts){
    const total = parts.reduce((s,p)=>s+p.length,0);
    const out = new Uint8Array(total);
    let off=0;
    for(const p of parts){ out.set(p, off); off += p.length; }
    return out;
  }

  // 저장은 'STORE(압축 없음)'로 만들어 템플릿의 수식/서식 손상을 최소화합니다.
  function zipXlsx(files){
    const enc = _te;
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    const names = Object.keys(files);
    for(const name of names){
      const entry = files[name];
      const meta = entry.meta || {modTime:0, modDate:0, extAttr:0};
      const nameBytes = enc.encode(name);
      const data = entry.data;
      const ccrc = crc32(data);

      // local header
      const local = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(local.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0, true); // flag
      ldv.setUint16(8, 0, true); // method STORE
      ldv.setUint16(10, meta.modTime || 0, true);
      ldv.setUint16(12, meta.modDate || 0, true);
      ldv.setUint32(14, ccrc, true);
      ldv.setUint32(18, data.length, true);
      ldv.setUint32(22, data.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true); // extra len
      local.set(nameBytes, 30);

      localParts.push(local, data);

      // central header
      const central = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(central.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true); // version made
      cdv.setUint16(6, 20, true); // version needed
      cdv.setUint16(8, 0, true);  // flag
      cdv.setUint16(10, 0, true); // method STORE
      cdv.setUint16(12, meta.modTime || 0, true);
      cdv.setUint16(14, meta.modDate || 0, true);
      cdv.setUint32(16, ccrc, true);
      cdv.setUint32(20, data.length, true);
      cdv.setUint32(24, data.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true); // extra len
      cdv.setUint16(32, 0, true); // comment len
      cdv.setUint16(34, 0, true); // disk
      cdv.setUint16(36, 0, true); // int attr
      cdv.setUint32(38, meta.extAttr || 0, true);
      cdv.setUint32(42, offset, true);
      central.set(nameBytes, 46);
      centralParts.push(central);

      offset += local.length + data.length;
    }

    const centralOffset = offset;
    const centralDir = concatU8(centralParts);
    offset += centralDir.length;

    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, names.length, true);
    edv.setUint16(10, names.length, true);
    edv.setUint32(12, centralDir.length, true);
    edv.setUint32(16, centralOffset, true);
    edv.setUint16(20, 0, true); // comment len

    return concatU8([...localParts, centralDir, eocd]);
  }

  function colToNum(col){
    let n=0; for(const ch of col){ n = n*26 + (ch.charCodeAt(0)-64); } return n;
  }
  function numToCol(n){
    let s=''; while(n>0){ const r=(n-1)%26; s=String.fromCharCode(65+r)+s; n=Math.floor((n-1)/26); } return s;
  }
  function excelSerialFromDate(dateStr){
    if(!dateStr) return '';
    // accept YYYY-MM-DD or YYYY-MM-DDTHH:MM or YYYY-MM-DD HH:MM
    let d;
    if(typeof dateStr==='string'){
      const s = dateStr.trim().replace(' ', 'T');
      d = new Date(s);
      if(isNaN(d.getTime()) && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) d = new Date(dateStr.trim() + 'T00:00');
    } else d = new Date(dateStr);
    if(!d || isNaN(d.getTime())) return '';
    return (d.getTime()/86400000) + 25569;
  }

  function getOrCreateRow(doc, r){
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    let row = [...sheetData.getElementsByTagName('row')].find(x => x.getAttribute('r') === String(r));
    if(row) return row;
    row = doc.createElement('row');
    row.setAttribute('r', String(r));
    // insert sorted
    const rows = [...sheetData.getElementsByTagName('row')];
    const next = rows.find(x => Number(x.getAttribute('r')) > r);
    if(next) sheetData.insertBefore(row, next);
    else sheetData.appendChild(row);
    return row;
  }

  function getCell(row, addr){
    return [...row.getElementsByTagName('c')].find(c => c.getAttribute('r') === addr) || null;
  }

  function setCellValue(doc, row, addr, value, type, style){
    let cell = getCell(row, addr);
    if(!cell){
      cell = doc.createElement('c');
      cell.setAttribute('r', addr);
      // insert sorted by column
      const cells = [...row.getElementsByTagName('c')];
      const colN = colToNum(addr.replace(/\d+/g,''));
      const next = cells.find(c => colToNum(c.getAttribute('r').replace(/\d+/g,'')) > colN);
      if(next) row.insertBefore(cell, next);
      else row.appendChild(cell);
    }
    if(style != null && style !== '') cell.setAttribute('s', style);

    // clear children
    [...cell.childNodes].forEach(n => cell.removeChild(n));
    cell.removeAttribute('t');

    if(value == null || value === ''){
      // 빈 값이면 셀만 두고 비움
      return;
    }
    if(type === 'n'){
      const v = doc.createElement('v');
      v.textContent = String(value);
      cell.appendChild(v);
    } else {
      cell.setAttribute('t', 'inlineStr');
      const is = doc.createElement('is');
      const t = doc.createElement('t');
      if(String(value).startsWith(' ') || String(value).endsWith(' ')) t.setAttribute('xml:space','preserve');
      t.textContent = String(value);
      is.appendChild(t);
      cell.appendChild(is);
    }
  }

  function getStyleMap(doc, cols){
    const map = {};
    const tryRows = [4,5,6];
    for(const col of cols){
      for(const r of tryRows){
        const addr = col + r;
        const row = [...doc.getElementsByTagName('row')].find(x => x.getAttribute('r') === String(r));
        if(!row) continue;
        const c = getCell(row, addr);
        if(c && c.hasAttribute('s')){ map[col] = c.getAttribute('s'); break; }
      }
    }
    return map;
  }

  function parseNameGrade(text){
    if(!text) return {name:'', grade:''};
    const m = String(text).match(/^(.*?)\((\d+)[^\)]*\)/);
    if(m) return {name:m[1].trim(), grade:m[2]};
    const m2 = String(text).match(/^(.*?)[\s]+(\d)학년/);
    if(m2) return {name:m2[1].trim(), grade:m2[2]};
    return {name:String(text).trim(), grade:''};
  }

  function computeExcelRowForCase(c, idx){
    const office = (state.settings.office || '').trim();
    const officeName = office ? (office.replace(/교육지원청/g,'').replace(/교육청/g,'').trim() || office) : '';

    const vList = (c.victims || []).filter(Boolean);
    const pList = (c.perps || []).filter(Boolean);
    const v = parseNameGrade(vList[0] || '');
    const p = parseNameGrade(pList[0] || '');

    const types = Array.isArray(c.violenceTypes) ? c.violenceTypes : normalizeNames(c.violenceTypes || '');
    const type1 = types[0] || '';
    const type2 = types[1] || '';
    const type3 = types[2] || '';

    const received = excelSerialFromDate(c.receivedAt);
    const officeDoc = excelSerialFromDate(c.officeDocDate || c.receivedAt);

    const sep = (c.separation || c.extraSeparation || '').toString();
    const sepFlag = sep ? (sep.includes('시행') ? 'O' : (sep.includes('미') ? 'X' : sep)) : (String(c.initialAction||'').includes('분리') ? 'O' : '');
    const sepDays = (c.separationDays != null && c.separationDays !== '') ? c.separationDays : (()=>{
      const m = String(c.separationPeriod||'').match(/(\d+)/);
      return m ? Number(m[1]) : '';
    })();

    const rrUsed = (c.relationRecoveryUsed === true || String(c.relationRecoveryUsed||'')==='true') ? '교육청프로그램' : (c.relationRecoveryUsed === false ? '미신청' : '');
    const police = (c.policeReport || '').toString();
    const policeFlag = police ? (police.includes('신고') && !police.includes('미') ? 'O' : 'X') : '';

    const athleteV = Number(c.athleteVictimCount || 0) || '';
    const athleteP = Number(c.athleteOffenderCount || 0) || '';

    const investigator = (c.investigatorName || '').trim();
    const 조사담당 = investigator ? investigator : ((c.investRoute||'').includes('조사') ? '조사관' : '학교');

    return {
      B: {t:'s', v: officeName},
      C: {t:'s', v: c.schoolName || ''},
      D: {t:'n', v: idx},
      G: {t:'n', v: received},
      H: {t:'n', v: officeDoc},
      I: {t:'s', v: sepFlag},
      J: {t:'n', v: sepDays},
      K: {t:'s', v: type1},
      L: {t:'s', v: type2},
      M: {t:'s', v: type3},
      N: {t:'s', v: c.offenderType || '학생'},
      O: {t:'s', v: v.name},
      P: {t:'s', v: v.grade},
      Q: {t:'s', v: p.name},
      R: {t:'s', v: p.grade},
      S: {t:'s', v: c.summary || ''},
      T: {t:'n', v: excelSerialFromDate(c.selfResolveReportDate || '')},
      V: {t:'s', v: rrUsed},
      W: {t:'s', v: 조사담당},
      X: {t:'s', v: ''},
      AC:{t:'n', v: athleteP},
      AD:{t:'n', v: athleteV},
      AH:{t:'s', v: policeFlag},
      AI:{t:'s', v: ''},
    };
  }

  async function buildFilledTemplateXlsx(xlsxU8){
    const files = await unzipXlsx(xlsxU8);
    const workbookPath = 'xl/workbook.xml';
    const relsPath = 'xl/_rels/workbook.xml.rels';
    if(!files[workbookPath] || !files[relsPath]) throw new Error('템플릿 구조가 예상과 다릅니다.(workbook.xml)');

    const wbDoc = new DOMParser().parseFromString(u8ToStr(files[workbookPath].data), 'application/xml');
    const sheets = [...wbDoc.getElementsByTagName('sheet')];
    const targetSheet = sheets.find(s => s.getAttribute('name') === '사안접수');
    if(!targetSheet) throw new Error('템플릿에서 "사안접수" 시트를 찾지 못했습니다.');
    const rId = targetSheet.getAttribute('r:id') || targetSheet.getAttribute('id');

    const relDoc = new DOMParser().parseFromString(u8ToStr(files[relsPath].data), 'application/xml');
    const rels = [...relDoc.getElementsByTagName('Relationship')];
    const rel = rels.find(r => r.getAttribute('Id') === rId);
    if(!rel) throw new Error('템플릿의 workbook 관계(rId)를 찾지 못했습니다.');
    const target = (rel.getAttribute('Target') || '').replace(/^\//,'');
    const sheetPath = 'xl/' + target;
    if(!files[sheetPath]) throw new Error('사안접수 시트 XML을 찾지 못했습니다: '+sheetPath);

    const sheetDoc = new DOMParser().parseFromString(u8ToStr(files[sheetPath].data), 'application/xml');

    // 채울 열(B~AI 중 수식 열 E,F,U는 건드리지 않음)
    const cols = ['B','C','D','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','V','W','X','Y','Z','AA','AB','AC','AD','AE','AF','AG','AH','AI'];
    const styleMap = getStyleMap(sheetDoc, cols);

    // 기존 입력 영역(7행부터)을 정리: B,C,D,G,H,I,J,K,L,M,N,O,P,Q,R,S,T,V,W,X,Y..AI를 비움 (수식 열 제외)
    const clearFrom = 7;
    const clearTo = Math.max(7, clearFrom + state.cases.length + 30); // 여유
    for(let r=clearFrom; r<=clearTo; r++){
      const row = getOrCreateRow(sheetDoc, r);
      for(const col of cols){
        const addr = col + r;
        setCellValue(sheetDoc, row, addr, '', 's', styleMap[col]);
      }
    }

    // 사안 목록을 시간순으로 정렬 후 입력
    const list = [...state.cases].sort((a,b)=> new Date(a.receivedAt||0) - new Date(b.receivedAt||0));
    list.forEach((c, i)=>{
      const r = 7 + i;
      const row = getOrCreateRow(sheetDoc, r);
      const rec = computeExcelRowForCase(c, i+1);
      for(const [col, payload] of Object.entries(rec)){
        const addr = col + r;
        setCellValue(sheetDoc, row, addr, payload.v, payload.t, styleMap[col]);
      }
    });

    // serialize
    const xml = new XMLSerializer().serializeToString(sheetDoc);
    files[sheetPath].data = strToU8(xml);

    return zipXlsx(files);
  }

  function checkDeadlineNotifications(){
    if(!state.settings.notifications || !('Notification' in window) || Notification.permission !== 'granted') return;
    const items = dueCases();
    items.forEach(c => {
      const key = c.id + '|' + c.deadlineAt;
      if(state.notifiedDeadlines[key]) return;
      state.notifiedDeadlines[key] = true;
      new Notification('학교폭력 사안 기한 알림', {
        body: `${c.caseNo} · ${c.schoolName} · ${diffText(c.deadlineAt)}`
      });
    });
    saveState();
  }

  function showPage(id){
    state.currentPage = id;
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    $(id).classList.add('active');
    document.querySelectorAll('.navItem').forEach(n => n.classList.toggle('active', n.dataset.page === id));
    if(id !== 'page-print') window.scrollTo({top:0, behavior:'smooth'});
  }

  function bindDropArea(areaId, inputId, handler){
    const area = $(areaId);
    const input = $(inputId);
    const prevent = e => { e.preventDefault(); e.stopPropagation(); };
    ['dragenter','dragover'].forEach(evt => area.addEventListener(evt, e => { prevent(e); area.classList.add('drag'); }));
    ['dragleave','dragend','drop'].forEach(evt => area.addEventListener(evt, e => { prevent(e); area.classList.remove('drag'); }));
    area.addEventListener('drop', e => {
      const file = e.dataTransfer?.files?.[0];
      if(file) handler(file).catch(err => toast(err.message || '파일 처리 실패', 2400));
    });
    area.addEventListener('click', () => input.click());
    input.addEventListener('change', e => {
      const file = e.target.files?.[0];
      if(file) handler(file).catch(err => toast(err.message || '파일 처리 실패', 2400));
      input.value = '';
    });
  }

  function bindEvents(){
    $('btnLogin').addEventListener('click', login);
    $('btnLoginHint').addEventListener('click', () => toast('초기 비밀번호는 1234 입니다.', 2400));
    $('loginPw').addEventListener('keydown', e => { if(e.key === 'Enter') login(); });

    document.querySelectorAll('.navItem').forEach(item => item.addEventListener('click', () => showPage(item.dataset.page)));
    ['click','keydown','mousemove','touchstart'].forEach(evt => window.addEventListener(evt, markActivity, {passive:true}));

    $('btnTogglePrivacy').addEventListener('click', () => { state.privacy = !state.privacy; syncTopbar(); });
    $('btnLock').addEventListener('click', lockApp);
    $('btnPreviewSummary').addEventListener('click', prepareCurrentPreview);

    $('btnSaveSettings').addEventListener('click', () => {
      if(!$('setOffice').value.trim()) return toast('지원청명을 입력하세요.');
      if(!$('setManager').value.trim()) return toast('담당자 성명을 입력하세요.');
      state.settings = {
        ...state.settings,
        office:$('setOffice').value.trim(), dept:$('setDept').value.trim(), manager:$('setManager').value.trim(), position:$('setPosition').value.trim(),
        phone:$('setPhone').value.trim(), email:$('setEmail').value.trim(), memo:$('setMemo').value.trim(),
        autoLockMinutes:Number($('setAutoLockMinutes').value), alertHours:Number($('setAlertHours').value), notifications:$('setNotifications').value === 'true'
      };
      saveState(); syncTopbar(); activateAutoLock(); toast('기본설정을 저장했습니다.');
    });
    $('btnChangePassword').addEventListener('click', async () => {
      if(await sha256($('pwOld').value) !== state.settings.pinHash) return toast('현재 비밀번호가 올바르지 않습니다.');
      if($('pwNew').value.length < 4) return toast('새 비밀번호는 4자 이상이어야 합니다.');
      if($('pwNew').value !== $('pwNew2').value) return toast('새 비밀번호 확인이 일치하지 않습니다.');
      state.settings.pinHash = await sha256($('pwNew').value);
      saveState();
      $('pwOld').value = $('pwNew').value = $('pwNew2').value = '';
      toast('비밀번호를 변경했습니다.');
    });
    $('btnRequestNotification').addEventListener('click', async () => {
      if(!('Notification' in window)) return toast('이 브라우저는 알림을 지원하지 않습니다.');
      const perm = await Notification.requestPermission();
      toast(perm === 'granted' ? '알림 권한이 허용되었습니다.' : '알림 권한이 허용되지 않았습니다.', 2200);
    });

    $('btnSaveCase').addEventListener('click', saveCurrentCase);
    $('btnResetForm').addEventListener('click', resetReceptionForm);
    $('btnPreviewCase').addEventListener('click', () => openPreview('사안 미리보기', buildPreview('basic', collectReceptionForm(false))));
    $('btnExportCurrentJson').addEventListener('click', exportCurrentCaseJson);

    $('searchCase').addEventListener('input', renderCaseTable);
    $('filterStatus').addEventListener('change', renderCaseTable);
    $('filterMonth').addEventListener('change', renderCaseTable);
    $('caseTableBody').addEventListener('click', e => {
      const btn = e.target.closest('button[data-act]'); if(!btn) return;
      const {act, id} = btn.dataset;
      if(act === 'edit') editCase(id);
      else if(act === 'select') selectCase(id);
      else if(act === 'preview') openPreview('사안 미리보기', buildPreview('basic', getCaseById(id)));
      else if(act === 'delete') deleteCase(id);
    });

    $('btnSaveManage').addEventListener('click', saveManagePanel);
    $('btnPrintCaseOverview').addEventListener('click', () => { const c = getCaseById(state.currentCaseId); openPreview('심의용 사안개요서', buildPreview('overview', c)); });
    $('btnPrintMeetingSheet').addEventListener('click', () => { const c = getCaseById(state.currentCaseId); openPreview('사례회의 검토 자료', buildPreview('meeting', c)); });
    $('btnPrintChecklist').addEventListener('click', () => { const c = getCaseById(state.currentCaseId); openPreview('제출서류 점검표', buildPreview('checklist', c)); });
    $('btnExportCaseJson').addEventListener('click', exportSelectedCaseJson);

    $('btnExportExcel').addEventListener('click', exportExcelXml);
    $('btnExportJsonAll').addEventListener('click', exportBackup);

    $('btnBackup').addEventListener('click', exportBackup);
    $('btnRestorePick').addEventListener('click', () => $('fileRestore').click());
    $('fileRestore').addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if(!file) return;
      try{ restoreBackupFromObject(await readFileAsJson(file)); toast('백업을 복원했습니다.'); } catch(err){ toast(err.message || '복원 실패', 2200); }
      e.target.value = '';
    });
    $('btnSampleCase').addEventListener('click', () => downloadBlob('sample_school_case.json', new Blob([JSON.stringify(sampleCaseJson(), null, 2)], {type:'application/json;charset=utf-8'})));
    $('btnSampleInvest').addEventListener('click', () => downloadBlob('sample_investigation_report.json', new Blob([JSON.stringify(sampleInvestJson(), null, 2)], {type:'application/json;charset=utf-8'})));
    $('btnResetAll').addEventListener('click', () => {
      if(!confirm('모든 데이터를 삭제하시겠습니까?')) return;
      if(!confirm('최종 확인: 초기화 후 되돌릴 수 없습니다.')) return;
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(DRAFT_KEY);
      location.reload();
    });

    $('btnPickCaseJson').addEventListener('click', () => $('fileCaseJson').click());
    $('btnPickInvestJson').addEventListener('click', () => $('fileInvestJson').click());
    $('btnPickStatsFile').addEventListener('click', () => $('fileStats').click());
    $('btnPickXlsxTemplate').addEventListener('click', () => $('fileXlsxTemplate').click());
    $('btnFillXlsxTemplate').addEventListener('click', fillAndDownloadXlsxTemplate);

    $('btnCloseModal').addEventListener('click', closePreview);
    $('btnModalClose2').addEventListener('click', closePreview);
    $('btnModalPrint').addEventListener('click', printPreview);
    $('modalBg').addEventListener('click', e => { if(e.target === $('modalBg')) closePreview(); });

    ['fReceivedAt','fIncidentDate','fSchoolName','fSchoolLevel','fReportSource','fIncidentPlace','fUrgency','fInvestRoute','fVictims','fPerps','fSchoolContact','fSchoolSubmission','fDeadlineAt','fSummary','fInitialAction','fMemo'].forEach(id => {
      $(id).addEventListener('input', () => {
        clearTimeout(state.draftTimer);
        state.draftTimer = setTimeout(saveDraft, 250);
      });
      $(id).addEventListener('change', saveDraft);
    });
    $('violenceTypeChecks').addEventListener('change', saveDraft);
  }

  function fillSettingsForm(){
    $('setOffice').value = state.settings.office || '';
    $('setDept').value = state.settings.dept || '';
    $('setManager').value = state.settings.manager || '';
    $('setPosition').value = state.settings.position || '';
    $('setPhone').value = state.settings.phone || '';
    $('setEmail').value = state.settings.email || '';
    $('setMemo').value = state.settings.memo || '';
    $('setAutoLockMinutes').value = String(state.settings.autoLockMinutes || 0);
    $('setAlertHours').value = String(state.settings.alertHours || 24);
    $('setNotifications').value = String(!!state.settings.notifications);
  }

  async function init(){
    buildViolenceChecks();
    loadState();
    await ensureDefaultPin();
    fillSettingsForm();
    bindDropArea('dropCaseJson', 'fileCaseJson', handleCaseJsonFile);
    bindDropArea('dropInvestJson', 'fileInvestJson', handleCaseJsonFile);
    bindDropArea('dropStatsFile', 'fileStats', handleStatsFile);
    bindDropArea('dropXlsxTemplate', 'fileXlsxTemplate', handleXlsxTemplateFile);
    bindEvents();
    resetReceptionForm();
    loadDraft();
    renderAll();
    activateAutoLock();
  }

  init();
})();
