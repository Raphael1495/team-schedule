const ATTENDANCE = ['휴가', '오전반차', '오후반차', '리모트워크', '외근', '출장', '교육'];
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const $ = id => document.getElementById(id);

// 날짜는 현지 시간 문자열(YYYY-MM-DD)만 쓴다. toISOString()은 하루 밀린다.
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

let data = { members: [], items: [] };
let view = 'timeline';
const hidden = new Set();
let query = '';
let cursor = new Date();
let meId = localStorage.getItem('teamSchedule.me') || '';
let myUpn = '';   // 팀즈가 알려 준 계정
let sso = false;  // 서버가 토큰을 검증하는 모드
let editing = null;
let newOwner = '';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text; // 입력값은 항상 textContent
  return e;
}

const COLORS = ['#8e3fc0', '#0a9e0a', '#e00000', '#dd7a1f', '#3f5bb5', '#1c7a6e', '#77736b', '#b0336b', '#0b7bb0', '#8a6d1d'];
// 팀원은 삭제하지 않으므로 순번으로 색을 정해도 바뀌지 않는다.
const colorOf = id => id === 'common' ? '#161616' : COLORS[data.members.filter(m => m.id !== 'common').findIndex(m => m.id === id) % COLORS.length];
// 팀즈 탭 안에서는 브라우저의 alert/confirm이 막히므로 자체 창을 쓴다. 확인을 누르면 true.
function ask(message, withCancel) {
  const dlg = $('msgDlg');
  $('msgText').textContent = message;
  $('msgCancel').hidden = !withCancel;
  dlg.returnValue = '';
  if (!dlg.open) dlg.showModal();
  return new Promise(done => (dlg.onclose = () => done(dlg.returnValue === 'ok')));
}

const activeMembers = () => [...data.members.filter(m => m.active && m.id !== 'common'), ...data.members.filter(m => m.id === 'common')];
const people = () => activeMembers().filter(m => m.id !== 'common');
const shownMembers = () => activeMembers().filter(m => !hidden.has(m.id));
const memberName = id => data.members.find(m => m.id === id)?.name || '?';
const labelOf = i => i.kind === 'attendance' ? i.type + (i.title ? ' · ' + i.title : '') : i.title;
const visibleItems = () => data.items
  .filter(i => !hidden.has(i.memberId) && data.members.find(m => m.id === i.memberId)?.active)
  .filter(i => !query || (memberName(i.memberId) + ' ' + labelOf(i)).toLowerCase().includes(query))
  .sort((a, b) => a.start.localeCompare(b.start) || (a.startTime || '').localeCompare(b.startTime || ''));
const itemsOn = day => visibleItems().filter(i => i.start <= day && day <= i.end);
const timeText = i => i.startTime ? `${i.startTime}~${i.endTime}` : '종일';

function status(i) {
  const t = ymd(new Date());
  if (i.done) return '완료';
  if (i.start > t) return '예정';
  return i.end < t ? '기한지남' : '진행중';
}

function chip(item, withName) {
  const label = (item.startTime ? item.startTime + ' ' : '') + labelOf(item);
  const s = item.kind === 'work' ? status(item) : '';
  const b = el('button', 'chip' + (s === '완료' ? ' done' : s === '기한지남' ? ' late' : ''), (withName && item.memberId !== 'common' ? memberName(item.memberId) + ' ' : '') + label);
  b.style.background = colorOf(item.memberId);
  b.title = `${memberName(item.memberId)} | ${labelOf(item)} | ${item.start} ~ ${item.end} ${timeText(item)}` + (s ? ' | ' + s : '');
  b.onclick = e => { e.stopPropagation(); openItem(item); };
  return b;
}

function renderLegend() {
  $('legend').replaceChildren(...activeMembers().map(m => {
    const b = el('button', hidden.has(m.id) ? 'off' : '');
    const dot = el('i');
    dot.style.background = colorOf(m.id);
    b.append(dot, m.name);
    b.title = '눌러서 숨기기/보이기';
    b.onclick = () => { hidden.has(m.id) ? hidden.delete(m.id) : hidden.add(m.id); render(); };
    return b;
  }));
}

function renderToday() {
  const box = $('today');
  const t = ymd(new Date());
  box.replaceChildren(el('b', '', '오늘 근태'));
  people().forEach(m => {
    const att = data.items.filter(i => i.memberId === m.id && i.kind === 'attendance' && i.start <= t && t <= i.end).map(i => i.type);
    box.append(el('span', att.length ? 'person away' : 'person', `${m.name} ${att.join(', ') || '등록 없음'}`));
  });
}

