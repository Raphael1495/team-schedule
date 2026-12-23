// 저장소. H-VIBE의 저장 방식이 다르면 이 파일만 바꾼다.
const Store = (() => {
  const KEY = 'teamSchedule.data';
  let local = false;
  let getToken = null; // SSO일 때만 지정

  async function call(url, options = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (getToken) headers.Authorization = 'Bearer ' + (await getToken());
    return fetch(url, { cache: 'no-store', ...options, headers });
  }

  async function config() {
    if (location.protocol === 'file:') return { sso: false };
    const res = await fetch('api/config', { cache: 'no-store' });
    if (res.status === 404) return { sso: false };
    if (!res.ok) throw new Error('서버 오류 ' + res.status);
    return res.json();
  }

  const seed = () => ({
    members: Array.from({ length: 8 }, (_, i) => ({ id: 'm' + (i + 1), name: '팀원' + (i + 1), upn: '', active: true })),
    items: [],
  });
  const read = () => {
    const d = JSON.parse(localStorage.getItem(KEY)) || seed();
    if (!d.members.some(m => m.id === 'common')) d.members.push({ id: 'common', name: '공통일정', upn: '', active: true });
    return d;
  };
  const write = d => localStorage.setItem(KEY, JSON.stringify(d));

  async function load() {
    if (location.protocol === 'file:') { local = true; return read(); }
    const res = await call('api/data');
    // API가 아예 없는 정적 호스팅일 때만 시험 모드. 일시적 오류는 오류로 알린다.
    if (res.status === 404) { local = true; return read(); }
    if (!res.ok) { const e = new Error('서버 오류 ' + res.status); e.status = res.status; throw e; }
    local = false;
    return res.json();
  }

  async function request(method, url, body) {
    const res = await call(url, { method, body: body && JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '저장하지 못했습니다 (' + res.status + ')');
  }

  async function save(col, record) {
    const { id, ...fields } = record;
    if (!local) return request(id ? 'PUT' : 'POST', 'api/' + col + (id ? '/' + id : ''), fields);
    const d = read();
    if (id) d[col] = d[col].map(x => (x.id === id ? record : x));
    else d[col].push({ ...fields, id: String(Date.now()) + Math.random().toString(36).slice(2, 6) });
    write(d);
  }

  async function removeItem(id) {
    if (!local) return request('DELETE', 'api/items/' + id);
    const d = read();
    d.items = d.items.filter(x => x.id !== id);
    write(d);
  }

  return { config, load, save, removeItem, isLocal: () => local, useToken: fn => (getToken = fn) };
})();