const short = d => `${d.getMonth() + 1}. ${d.getDate()}.`;
const dayName = d => `${DAYS[d.getDay()]}, ${d.getDate()}`;
const todayCls = d => (ymd(d) === ymd(new Date()) ? ' today' : '');
const minutes = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const HOUR = 44;

// 일·주 화면: 세로축이 시간
function renderTime(days) {
  const wrap = el('div', 'timegrid');
  wrap.style.setProperty('--days', days.length);
  wrap.append(el('div', 'corner'));
  days.forEach(d => wrap.append(el('div', 'head' + todayCls(d), dayName(d))));
  wrap.append(el('div', 'corner', '종일'));
  days.forEach(d => {
    const key = ymd(d);
    const cell = el('div', 'allday');
    // 여러 날 걸친 시간 일정의 가운데 날짜도 종일로 표시
    itemsOn(key).filter(i => !i.startTime || (i.start < key && key < i.end)).forEach(i => cell.append(chip(i, true)));
    cell.onclick = () => openItem(null, key);
    wrap.append(cell);
  });
  const hours = el('div', 'hours');
  for (let h = 0; h < 24; h++) hours.append(el('div', '', `${String(h).padStart(2, '0')}:00`));
  wrap.append(hours);
  days.forEach(d => {
    const key = ymd(d);
    const col = el('div', 'daycol');
    col.onclick = e => {
      const h = Math.min(22, Math.floor((e.clientY - col.getBoundingClientRect().top) / HOUR));
      openItem(null, key, `${String(h).padStart(2, '0')}:00`);
    };
    const events = itemsOn(key)
      .filter(i => i.startTime && !(i.start < key && key < i.end))
      .map(i => {
        const from = i.start === key ? minutes(i.startTime) : 0;
        const to = i.end === key ? minutes(i.endTime) : 1440;
        return { i, from, to: Math.max(to, from + 30) };
      })
      .sort((a, b) => a.from - b.from);
    // 겹치는 일정은 옆으로 나눠 배치
    let group = [], groupEnd = 0;
    const place = () => {
      const lanes = [];
      group.forEach(ev => {
        let n = lanes.findIndex(end => end <= ev.from);
        if (n < 0) n = lanes.length;
        lanes[n] = ev.to;
        ev.lane = n;
      });
      group.forEach(ev => {
        const b = chip(ev.i, true);
        b.classList.add('event');
        b.style.top = (ev.from / 60) * HOUR + 'px';
        b.style.height = ((ev.to - ev.from) / 60) * HOUR - 2 + 'px';
        b.style.left = (ev.lane / lanes.length) * 100 + '%';
        b.style.width = 100 / lanes.length - 1 + '%';
        col.append(b);
      });
      group = [];
    };
    events.forEach(ev => {
      if (group.length && ev.from >= groupEnd) place();
      group.push(ev);
      groupEnd = Math.max(groupEnd, ev.to);
    });
    place();
    if (ymd(new Date()) === key) {
      const now = el('div', 'nowline');
      now.style.top = ((new Date().getHours() * 60 + new Date().getMinutes()) / 60) * HOUR + 'px';
      col.append(now);
    }
    wrap.append(col);
  });
  const scroll = el('div', 'scroll tall');
  scroll.append(wrap);
  const before = $('view').querySelector('.tall')?.scrollTop;
  $('view').replaceChildren(scroll);
  scroll.scrollTop = before ?? HOUR * 8;
}

function renderDay() {
  $('period').textContent = `${cursor.getFullYear()}년 ${cursor.getMonth() + 1}월 ${cursor.getDate()}일`;
  renderTime([cursor]);
}

function renderWeek() {
  const sunday = addDays(cursor, -cursor.getDay());
  const days = Array.from({ length: 7 }, (_, i) => addDays(sunday, i));
  $('period').textContent = `${short(days[0])} - ${sunday.getFullYear()}. ${short(days[6])}`;
  renderTime(days);
}

function renderMonth() {
  const y = cursor.getFullYear(), mo = cursor.getMonth();
  $('period').textContent = `${y}년 ${mo + 1}월`;
  const first = new Date(y, mo, 1);
  const cells = Math.ceil((first.getDay() + new Date(y, mo + 1, 0).getDate()) / 7) * 7;
  const grid = el('div', 'month');
  DAYS.forEach(d => grid.append(el('div', 'head', d)));
  for (let n = 0; n < cells; n++) {
    const d = addDays(first, n - first.getDay());
    const key = ymd(d);
    const cell = el('div', 'cell' + (d.getMonth() !== mo ? ' other' : '') + todayCls(d));
    cell.append(el('div', 'num', d.getDate()));
    itemsOn(key).forEach(i => cell.append(chip(i, true)));
    cell.onclick = () => openItem(null, key);
    grid.append(cell);
  }
  $('view').replaceChildren(grid);
}

// 일정 화면: 기준일 이후 일정을 목록으로
function renderAgenda() {
  const from = ymd(cursor);
  $('period').textContent = `${cursor.getFullYear()}년 ${cursor.getMonth() + 1}월 ${cursor.getDate()}일`;
  const list = visibleItems().filter(i => i.end >= from).slice(0, 100);
  if (!list.length) return $('view').replaceChildren(el('p', 'hint', '이 날짜 이후 일정이 없습니다.'));
  const table = el('table', 'agenda');
  list.forEach(i => {
    const day = i.start < from ? from : i.start;
    const d = new Date(day + 'T00:00');
    const row = table.insertRow();
    row.append(el('th', '', `${d.getMonth() + 1}월 ${d.getDate()}일 ${DAYS[d.getDay()]}요일`));
    const dot = el('i');
    dot.style.background = colorOf(i.memberId);
    row.insertCell().append(dot);
    row.insertCell().textContent = timeText(i);
    row.insertCell().textContent = labelOf(i) + (i.start !== i.end ? ` (${i.start.slice(5)} ~ ${i.end.slice(5)})` : '');
    row.insertCell().textContent = memberName(i.memberId);
    row.insertCell().textContent = i.kind === 'work' ? status(i) : '근태';
    row.onclick = () => openItem(i);
  });
  $('view').replaceChildren(table);
}

// 타임라인: 세로축이 팀원, 가로축이 7일
function renderTimeline() {
  const days = Array.from({ length: 7 }, (_, i) => addDays(cursor, i));
  const keys = days.map(ymd);
  $('period').textContent = `${short(days[0])} - ${days[6].getFullYear()}. ${short(days[6])}`;
  const box = el('div', 'timeline');
  const head = el('div', 'tl-row tl-head');
  head.append(el('div', 'tl-name'));
  days.forEach(d => head.append(el('div', 'head' + todayCls(d), dayName(d))));
  box.append(head);
  shownMembers().forEach(m => {
    const row = el('div', 'tl-row');
    const name = el('div', 'tl-name');
    const dot = el('i');
    dot.style.background = colorOf(m.id);
    name.append(dot, m.name);
    name.style.gridRow = '1 / span 20';
    row.append(name);
    keys.forEach((key, n) => {
      const bg = el('div', 'tl-cell');
      bg.style.gridColumn = n + 2;
      if (key === ymd(new Date())) {
        const now = el('span', 'tl-now'); // 현재 시각 위치
        now.style.left = ((new Date().getHours() * 60 + new Date().getMinutes()) / 1440) * 100 + '%';
        bg.append(now);
      }
      if (m.id === $('me').value || m.id === 'common') bg.onclick = () => openItem(null, key, '', m.id);
      row.append(bg);
    });
    const lanes = [];
    visibleItems().filter(i => i.memberId === m.id && i.start <= keys[6] && i.end >= keys[0]).forEach(i => {
      const a = i.start < keys[0] ? 0 : keys.indexOf(i.start);
      const b = i.end > keys[6] ? 6 : keys.indexOf(i.end);
      let lane = lanes.findIndex(end => end < a);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = b;
      const c = chip(i, false);
      c.classList.add('bar');
      c.style.gridColumn = `${a + 2} / ${b + 3}`;
      c.style.gridRow = lane + 1;
      row.append(c);
    });
    const n = Math.max(lanes.length, 2);
    name.style.gridRow = `1 / span ${n}`;
    row.querySelectorAll('.tl-cell').forEach(c => (c.style.gridRow = `1 / span ${n}`));
    box.append(row);
  });
  const scroll = el('div', 'scroll');
  scroll.append(box);
  $('view').replaceChildren(scroll);
}

function render() {
  const me = $('me');
  me.replaceChildren(new Option('선택하세요', ''), ...people().map(m => new Option(m.name, m.id)));
  me.value = people().some(m => m.id === meId) ? meId : '';
  me.disabled = sso || !!linkedMember();
  me.title = me.disabled ? '팀즈 계정에 고정되어 있습니다.' : '';
  $('membersBtn').hidden = sso && !data.me?.isAdmin;
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  renderLegend();
  renderToday();
  ({ day: renderDay, week: renderWeek, month: renderMonth, agenda: renderAgenda, timeline: renderTimeline })[view]();
}

// 팀즈 계정과 연결된 팀원
const linkedMember = () => myUpn && data.members.find(m => (m.upn || '').toLowerCase() === myUpn);

function openItem(item, day, time, owner) {
  const mine = $('me').value;
  if (!item && !mine) return ask(sso ? '팀원으로 등록된 계정만 일정을 등록할 수 있습니다.' : '먼저 위의 "나"에서 본인을 선택해 주세요.');
  editing = item;
  newOwner = owner || mine;
  const readOnly = !!item && item.memberId !== mine && item.memberId !== 'common';
  $('itemTitle').textContent = item ? (readOnly ? '일정 보기' : '일정 수정') : '일정 등록';
  $('fOwner').replaceChildren(...[mine, 'common', item?.memberId].filter((v, i, a) => v && a.indexOf(v) === i).map(id => new Option(memberName(id), id)));
  $('fOwner').value = item ? item.memberId : newOwner;
  $('fOwner').disabled = !!item;
  $('fKind').value = item?.kind || 'work';
  $('fType').value = item?.type || ATTENDANCE[0];
  $('fTitle').value = item?.title || '';
  $('fStart').value = item?.start || day || ymd(new Date());
  $('fEnd').value = item?.end || $('fStart').value;
  $('fAllDay').checked = item ? !item.startTime : !time;
  $('fStartTime').value = item?.startTime || time || '09:00';
  $('fEndTime').value = item?.endTime || (time ? String(Number(time.slice(0, 2)) + 1).padStart(2, '0') + ':00' : '18:00');
  $('fDone').checked = !!item?.done;
  ['fKind', 'fType', 'fTitle', 'fStart', 'fEnd', 'fAllDay', 'fStartTime', 'fEndTime', 'fDone'].forEach(id => ($(id).disabled = readOnly));
  $('delBtn').hidden = !item || readOnly;
  $('saveBtn').hidden = readOnly;
  toggleKind();
  $('itemDlg').showModal();
}

function toggleKind() {
  const att = $('fKind').value === 'attendance';
  $('typeRow').hidden = !att;
  $('doneRow').hidden = att;
  $('timeRow').hidden = $('fAllDay').checked;
}

function renderMembers() {
  $('memberList').replaceChildren(...data.members.filter(m => m.id !== 'common').map(m => {
    const row = el('div', 'row');
    const on = el('input'); on.type = 'checkbox'; on.checked = m.active;
    const name = el('input'); name.value = m.name; name.maxLength = 30;
    on.onchange = () => act(() => Store.save('members', { ...m, active: on.checked }));
    name.onchange = () => name.value.trim() && act(() => Store.save('members', { ...m, name: name.value.trim() }));
    const mail = el('input'); mail.value = m.upn || ''; mail.placeholder = '팀즈 이메일'; mail.maxLength = 100;
    mail.onchange = () => act(() => Store.save('members', { ...m, upn: mail.value.trim() }));
    row.append(on, name, mail);
    return row;
  }));
}

async function refresh() {
  let message = '';
  try {
    data = await Store.load();
    if (sso) meId = data.me.memberId;
    else if (linkedMember()) meId = linkedMember().id;
    if (Store.isLocal()) message = '시험 모드: 일정이 이 PC에만 저장되며 팀원에게 보이지 않습니다.';
  } catch (e) {
    if (e.status === 401 || e.status === 403) data = { members: [], items: [] };
    message = e.status === 403 ? '등록되지 않은 계정입니다. 관리자에게 팀즈 이메일 등록을 요청해 주세요.'
      : e.status === 401 || (sso && !e.status) ? '팀즈 로그인을 확인하지 못했습니다. 팀즈 안에서 열어 주세요.'
      : '서버에 연결하지 못했습니다. 화면이 최신이 아닐 수 있습니다.';
  }
  $('banner').hidden = !message;
  $('banner').textContent = message;
  render();
}

async function act(fn) {
  try { await fn(); } catch (e) { ask(e.message); }
  await refresh();
  if ($('memberDlg').open) renderMembers();
}

// 팀즈 계정을 읽는다. 팀즈 밖에서는 응답이 없으므로 시간 제한을 둔다.
async function teamsUser() {
  if (!window.microsoftTeams) return '';
  const limit = p => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('팀즈 응답 없음')), 3000))]);
  try {
    await limit(microsoftTeams.app.initialize());
    const ctx = await limit(microsoftTeams.app.getContext());
    microsoftTeams.app.notifySuccess();
    return (ctx.user?.loginHint || ctx.user?.userPrincipalName || '').toLowerCase();
  } catch (e) {
    return '';
  }
}

$('fType').replaceChildren(...ATTENDANCE.map(a => new Option(a)));
$('fKind').onchange = $('fAllDay').onchange = toggleKind;
$('search').oninput = () => { query = $('search').value.trim().toLowerCase(); render(); };
$('fStart').onchange = () => { if ($('fEnd').value < $('fStart').value) $('fEnd').value = $('fStart').value; };
$('itemForm').onsubmit = e => {
  e.preventDefault();
  const kind = $('fKind').value;
  const title = $('fTitle').value.trim();
  if (kind === 'work' && !title) return ask('업무 내용을 입력해 주세요.');
  if ($('fEnd').value < $('fStart').value) return ask('종료일이 시작일보다 빠릅니다.');
  const allDay = $('fAllDay').checked;
  const startTime = allDay ? '' : $('fStartTime').value, endTime = allDay ? '' : $('fEndTime').value;
  if (!allDay && (!startTime || !endTime)) return ask('시작·종료 시각을 입력해 주세요.');
  if (!allDay && $('fStart').value === $('fEnd').value && startTime >= endTime) return ask('종료 시각이 시작 시각보다 늦어야 합니다.');
  const record = {
    ...(editing || {}), memberId: editing?.memberId || $('fOwner').value, kind, title,
    type: kind === 'attendance' ? $('fType').value : '',
    start: $('fStart').value, end: $('fEnd').value, startTime, endTime, done: kind === 'work' && $('fDone').checked,
  };
  $('itemDlg').close();
  act(() => Store.save('items', record));
};
$('delBtn').onclick = async () => {
  if (!await ask('이 일정을 삭제할까요?', true)) return;
  $('itemDlg').close();
  act(() => Store.removeItem(editing.id));
};
$('addBtn').onclick = () => openItem(null);
$('membersBtn').onclick = () => { renderMembers(); $('memberDlg').showModal(); };
$('memberForm').onsubmit = e => {
  e.preventDefault();
  const name = $('newName').value.trim();
  if (!name) return;
  $('newName').value = '';
  act(() => Store.save('members', { name, upn: '', active: true }));
};
document.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => b.closest('dialog').close()));
$('me').onchange = async () => {
  const m = data.members.find(x => x.id === $('me').value);
  if (myUpn && m) {
    // 팀즈 안: 한 번 고르면 계정에 고정한다. 바꾸려면 팀원 관리에서 이메일을 지운다.
    if (m.upn) { ask('이미 다른 계정에 연결된 팀원입니다. 팀원 관리에서 이메일을 확인해 주세요.'); return render(); }
    if (!await ask(`내 팀즈 계정을 '${m.name}'(으)로 고정할까요?`, true)) return render();
    return act(() => Store.save('members', { ...m, upn: myUpn }));
  }
  meId = $('me').value;
  localStorage.setItem('teamSchedule.me', meId);
  render();
};
const move = n => {
  if (view === 'month') cursor = new Date(cursor.getFullYear(), cursor.getMonth() + n, 1);
  else if (view === 'agenda') cursor = new Date(cursor.getFullYear(), cursor.getMonth() + n, cursor.getDate());
  else cursor = addDays(cursor, view === 'day' ? n : 7 * n);
  render();
};
$('prev').onclick = () => move(-1);
$('next').onclick = () => move(1);
$('todayBtn').onclick = () => { cursor = new Date(); render(); };
document.querySelectorAll('[data-view]').forEach(b => (b.onclick = () => { view = b.dataset.view; render(); }));

(async () => {
  try { sso = (await Store.config()).sso; } catch (e) { /* refresh가 연결 오류를 알린다 */ }
  if (sso) {
    // SSO에서는 첫 요청부터 토큰이 필요하므로 팀즈를 먼저 준비한다.
    myUpn = await teamsUser();
    if (myUpn) Store.useToken(() => microsoftTeams.authentication.getAuthToken());
    await refresh();
  } else {
    await refresh();
    myUpn = await teamsUser();
    if (myUpn) await refresh();
  }
  setInterval(() => { if (!document.querySelector('dialog[open]')) refresh(); }, 30000);
})();
