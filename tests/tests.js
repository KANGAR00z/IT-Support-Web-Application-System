// Compares the real backend (gas/*.gs on PGlite) with expectations computed straight from window.SEED.
// Each eq()/ok() is one check. Loaded by tests/index.html after the engine is ready.
const S = window.SEED;
const DAY = 864e5;
const fails = [];
let passes = 0;
const eq = (label, got, exp) => {
  const a = JSON.stringify(got), b = JSON.stringify(exp);
  if (a === b) passes++; else fails.push(label + '\n   got ' + a.slice(0, 400) + '\n   exp ' + b.slice(0, 400));
};
const ok = (label, cond) => { if (cond) passes++; else fails.push(label); };

const office = (id) => S.offices.find(o => o.id === id) || {};
const branch = (id) => S.branches.find(b => b.id === id) || {};
const user = (id) => S.users.find(u => u.id === id) || {};
const catName = (id) => (S.cats.find(c => c.id === id) || {}).name || '';
const active = S.tickets.filter(t => !t.deleted);
const ci = (s) => String(s || '').toLowerCase();

// ---------- board ----------
function expBoard(p, sub) {
  const now = Date.now();
  const match = (t) =>
    (!p.categoryId || t.cat === p.categoryId) &&
    (!p.province || String(office(t.office).prov || '').includes(p.province)) &&
    (!p.mine || t.it === sub) &&
    (!p.closedDays || t.status !== 3 || t.closed == null || t.closed >= now - p.closedDays * DAY) &&
    (!p.q || ci(['TK-' + t.id, t.detail, user(t.rep).name, t.it && user(t.it).name, t.branch && branch(t.branch).name,
      t.dept && S.depts[t.dept - 1], office(t.office).name, office(t.office).prov, catName(t.cat)].filter(Boolean).join(' ')).includes(ci(p.q)));
  const key = (t) => t.status === 3 ? (t.closed ?? t.created) : t.status === 2 ? (t.accepted ?? t.created) : t.created;
  return [1, 2, 3].map(s => {
    const all = active.filter(t => t.status === s);
    const items = all.filter(match).sort((a, b) => p.sort === 'old' ? (key(a) - key(b) || a.id - b.id) : (key(b) - key(a) || b.id - a.id));
    const size = p.pageSize || 20;
    const page = Math.min(p.pages[s] || 1, Math.max(1, Math.ceil(items.length / size)));
    return { status: s, page, total: items.length, all: all.length, ids: items.slice((page - 1) * size, page * size).map(t => t.id) };
  });
}
async function checkBoard(label, p, sub) {
  const params = Object.assign({ q: '', categoryId: 0, province: '', mine: false, closedDays: 7, sort: 'new', pageSize: 20, pages: { 1: 1, 2: 1, 3: 1 }, facets: false }, p);
  const r = await api('getBoard', params, sub);
  if (r.status !== 'success') return fails.push(label + ': ' + r.message);
  const got = r.columns.map(c => ({ status: c.status, page: c.page, total: c.total, all: c.all, ids: c.tickets.map(t => t.id) }));
  eq('board ' + label, got, expBoard(params, sub || 'Uadmin'));
  return r;
}
await checkBoard('default', {});
await checkBoard('closed all', { closedDays: 0 });
await checkBoard('closed all p2', { closedDays: 0, pages: { 1: 2, 2: 1, 3: 2 } });
await checkBoard('page clamp', { closedDays: 0, pages: { 1: 99, 2: 5, 3: 0 } });
await checkBoard('size 7 p3', { closedDays: 30, pageSize: 7, pages: { 1: 3, 2: 2, 3: 2 } });
await checkBoard('sort old', { sort: 'old', closedDays: 0, pages: { 1: 2, 2: 1, 3: 1 } });
await checkBoard('category 2', { categoryId: 2, closedDays: 0 });
await checkBoard('province สงขลา', { province: 'สงขลา', closedDays: 0 });
await checkBoard('province ยะลา', { province: 'ยะลา' });
await checkBoard('mine admin', { mine: true, closedDays: 0 });
await checkBoard('mine it', { mine: true, closedDays: 0 }, 'Uit');
await checkBoard('q TK-1', { q: 'TK-1', closedDays: 0 });
await checkBoard('q reporter', { q: 'นูรีดา', closedDays: 0 });
await checkBoard('q assignee', { q: 'วิชัย', closedDays: 0 });
await checkBoard('q branch', { q: 'สาขาเมืองตรัง', closedDays: 0 });
await checkBoard('q category', { q: 'hardware', closedDays: 0 });
await checkBoard('q dept', { q: 'ส่วนอำนวยการ', closedDays: 0 });
await checkBoard('q 50% literal', { q: '50%', closedDays: 0 });
await checkBoard('q underscore literal', { q: '_', closedDays: 0 });
await checkBoard('q no hit', { q: 'zzzz', closedDays: 0 });
await checkBoard('combined', { q: 'PR', categoryId: 3, province: 'สงขลา', closedDays: 30, sort: 'old' });
const f = await api('getBoard', { pages: { 1: 1, 2: 1, 3: 1 }, facets: true });
eq('board facets', f.categories, S.cats.map(c => ({ id: c.id, name: c.name })));
ok('board facets only when asked', !('categories' in (await api('getBoard', { pages: { 1: 1, 2: 1, 3: 1 } }))));
// ticket shape
const t1 = f.columns.find(c => c.tickets.length).tickets[0];
eq('ticket keys', Object.keys(t1).sort(), ['acceptedAt', 'assignee', 'branch', 'category', 'closedAt', 'code', 'createdAt', 'department', 'detail', 'id', 'imageUrl', 'office', 'pdfUrl', 'phone', 'province', 'reporter', 'status'].sort());
{
  // every timestamp, not just one: Postgres trims trailing zeros (.120 -> .12) and Safari needs exactly 3 digits
  const isoRe = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?[+-]\d\d:\d\d$/;
  const all = (await api('getBoard', { closedDays: 0, pageSize: 50, pages: { 1: 1, 2: 1, 3: 1 } })).columns.flatMap(c => c.tickets);
  const bad = all.flatMap(t => [t.createdAt, t.acceptedAt, t.closedAt]).filter(v => v != null && !isoRe.test(v));
  ok('timestamps iso (' + bad.slice(0, 3).join(', ') + ')', all.length > 40 && bad.length === 0);
}
// legacy action is gone
const legacy = await api('getTickets', {});
ok('getTickets removed', legacy.status === 'error' && /ไม่พบคำสั่ง/.test(legacy.message));

// ---------- dashboard ----------
{
  const now = Date.now();
  const r = await api('getDashboard', { agingDays: 5 });
  const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
  const acc = active.filter(t => t.accepted != null).map(t => t.accepted - t.created);
  const cls = active.filter(t => t.closed != null).map(t => t.closed - t.created);
  const k = r.kpi;
  eq('dash counts', [k.total, k.open, k.prog, k.done, k.acceptN, k.closeN],
    [active.length, active.filter(t => t.status === 1).length, active.filter(t => t.status === 2).length, active.filter(t => t.status === 3).length, acc.length, cls.length]);
  ok('dash acceptAvg ' + k.acceptAvgMs + ' vs ' + mean(acc), Math.abs(k.acceptAvgMs - mean(acc)) < 2);
  ok('dash closeAvg', Math.abs(k.closeAvgMs - mean(cls)) < 2);
  eq('dash aging', k.aging, active.filter(t => t.status === 1 && t.created < now - 5 * DAY).length);
  const byName = (rows) => Object.fromEntries(rows.map(x => [x.name, x.n]));
  const expCats = {}; active.forEach(t => { expCats[catName(t.cat)] = (expCats[catName(t.cat)] || 0) + 1; });
  eq('dash categories', byName(r.categories), Object.fromEntries(Object.keys(byName(r.categories)).map(n => [n, expCats[n]])));
  eq('dash categories sum', r.categories.reduce((s, x) => s + x.n, 0), active.length);
  const expStaff = {}; active.filter(t => t.it).forEach(t => { const n = user(t.it).name; expStaff[n] = (expStaff[n] || 0) + 1; });
  eq('dash staff', byName(r.staff), Object.fromEntries(Object.keys(byName(r.staff)).map(n => [n, expStaff[n]])));
  const expProv = {}; active.forEach(t => { const o = office(t.office); const key = o.prov + '|' + o.name; expProv[key] = (expProv[key] || 0) + 1; });
  eq('dash provinces', Object.fromEntries(r.provinces.map(x => [x.province + '|' + x.office, x.n]).sort()), Object.fromEntries(Object.entries(expProv).sort()));
  // ตรวจยอดรายสาขาสำหรับหน้าแดชบอร์ดเมื่อคลิกซูมเข้าจังหวัด
  const expBranch = {}; active.forEach(t => {
    const o = office(t.office), b = t.branch ? branch(t.branch).name : null;
    const key = o.prov + '|' + o.name + '|' + (b || '');
    expBranch[key] = (expBranch[key] || 0) + 1;
  });
  eq('dash branches',
    Object.fromEntries(r.branches.map(x => [x.province + '|' + x.office + '|' + (x.branch || ''), x.n]).sort()),
    Object.fromEntries(Object.entries(expBranch).sort()));
  eq('dash oldest', r.oldest.map(t => t.code), active.filter(t => t.status === 1).sort((a, b) => a.created - b.created).slice(0, 6).map(t => 'TK-' + t.id));
  eq('dash oldest createdAt', r.oldest.map(t => Date.parse(t.createdAt)), active.filter(t => t.status === 1).sort((a, b) => a.created - b.created).slice(0, 6).map(t => t.created));
  const bkk = (ms) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
  const expTrend = {}; active.filter(t => t.created >= now - 32 * DAY).forEach(t => { expTrend[bkk(t.created)] = (expTrend[bkk(t.created)] || 0) + 1; });
  eq('dash trend', Object.fromEntries(r.trend.map(x => [x.d, x.n]).sort()), Object.fromEntries(Object.entries(expTrend).sort()));
  const r3 = await api('getDashboard', { agingDays: 3 });
  eq('dash aging 3', r3.kpi.aging, active.filter(t => t.status === 1 && t.created < now - 3 * DAY).length);
  const rBad = await api('getDashboard', { agingDays: 'x' });
  eq('dash aging default', rBad.kpi.aging, r3.kpi.aging);
}

// ---------- users ----------
function expUsers(p) {
  p = Object.assign({}, p, { role: ['admin', 'it', 'staff'].includes(ci(p.role)) ? ci(p.role) : '' });   // server: lowercase, unknown = all
  const role = (u) => u.role.toLowerCase();
  const w = { admin: 0, it: 1 };
  const list = S.users
    .filter(u => !p.role || (p.role === 'staff' ? !['admin', 'it'].includes(role(u)) : role(u) === p.role))
    .filter(u => !p.q || ci([u.name, u.pos, office(branch(u.branch).office).name, branch(u.branch).name, S.depts[u.dept - 1]].join(' ')).includes(ci(p.q)))
    .sort((a, b) => ((w[role(a)] ?? 2) - (w[role(b)] ?? 2)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.id < b.id ? -1 : 1));
  const size = p.pageSize || 20;
  const page = Math.min(p.page || 1, Math.max(1, Math.ceil(list.length / size)));
  return { total: list.length, page, ids: list.slice((page - 1) * size, page * size).map(u => u.id) };
}
async function checkUsers(label, p) {
  const params = Object.assign({ q: '', role: '', page: 1, pageSize: 20 }, p);
  const r = await api('getUsers', params);
  if (r.status !== 'success') return fails.push('users ' + label + ': ' + r.message);
  eq('users ' + label, { total: r.total, page: r.page, ids: r.users.map(u => u.userId) }, expUsers(params));
  return r;
}
const u1 = await checkUsers('p1', {});
await checkUsers('p2', { page: 2 });
await checkUsers('p3', { page: 3 });
await checkUsers('clamp', { page: 50 });
await checkUsers('role it', { role: 'it' });
await checkUsers('role staff p2', { role: 'staff', page: 2 });
await checkUsers('role admin', { role: 'ADMIN' });
await checkUsers('bad role = all', { role: 'boss' });
await checkUsers('q branch', { q: 'สาขาเมืองสตูล' });
await checkUsers('q pos', { q: 'นักตรวจสอบ' });
await checkUsers('q 50%', { q: '50%' });
await checkUsers('q _', { q: '_' });
await checkUsers('size 50 cap', { pageSize: 500 });
eq('users counts', u1.counts, { all: S.users.length, admin: 1, it: 2, staff: S.users.length - 3 });
{
  const r = await api('getUsers', { page: 1, pageSize: 50 });
  const bad = r.users.filter(u => {
    const exp = [active.filter(t => t.rep === u.userId).length, active.filter(t => t.it === u.userId).length];
    return u.reported !== exp[0] || u.assigned !== exp[1];
  });
  eq('users reported/assigned', bad.map(u => u.userId), []);
  const deniedForIt = await api('getUsers', {}, 'Uit');
  ok('users ACL admin only', deniedForIt.status === 'error');
}

// ---------- repair history (REPAIR_HISTORY) ----------
function expHistory(p) {
  p = Object.assign({}, p, { categoryId: p.categoryId === 'none' ? 'none' : (parseInt(p.categoryId, 10) || 0) });   // server: toId_
  const list = S.kb
    .filter(k => !p.categoryId || (p.categoryId === 'none' ? k.cat == null : k.cat === p.categoryId))
    .filter(k => { const t = S.tickets.find(x => x.id === k.ticket); return !p.q || ci(['TK-' + k.ticket, t.detail, k.text].join(' ')).includes(ci(p.q)); })
    .sort((a, b) => (b.created - a.created) || (b.id - a.id));
  const size = p.pageSize || 20;
  const page = Math.min(p.page || 1, Math.max(1, Math.ceil(list.length / size)));
  return { total: list.length, page, ids: list.slice((page - 1) * size, page * size).map(k => k.id) };
}
async function checkHistory(label, p) {
  const params = Object.assign({ q: '', categoryId: 0, page: 1, pageSize: 20, facets: false }, p);
  const r = await api('getRepairHistory', params);
  if (r.status !== 'success') return fails.push('history ' + label + ': ' + r.message);
  eq('history ' + label, { total: r.total, page: r.page, ids: r.records.map(a => a.id) }, expHistory(params));
  return r;
}
const k1 = await checkHistory('p1 facets', { facets: true });
await checkHistory('p2', { page: 2 });
await checkHistory('clamp', { page: 9 });
await checkHistory('cat 3', { categoryId: 3 });
await checkHistory('cat none', { categoryId: 'none' });
await checkHistory('cat string id', { categoryId: '2' });
await checkHistory('q ticket', { q: 'TK-2' });
await checkHistory('q text', { q: 'รอบสอง' });
await checkHistory('q 50%', { q: '50%' });
await checkHistory('size 5 p4', { pageSize: 5, page: 4 });
{
  const exp = {}; S.kb.forEach(k => { const key = k.cat == null ? 'null' : k.cat; exp[key] = (exp[key] || 0) + 1; });
  eq('history facets', Object.fromEntries(k1.categories.map(c => [c.id == null ? 'null' : c.id, c.n]).sort()), Object.fromEntries(Object.entries(exp).sort()));
  ok('history facet name for null', k1.categories.find(c => c.id == null).name === '');
  ok('history facets only when asked', !('categories' in (await api('getRepairHistory', { page: 1 }))));
}

// ---------- writes invalidate the cached pages ----------
{
  const before = await api('getBoard', { closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } });
  const openId = before.columns[0].tickets[0].id;
  const acc = await api('acceptTicket', { ticketId: openId }, 'Uit');
  ok('accept ok ' + JSON.stringify(acc), acc.status === 'success');
  const after = await api('getBoard', { closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } });
  ok('board refreshed after write', !after.columns[0].tickets.some(t => t.id === openId) && after.columns[1].tickets[0].id === openId);
  eq('board counts after write', after.columns.map(c => c.all), [before.columns[0].all - 1, before.columns[1].all + 1, before.columns[2].all]);
  const mineIt = await api('getBoard', { mine: true, closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } }, 'Uit');
  const mineAdmin = await api('getBoard', { mine: true, closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } }, 'Uadmin');
  ok('mine cached per user', mineIt.columns[1].tickets[0].id === openId && !mineAdmin.columns[1].tickets.some(t => t.id === openId));
  const dash = await api('getDashboard', { agingDays: 3 });
  eq('dash after write', [dash.kpi.open, dash.kpi.prog], [before.columns[0].all - 1, before.columns[1].all + 1]);
  // restore so the seed expectations stay valid
  await api('updateTicketStatus', { ticketId: openId, status: 1 });
  const back = await api('getBoard', { closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } });
  eq('restored', back.columns.map(c => c.all), before.columns.map(c => c.all));
}

// ---------- คำสั่งเขียนอื่นๆ (ทั้ง GAS และ Worker) — คืนค่าเดิมทุกครั้ง ----------
{
  // บทบาท: ห้ามลดแอดมินคนสุดท้าย · IT แก้บทบาทไม่ได้ · บัญชีที่ไม่มีในระบบถูกปฏิเสธ
  const last = await api('updateUserRole', { userId: 'Uadmin', role: 'it' });
  ok('keep last admin', last.status === 'error' && /แอดมินอย่างน้อย 1 คน/.test(last.message));
  const byIt = await api('updateUserRole', { userId: 'Ustaff001', role: 'it' }, 'Uit');
  ok('IT cannot change roles', byIt.status === 'error' && /ไม่มีสิทธิ์/.test(byIt.message));
  const up = await api('updateUserRole', { userId: 'Ustaff001', role: 'it' });
  const its = await api('getUsers', { role: 'it', pageSize: 50 });
  ok('role changed', up.status === 'success' && its.users.some(u => u.userId === 'Ustaff001'));
  ok('role restored', (await api('updateUserRole', { userId: 'Ustaff001', role: 'staff' })).status === 'success');
  const nobody = await api('getBoard', { pages: { 1: 1, 2: 1, 3: 1 } }, 'Unobody');
  ok('unknown account rejected', nobody.status === 'error' && /ไม่พบบัญชีในระบบ/.test(nobody.message));

  // ข้อมูลหลัก: เพิ่ม -> ชื่อซ้ำ -> สาขาต้องขึ้นต้นด้วยชื่อพื้นที่ -> เปลี่ยนชื่อพื้นที่ (สาขาตาม) -> ลบที่ยังใช้อยู่ไม่ได้ -> ลบ
  const M = (action, type, extra) => api(action, Object.assign({ apiVersion: 2, type }, extra));
  const add = await M('addMasterItem', 'office', { item: { name: 'สำนักงานทดสอบ', province: 'ทดสอบ', parentId: 1 } });
  ok('master add ' + JSON.stringify(add), add.status === 'success' && add.id > 0);
  ok('master duplicate name', (await M('addMasterItem', 'office', { item: { name: 'สำนักงานทดสอบ', parentId: 1 } })).status === 'error');
  const br = await M('addMasterItem', 'branch', { item: { name: 'สำนักงานทดสอบ สาขาหนึ่ง', officeId: add.id } });
  ok('branch add', br.status === 'success');
  ok('branch needs office prefix', (await M('addMasterItem', 'branch', { item: { name: 'สาขาลอยๆ', officeId: add.id } })).status === 'error');
  const ren = await M('updateMasterItem', 'office', { id: add.id, item: { name: 'สำนักงานทดสอบใหม่', province: 'ทดสอบ', parentId: 1 } });
  const md = await api('getMasterData', { withUsage: true });
  ok('rename cascades to branches ' + ren.message, ren.status === 'success' &&
    md.branches.some(b => b.id === br.id && b.name === 'สำนักงานทดสอบใหม่ สาขาหนึ่ง'));
  ok('usage counted for admin', (md.offices.find(o => o.id === add.id) || {}).used === 1);
  ok('cannot delete office in use', (await M('deleteMasterItem', 'office', { id: add.id })).status === 'error');
  ok('delete branch', (await M('deleteMasterItem', 'branch', { id: br.id })).status === 'success');
  ok('delete office', (await M('deleteMasterItem', 'office', { id: add.id })).status === 'success');
  ok('stale page rejected', (await api('deleteMasterItem', { type: 'office', id: 1 })).status === 'error');

  // ประวัติการซ่อม (REPAIR_HISTORY): เพิ่ม -> แก้ -> ย้ายลงถังขยะ (soft delete)
  const hist0 = (await api('getRepairHistory', { pageSize: 50 })).total;
  ok('history add', (await api('addRepairHistory', { ticketId: 3, resolutionText: 'ทดสอบเพิ่มวิธีแก้' })).status === 'success');
  const found = await api('getRepairHistory', { q: 'ทดสอบเพิ่มวิธีแก้' });
  const a = found.records[0] || {};
  ok('history listed', found.total === 1 && a.ticketId === 3 && a.author === user('Uadmin').name);
  ok('history update', (await api('updateRepairHistory', { historyId: a.id, resolutionText: 'แก้แล้ว' })).status === 'success');
  const histDel = await api('deleteRepairHistory', { historyId: a.id });
  ok('history soft delete', histDel.status === 'success' && /ลงถังขยะแล้ว \(เก็บไว้ 30 วัน\)/.test(histDel.message));
  eq('history count back', (await api('getRepairHistory', { pageSize: 50 })).total, hist0);
  ok('soft-deleted history hidden from search', (await api('getRepairHistory', { q: 'แก้แล้ว' })).total === 0);
  ok('soft-deleted history rejected by update', (await api('updateRepairHistory', { historyId: a.id, resolutionText: 'แก้ซ้ำ' })).status === 'error');
  const tk3 = S.tickets.find(t => t.id === 3);
  const myTk3SoftDel = ((await api('getMyTickets', {}, tk3.rep)).tickets || []).find(t => t.id === 3) || {};
  ok('soft-deleted resolution hidden on getMyTickets', myTk3SoftDel.resolution !== 'แก้แล้ว');

  // ถังขยะ 30 วัน (ทั้ง GAS และ Worker): ดูรายการ -> กู้คืน -> เกิน 30 วันกู้ไม่ได้ -> ACL เฉพาะ Admin
  const seedDeletedCount = S.tickets.filter(t => t.deleted).length;
  const trashDefault = await api('getTrash', { pageSize: 2, page: 1 });
  ok('getTrash defaults to ticket and paginates',
    trashDefault.status === 'success' && trashDefault.type === 'ticket' &&
    trashDefault.total === seedDeletedCount && trashDefault.items.length === Math.min(2, seedDeletedCount));
  const trashHist = await api('getTrash', { type: 'history' });
  const trashHistRow = (trashHist.items || []).find(x => x.id === a.id) || {};
  ok('trash lists soft-deleted history',
    trashHist.status === 'success' && trashHist.type === 'history' && trashHist.retentionDays === 30 &&
    trashHist.counts.history === 1 && trashHist.counts.tickets === seedDeletedCount &&
    trashHist.counts.expiredHistory === 0 && trashHist.counts.expiredTickets === 0 &&
    trashHistRow.code === 'RH-' + a.id && trashHistRow.ticketId === 3 && trashHistRow.ticketCode === 'TK-3' &&
    trashHistRow.resolution === 'แก้แล้ว' && trashHistRow.author === user('Uadmin').name &&
    trashHistRow.deletedBy === user('Uadmin').name && trashHistRow.daysLeft >= 29 && trashHistRow.daysLeft <= 30 &&
    !!trashHistRow.deletedAt && !!trashHistRow.expiresAt);
  ok('getTrash history search matches q',
    (await api('getTrash', { type: 'history', q: 'แก้แล้ว' })).total === 1);

  const restHist = await api('restoreTrashItem', { type: 'history', id: a.id });
  ok('restore history ok', restHist.status === 'success' && restHist.type === 'history' && restHist.id === a.id);
  ok('restored history visible again', (await api('getRepairHistory', { q: 'แก้แล้ว' })).total === 1);
  ok('restored history visible on getMyTickets',
    (((await api('getMyTickets', {}, tk3.rep)).tickets || []).find(t => t.id === 3) || {}).resolution === 'แก้แล้ว');
  ok('restored history gone from trash', (await api('getTrash', { type: 'history' })).counts.history === 0);
  ok('restore active history fails', (await api('restoreTrashItem', { type: 'history', id: a.id })).status === 'error');

  // ประวัติที่ลบเกิน 30 วัน -> นับใน expiredHistory และห้ามกู้คืน
  await api('deleteRepairHistory', { historyId: a.id });
  await window.db.query('UPDATE "REPAIR_HISTORY" SET "Deleted_At" = NOW() - INTERVAL \'31 days\' WHERE "History_ID" = $1', [a.id]);
  const expHistTrash = await api('getTrash', { type: 'history' });
  ok('expired history excluded from trash list and counted',
    expHistTrash.counts.expiredHistory === 1 && expHistTrash.counts.history === 0 &&
    !(expHistTrash.items || []).some(x => x.id === a.id));
  const restExpHist = await api('restoreTrashItem', { type: 'history', id: a.id });
  ok('expired history cannot be restored', restExpHist.status === 'error' && /30 วัน/.test(restExpHist.message));
  await window.db.query('DELETE FROM "REPAIR_HISTORY" WHERE "History_ID" = $1', [a.id]);

  // Soft-delete ตั๋ว: getMyTickets ยังเห็นสถานะยกเลิก -> เห็นในถังขยะ -> กู้คืน -> เกิน 30 วันกู้ไม่ได้
  const tkTest = active[0];
  const tkDel = await api('deleteTicket', { ticketId: tkTest.id });
  ok('ticket soft delete', tkDel.status === 'success' && tkDel.message.includes('ย้ายงาน TK-' + tkTest.id + ' ลงถังขยะแล้ว (เก็บไว้ 30 วัน)'));
  const myDelTk = ((await api('getMyTickets', {}, tkTest.rep)).tickets || []).find(t => t.id === tkTest.id) || {};
  ok('soft-deleted ticket still visible in getMyTickets as cancelled', myDelTk.id === tkTest.id && myDelTk.cancelled === true);
  const trashTk = await api('getTrash', { type: 'ticket', q: 'TK-' + tkTest.id });
  const trashTkRow = (trashTk.items || []).find(x => x.id === tkTest.id) || {};
  ok('trash lists soft-deleted ticket',
    trashTk.status === 'success' && trashTk.type === 'ticket' &&
    trashTk.counts.tickets === seedDeletedCount + 1 &&
    trashTkRow.code === 'TK-' + tkTest.id && trashTkRow.ticketId === tkTest.id && trashTkRow.ticketCode === 'TK-' + tkTest.id &&
    trashTkRow.reporter === user(tkTest.rep).name && trashTkRow.deletedBy === user('Uadmin').name &&
    trashTkRow.daysLeft >= 29 && trashTkRow.daysLeft <= 30);

  const restTk = await api('restoreTrashItem', { type: 'ticket', id: tkTest.id });
  ok('restore ticket ok', restTk.status === 'success' && restTk.type === 'ticket' && restTk.id === tkTest.id);
  const myRestTk = ((await api('getMyTickets', {}, tkTest.rep)).tickets || []).find(t => t.id === tkTest.id) || {};
  ok('restored ticket no longer cancelled', myRestTk.id === tkTest.id && myRestTk.cancelled === false);
  ok('restored ticket gone from trash', (await api('getTrash', { type: 'ticket' })).counts.tickets === seedDeletedCount);

  await api('deleteTicket', { ticketId: tkTest.id });
  await window.db.query('UPDATE "TICKET" SET "Deleted_At" = NOW() - INTERVAL \'31 days\' WHERE "Ticket_ID" = $1', [tkTest.id]);
  const expTkTrash = await api('getTrash', { type: 'ticket' });
  ok('expired ticket excluded from trash list and counted',
    expTkTrash.counts.expiredTickets === 1 && expTkTrash.counts.tickets === seedDeletedCount &&
    !(expTkTrash.items || []).some(x => x.id === tkTest.id));
  const restExpTk = await api('restoreTrashItem', { type: 'ticket', id: tkTest.id });
  ok('expired ticket cannot be restored', restExpTk.status === 'error' && /30 วัน/.test(restExpTk.message));
  // กู้คืนตั๋วทดสอบกลับเป็นปกติผ่าน API เพื่อล้างแคช GAS และคงข้อมูลตั้งต้นเดิม
  await window.db.query('UPDATE "TICKET" SET "Deleted_At" = NOW(), "Deleted_By" = \'Uadmin\' WHERE "Ticket_ID" = $1', [tkTest.id]);
  ok('restore test ticket back to seed state', (await api('restoreTrashItem', { type: 'ticket', id: tkTest.id })).status === 'success');

  // ACL ของถังขยะ: IT และ Staff ต้องถูกปฏิเสธทั้ง getTrash และ restoreTrashItem
  ok('IT rejected from getTrash', (await api('getTrash', { type: 'ticket' }, 'Uit')).status === 'error');
  ok('Staff rejected from getTrash', (await api('getTrash', { type: 'ticket' }, 'Ustaff001')).status === 'error');
  ok('IT rejected from restoreTrashItem', (await api('restoreTrashItem', { type: 'ticket', id: 1 }, 'Uit')).status === 'error');
  ok('Staff rejected from restoreTrashItem', (await api('restoreTrashItem', { type: 'ticket', id: 1 }, 'Ustaff001')).status === 'error');
  ok('getTrash rejects invalid type', (await api('getTrash', { type: 'invalid' })).status === 'error');
}

// ---------- แจ้งซ่อม: เบอร์ภายใน + รูปอาการเสีย (ท้ายสุด — เพิ่มตั๋วแล้วยอดที่ตรวจข้างบนจะเปลี่ยน) ----------
if (window.TARGET === 'worker') {
  // createTicket อัปโหลดไฟล์ผ่าน GAS — เพิ่มตั๋วตรงใน DB แล้วดูว่า Worker ส่งเบอร์/รูปออกมาครบ
  await window.db.query(`INSERT INTO "TICKET" ("LINE_User_ID", "Office_ID", "Category_ID", "Issue_Detail", "Status", "Contact_Phone", "Image_URL")
    VALUES ('Ustaff005', 2, 2, 'ทดสอบเบอร์และรูป', 1, '64305', 'https://test-proj.supabase.co/storage/v1/object/public/fast-ticket-files/images/img_0001.jpg')`);
  const t = (await api('getMyTickets', {}, 'Ustaff005')).tickets.find(x => x.detail === 'ทดสอบเบอร์และรูป') || {};
  eq('phone + photo from DB', [t.phone, /^https:\/\/test-proj\.supabase\.co\/storage\/v1\/object\/public\/fast-ticket-files\/images\//.test(t.imageUrl)], ['64305', true]);
  const gasOnly = await api('createTicket', {}, 'Ustaff005');
  ok('createTicket stays on GAS', gasOnly.status === 'error' && /ไม่พบคำสั่ง/.test(gasOnly.message));
  for (const act of ['permanentDeleteTrashItem', 'purgeExpiredTrash', 'purgeAllTickets']) {
    const rGasOnly = await api(act, {}, 'Uadmin');
    ok(act + ' stays on GAS', rGasOnly.status === 'error' && /ไม่พบคำสั่ง/.test(rGasOnly.message));
  }

  // บัตรผ่านระบบ 8 ชม. (Session Token): ออกได้เฉพาะ IT/Admin ด้วย LINE token จริง, ใช้เรียก API ได้, ห้ามต่ออายุซ้ำด้วยบัตรเดิม, ลดสิทธิ์แล้วตัดทันที
  const sessAdmin = await api('createSession', {}, 'Uadmin');
  ok('admin createSession ok', sessAdmin.status === 'success' && /^ft1\./.test(sessAdmin.sessionToken) && sessAdmin.ttlSec === 28800 && sessAdmin.expiresAt > Date.now() + 7 * 3600e3);
  const sessIt = await api('createSession', {}, 'Uit');
  ok('IT createSession ok', sessIt.status === 'success' && /^ft1\./.test(sessIt.sessionToken));
  const sessStaff = await api('createSession', {}, 'Ustaff001');
  ok('Staff cannot createSession', sessStaff.status === 'error' && /ไม่มีสิทธิ์/.test(sessStaff.message));
  const boardWithSess = await api('getBoard', { closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } }, sessIt.sessionToken);
  ok('session token authenticates getBoard', boardWithSess.status === 'success' && boardWithSess.columns.length === 3);
  const profWithSess = await api('getMyProfile', {}, sessAdmin.sessionToken);
  ok('session token authenticates getMyProfile', profWithSess.status === 'success' && profWithSess.profile.name === user('Uadmin').name);
  const chainSess = await api('createSession', {}, sessAdmin.sessionToken);
  ok('cannot mint new session from session token', chainSess.status === 'error' && chainSess.code === 'AUTH_INVALID');
  const badSess = await api('getBoard', { pages: { 1: 1, 2: 1, 3: 1 } }, sessAdmin.sessionToken.slice(0, -1) + (sessAdmin.sessionToken.endsWith('A') ? 'B' : 'A'));
  ok('tampered session token rejected', badSess.status === 'error' && badSess.code === 'AUTH_INVALID');
  // ลดสิทธิ์ Uit -> staff ชั่วคราว บัตรผ่านที่ยังไม่หมดอายุต้องโดนปฏิเสธทันที (เพราะอ่าน Role สดจาก DB)
  await api('updateUserRole', { userId: 'Uit', role: 'staff' }, 'Uadmin');
  const revokedBoard = await api('getBoard', { pages: { 1: 1, 2: 1, 3: 1 } }, sessIt.sessionToken);
  ok('demoted user session rejected immediately', revokedBoard.status === 'error' && /ไม่มีสิทธิ์/.test(revokedBoard.message));
  await api('updateUserRole', { userId: 'Uit', role: 'it' }, 'Uadmin');
} else {
  const base = { apiVersion: 2, displayName: 'ทดสอบ แจ้งใหม่', position: 'ทดสอบ', branchId: 20, departmentId: 1, categoryId: 2,
    issueDetail: 'ทดสอบเบอร์และรูป', docPdfUrl: null };
  const img = btoa('fake jpeg bytes');
  const r = await api('createTicket', Object.assign({}, base, { phone: ' 64305 ', imageData: img, imageType: 'image/jpeg',
    imageUrl: 'https://evil.example/x.png' }), 'Ustaff005');
  ok('create with photo ok ' + JSON.stringify(r), r.status === 'success');
  const t = (await api('getMyTickets', {}, 'Ustaff005')).tickets.find(x => x.id === r.ticketId) || {};
  eq('phone stored', t.phone, '64305');
  ok('photo url made by server, client url ignored ' + t.imageUrl,
    /^https:\/\/test-proj\.supabase\.co\/storage\/v1\/object\/public\/fast-ticket-files\/images\/img_[0-9a-f-]+\.jpg$/.test(t.imageUrl));
  const b = await api('getBoard', { closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } });
  const bt = b.columns[0].tickets.find(x => x.id === r.ticketId) || {};
  eq('board has phone + photo', [bt.phone, bt.imageUrl], ['64305', t.imageUrl]);
  const del = await api('deleteTempPdf', { url: t.imageUrl }, 'Ustaff009');
  ok('ticket photo cannot be deleted as a temp file', del.status === 'error' && !Object.values(window.__storage).some(f => f.deleted));
  ok('reject gif', (await api('createTicket', Object.assign({}, base, { imageData: img, imageType: 'image/gif' }), 'Ustaff005')).status === 'error');
  ok('reject > 3MB', (await api('createTicket', Object.assign({}, base, { imageData: 'A'.repeat(4.2e6), imageType: 'image/jpeg' }), 'Ustaff005')).status === 'error');
  const r2 = await api('createTicket', Object.assign({}, base, { phone: '-' }), 'Ustaff005');
  const t2 = (await api('getMyTickets', {}, 'Ustaff005')).tickets.find(x => x.id === r2.ticketId) || {};
  eq('no phone / no photo', [t2.phone, t2.imageUrl], ['', '']);

  // ใบแจ้งซ่อม A4: จองเลขตอนสร้างเอกสาร (พิมพ์ลงใบ) -> createTicket ได้เลขเดียวกัน
  const doc1 = await api('generateDocument', { name: 'ทดสอบ เอกสาร', position: 'ทดสอบ', problem_type: 'เครือข่าย',
    department: 'สำนักงานสรรพสามิตพื้นที่ตรัง สาขาเมืองตรัง ส่วนอำนวยการ', section: 'ส่วนอำนวยการ',
    phone: '1234', description: 'x'.repeat(450), photo: 'data:image/jpeg;base64,AAAA' }, 'Ustaff007');
  ok('document ok ' + JSON.stringify(doc1), doc1.status === 'success' && doc1.ticketId > 0);
  ok('pdf stored in supabase storage ' + doc1.url,
    /^https:\/\/test-proj\.supabase\.co\/storage\/v1\/object\/public\/fast-ticket-files\/pdfs\/memo_TK-\d+_[0-9a-f-]+\.pdf$/.test(doc1.url));
  const m = window.__memo || {};
  eq('memo fields', [m.code, m.branch, m.section, m.phone, (m.description || '').length, !!m.photo, (m.cats || []).filter(c => c.on).map(c => c.label)],
    ['TK-' + doc1.ticketId, 'สำนักงานสรรพสามิตพื้นที่ตรัง สาขาเมืองตรัง', 'ส่วนอำนวยการ', '๑๒๓๔', 400, true, ['เครือข่าย']]);
  const doc2 = await api('generateDocument', { name: 'x', problem_type: 'ระบบลงเวลา', photo: 'javascript:alert(1)' }, 'Ustaff007');
  ok('regenerate keeps the reserved number', doc2.ticketId === doc1.ticketId);
  ok('unsafe photo dropped', window.__memo.photo === '');
  eq('other category', window.__memo.cats.filter(c => c.on).map(c => c.label), ['อื่น ๆ (ระบบลงเวลา)']);
  ok('another user gets another number', (await api('generateDocument', { name: 'y' }, 'Ustaff008')).ticketId !== doc1.ticketId);
  const c1 = await api('createTicket', Object.assign({}, base, { docPdfUrl: doc1.url }), 'Ustaff007');
  eq('ticket uses the reserved number ' + JSON.stringify(c1), c1.ticketId, doc1.ticketId);
  // ตรวจความปลอดภัยของ deleteTempPdf: ลบ PDF ของตั๋วจริงไม่ได้ แต่ลบฉบับร่างที่ไม่ได้ใช้ได้ และบล็อกโดเมนปลอม
  const delUsed = await api('deleteTempPdf', { url: doc1.url }, 'Ustaff009');
  ok('saved ticket pdf cannot be deleted', delUsed.status === 'error');
  const delDraft = await api('deleteTempPdf', { url: doc2.url }, 'Ustaff007');
  const doc2Path = doc2.url.split('/public/fast-ticket-files/')[1];
  ok('unused draft pdf deleted from storage', delDraft.status === 'success' && window.__storage[doc2Path]?.deleted === true);
  const delEvil = await api('deleteTempPdf', { url: 'https://evil.example/storage/v1/object/public/fast-ticket-files/pdfs/memo_draft_1.pdf' }, 'Ustaff009');
  ok('foreign domain rejected by deleteTempPdf', delEvil.status === 'error');
  const c2 = await api('createTicket', base, 'Ustaff007');
  ok('next ticket gets a new number', c2.status === 'success' && c2.ticketId > doc1.ticketId);
  ok('detail over limit rejected', (await api('createTicket', Object.assign({}, base, { issueDetail: 'ก'.repeat(500) }), 'Ustaff007')).status === 'error');

  // ตรวจลบถาวรเฉพาะรายการ, ล้างถังขยะที่หมดอายุ, และล้างระบบแบบแยกส่วน (GAS เท่านั้น — จัดการ Storage + Drive)
  const makeDriveMock = (id) => ({
    _trashed: false,
    getId: () => id,
    isTrashed() { return this._trashed; },
    setTrashed(v) { this._trashed = !!v; },
  });
  const doc1Path = doc1.url.split('/public/fast-ticket-files/')[1];
  const rImgPath = t.imageUrl.split('/public/fast-ticket-files/')[1];

  // ACL ของคำสั่งลบถาวรและล้างข้อมูล: IT และ Staff ต้องถูกปฏิเสธทั้งหมด
  for (const roleSub of ['Ustaff005', 'Uit']) {
    ok(roleSub + ' rejected from permanentDeleteTrashItem',
      (await api('permanentDeleteTrashItem', { type: 'ticket', id: 1 }, roleSub)).status === 'error' &&
      /ไม่มีสิทธิ์/.test((await api('permanentDeleteTrashItem', { type: 'ticket', id: 1 }, roleSub)).message));
    ok(roleSub + ' rejected from purgeExpiredTrash',
      (await api('purgeExpiredTrash', { all: false }, roleSub)).status === 'error' &&
      /ไม่มีสิทธิ์/.test((await api('purgeExpiredTrash', { all: false }, roleSub)).message));
    ok(roleSub + ' rejected from purgeAllTickets',
      (await api('purgeAllTickets', { scope: 'all', confirmText: 'ล้างตั๋วทั้งหมด' }, roleSub)).status === 'error' &&
      /ไม่มีสิทธิ์/.test((await api('purgeAllTickets', { scope: 'all', confirmText: 'ล้างตั๋วทั้งหมด' }, roleSub)).message));
  }

  // 1) permanentDeleteTrashItem: ลบตั๋วในถังขยะถาวรเฉพาะใบ -> ลบเฉพาะไฟล์ของใบนั้น, ไฟล์ของตั๋วอื่นยังอยู่, และ REPAIR_HISTORY ค้างอยู่แบบ Ticket_ID = NULL
  const delTk = await api('createTicket', Object.assign({}, base, { issueDetail: 'ตั๋วที่จะลบถาวร', imageData: img, imageType: 'image/jpeg' }), 'Ustaff005');
  const delTkRow = ((await api('getMyTickets', {}, 'Ustaff005')).tickets || []).find(x => x.id === delTk.ticketId) || {};
  const delImgPath = delTkRow.imageUrl.split('/public/fast-ticket-files/')[1];
  const drvSingle = makeDriveMock('3CdEfGhIjKlMnOpQrStUvWxYzAb');
  window.__driveFilesById[drvSingle.getId()] = drvSingle;
  await window.db.query('UPDATE "TICKET" SET "Doc_PDF_URL" = $1 WHERE "Ticket_ID" = $2',
    ['https://drive.google.com/file/d/' + drvSingle.getId() + '/view', delTk.ticketId]);
  await api('addRepairHistory', { ticketId: delTk.ticketId, resolutionText: 'วิธีแก้ของตั๋วที่จะลบถาวร' });
  const delHistRec = ((await api('getRepairHistory', { q: 'วิธีแก้ของตั๋วที่จะลบถาวร' })).records || [])[0] || {};
  ok('cannot permanently delete active ticket', (await api('permanentDeleteTrashItem', { type: 'ticket', id: delTk.ticketId })).status === 'error');
  await api('deleteTicket', { ticketId: delTk.ticketId });
  const permTk = await api('permanentDeleteTrashItem', { type: 'ticket', id: delTk.ticketId });
  ok('permanentDeleteTrashItem ticket removes only its files',
    permTk.status === 'success' && permTk.deleted === 1 && permTk.storageDeleted === 1 && permTk.driveTrashed === 1 &&
    Array.isArray(permTk.warnings) && permTk.warnings.length === 0 &&
    drvSingle.isTrashed() && window.__storage[delImgPath]?.deleted === true &&
    window.__storage[doc1Path]?.deleted === false && window.__storage[rImgPath]?.deleted === false);
  const orphanHist = ((await api('getRepairHistory', { q: 'วิธีแก้ของตั๋วที่จะลบถาวร' })).records || [])[0] || {};
  ok('linked REPAIR_HISTORY preserved with null ticketId after permanent ticket delete',
    orphanHist.id === delHistRec.id && orphanHist.ticketId === null && orphanHist.ticketCode === '' &&
    orphanHist.detail === '' && orphanHist.pdfUrl === '');

  // ลบ REPAIR_HISTORY รายการเดียวถาวร
  ok('cannot permanently delete active history', (await api('permanentDeleteTrashItem', { type: 'history', id: delHistRec.id })).status === 'error');
  await api('deleteRepairHistory', { historyId: delHistRec.id });
  const permHist = await api('permanentDeleteTrashItem', { type: 'history', id: delHistRec.id });
  ok('permanentDeleteTrashItem history deletes row', permHist.status === 'success' && permHist.deleted === 1);
  ok('permanently deleted history gone from list and trash',
    (await api('getRepairHistory', { q: 'วิธีแก้ของตั๋วที่จะลบถาวร' })).total === 0 &&
    !(await api('getTrash', { type: 'history' })).items.some(x => x.id === delHistRec.id));

  // 2) purgeExpiredTrash({ all: false }) ล้างเฉพาะรายการ > 30 วัน · purgeExpiredTrash({ all: true }) ล้างถังขยะทั้งหมด
  const expTk = await api('createTicket', Object.assign({}, base, { issueDetail: 'ตั๋วหมดอายุ 31 วัน', imageData: img, imageType: 'image/jpeg' }), 'Ustaff005');
  const expTkRow = ((await api('getMyTickets', {}, 'Ustaff005')).tickets || []).find(x => x.id === expTk.ticketId) || {};
  const expImgPath = expTkRow.imageUrl.split('/public/fast-ticket-files/')[1];
  const drvExpired = makeDriveMock('4DeFgHiJkLmNoPqRsTuVwXyZaBc');
  window.__driveFilesById[drvExpired.getId()] = drvExpired;
  await window.db.query('UPDATE "TICKET" SET "Doc_PDF_URL" = $1 WHERE "Ticket_ID" = $2',
    ['https://drive.google.com/file/d/' + drvExpired.getId() + '/view', expTk.ticketId]);
  await api('deleteTicket', { ticketId: expTk.ticketId });

  const freshTk = await api('createTicket', Object.assign({}, base, { issueDetail: 'ตั๋วเพิ่งลบยังไม่หมดอายุ', imageData: img, imageType: 'image/jpeg' }), 'Ustaff005');
  const freshTkRow = ((await api('getMyTickets', {}, 'Ustaff005')).tickets || []).find(x => x.id === freshTk.ticketId) || {};
  const freshImgPath = freshTkRow.imageUrl.split('/public/fast-ticket-files/')[1];
  await api('deleteTicket', { ticketId: freshTk.ticketId });

  await api('addRepairHistory', { ticketId: r.ticketId, resolutionText: 'ประวัติหมดอายุ 31 วัน' });
  const expHistId = ((await api('getRepairHistory', { q: 'ประวัติหมดอายุ 31 วัน' })).records[0] || {}).id;
  await api('deleteRepairHistory', { historyId: expHistId });

  await api('addRepairHistory', { ticketId: r.ticketId, resolutionText: 'ประวัติเพิ่งลบในถังขยะ' });
  const freshHistId = ((await api('getRepairHistory', { q: 'ประวัติเพิ่งลบในถังขยะ' })).records[0] || {}).id;
  await api('deleteRepairHistory', { historyId: freshHistId });

  await window.db.query('UPDATE "TICKET" SET "Deleted_At" = NOW() - INTERVAL \'31 days\' WHERE "Ticket_ID" = $1', [expTk.ticketId]);
  await window.db.query('UPDATE "REPAIR_HISTORY" SET "Deleted_At" = NOW() - INTERVAL \'31 days\' WHERE "History_ID" = $1', [expHistId]);

  const purgeExpOnly = await api('purgeExpiredTrash', { all: false });
  ok('purgeExpiredTrash(all:false) deletes only expired rows and files',
    purgeExpOnly.status === 'success' && purgeExpOnly.all === false &&
    purgeExpOnly.ticketsDeleted === 1 && purgeExpOnly.historyDeleted === 1 &&
    purgeExpOnly.storageDeleted === 1 && purgeExpOnly.driveTrashed === 1 &&
    drvExpired.isTrashed() && window.__storage[expImgPath]?.deleted === true &&
    window.__storage[freshImgPath]?.deleted === false && window.__storage[doc1Path]?.deleted === false);
  const afterExpTrash = await api('getTrash', { type: 'ticket' });
  ok('fresh trash items remain after purgeExpiredTrash(all:false)',
    afterExpTrash.counts.expiredTickets === 0 && afterExpTrash.counts.expiredHistory === 0 &&
    afterExpTrash.counts.tickets >= 1 && afterExpTrash.counts.history === 1);

  const purgeTrashAll = await api('purgeExpiredTrash', { all: true });
  ok('purgeExpiredTrash(all:true) empties all trash without touching active files',
    purgeTrashAll.status === 'success' && purgeTrashAll.all === true &&
    purgeTrashAll.ticketsDeleted >= 1 && purgeTrashAll.historyDeleted === 1 &&
    purgeTrashAll.storageDeleted === 1 &&
    window.__storage[freshImgPath]?.deleted === true && window.__storage[doc1Path]?.deleted === false);
  const afterEmptyTrash = await api('getTrash', { type: 'ticket' });
  eq('trash counts all zero after empty', afterEmptyTrash.counts, { tickets: 0, history: 0, expiredTickets: 0, expiredHistory: 0 });

  // 3) แยกล้างข้อมูลระบบ (purgeAllTickets): ทดสอบคำยืนยันผิด + scope 'history' / 'tickets' / 'all'
  ok('wrong phrase rejected for scope history', (await api('purgeAllTickets', { scope: 'history', confirmText: 'ล้างตั๋วทั้งหมด' })).status === 'error');
  ok('wrong phrase rejected for scope tickets', (await api('purgeAllTickets', { scope: 'tickets', confirmText: 'ล้างตั๋วทั้งหมด' })).status === 'error');
  ok('wrong phrase rejected for scope all', (await api('purgeAllTickets', { scope: 'all', confirmText: 'ผิดคำ' })).status === 'error');

  // scope 'history': ล้างเฉพาะ REPAIR_HISTORY + รีเซ็ต RH-1 · คง TICKET และไฟล์ใน Storage ไว้ทั้งหมด
  const purgeHistOnly = await api('purgeAllTickets', { scope: 'history', confirmText: 'ล้างประวัติการซ่อม' });
  ok('purgeAllTickets scope history succeeds without touching tickets or files',
    purgeHistOnly.status === 'success' && purgeHistOnly.scope === 'history' &&
    purgeHistOnly.ticketsDeleted === 0 && purgeHistOnly.historyDeleted > 0 &&
    purgeHistOnly.storageDeleted === 0 && purgeHistOnly.driveTrashed === 0 &&
    Array.isArray(purgeHistOnly.warnings) && purgeHistOnly.warnings.length === 0 &&
    (await api('getRepairHistory', { page: 1, pageSize: 20 })).total === 0 &&
    (await api('getBoard', { closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } })).columns.some(c => c.all > 0) &&
    window.__storage[doc1Path]?.deleted === false && window.__storage[rImgPath]?.deleted === false);

  await api('addRepairHistory', { ticketId: r.ticketId, resolutionText: 'ทดสอบ RH-1 หลังล้างประวัติ' });
  const rhAfterPurge = ((await api('getRepairHistory', { page: 1, pageSize: 20 })).records || [])[0] || {};
  ok('first repair history after history purge resets to RH-1', rhAfterPurge.id === 1 && rhAfterPurge.ticketId === r.ticketId);

  // scope 'tickets': ล้างเฉพาะ TICKET + Storage + Drive + รีเซ็ต TK-1 · REPAIR_HISTORY ที่เหลือถูกตั้ง Ticket_ID = NULL
  const drvInFolder = makeDriveMock('1AbCdEfGhIjKlMnOpQrStUvWxYz');
  const drvInTicketUrl = makeDriveMock('2BcDeFgHiJkLmNoPqRsTuVwXyZa');
  window.__driveFolderFiles['1wQSNqJ0QHgm9hKaVf4sm0_fIXprEpSsc'] = [drvInFolder];
  window.__driveFilesById[drvInTicketUrl.getId()] = drvInTicketUrl;
  await window.db.query(
    'UPDATE "TICKET" SET "Doc_PDF_URL" = $1 WHERE "Ticket_ID" = 1',
    ['https://drive.google.com/file/d/' + drvInTicketUrl.getId() + '/view']
  );

  // จองเลขตั๋วล่วงหน้าไว้ก่อนล้าง เพื่อทดสอบว่าหลังล้างระบบเลขจองเก่าถูกยกเลิกและเริ่มที่ TK-1 จริง
  const preResv = await api('generateDocument', { name: 'คนจองค้าง', problem_type: 'เครือข่าย' }, 'Ustaff006');
  ok('pre-purge reserved doc > 1', preResv.status === 'success' && preResv.ticketId > 1);
  ok('wrong phrase does not trash drive files',
    (await api('purgeAllTickets', { scope: 'tickets', confirmText: 'ล้างประวัติการซ่อม' })).status === 'error' && !drvInFolder.isTrashed());

  const purgeTkOnly = await api('purgeAllTickets', { scope: 'tickets', confirmText: 'ล้างรายการตั๋ว' });
  ok('purgeAllTickets scope tickets deletes tickets and files while preserving history',
    purgeTkOnly.status === 'success' && purgeTkOnly.scope === 'tickets' &&
    purgeTkOnly.ticketsDeleted > 0 && purgeTkOnly.historyDeleted === 0 &&
    purgeTkOnly.storageDeleted > 0 && purgeTkOnly.driveTrashed === 2 &&
    Array.isArray(purgeTkOnly.warnings) && purgeTkOnly.warnings.length === 0 &&
    drvInFolder.isTrashed() && drvInTicketUrl.isTrashed() &&
    Object.values(window.__storage).every(f => f.deleted) &&
    (await api('getBoard', { closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } })).columns.every(c => c.all === 0));
  const histAfterTkPurge = await api('getRepairHistory', { page: 1, pageSize: 20 });
  ok('remaining repair history becomes orphaned after tickets purge',
    histAfterTkPurge.total === 1 && histAfterTkPurge.records[0].id === 1 &&
    histAfterTkPurge.records[0].ticketId === null && histAfterTkPurge.records[0].ticketCode === '');

  const tkReset1 = await api('createTicket', Object.assign({}, base, { imageData: img, imageType: 'image/jpeg' }), 'Ustaff006');
  ok('first ticket after tickets purge resets to TK-1', tkReset1.status === 'success' && tkReset1.ticketId === 1);

  // scope 'all': ล้างทั้งตั๋ว + ประวัติ + ไฟล์ทั้งหมด พร้อมรีเซ็ต TK-1 และคง USER + Master Data
  await api('addRepairHistory', { ticketId: tkReset1.ticketId, resolutionText: 'ทดสอบล้างทั้งหมด' });
  const purgeOk = await api('purgeAllTickets', { scope: 'all', confirmText: 'ล้างตั๋วทั้งหมด' });
  ok('admin purgeAllTickets scope all succeeds', purgeOk.status === 'success' &&
    purgeOk.scope === 'all' &&
    purgeOk.ticketsDeleted > 0 && purgeOk.historyDeleted > 0 &&
    purgeOk.storageDeleted > 0 && Array.isArray(purgeOk.warnings) && purgeOk.warnings.length === 0);
  ok('storage files trashed after purge all', Object.values(window.__storage).every(f => f.deleted));

  const postBoard = await api('getBoard', { closedDays: 0, pages: { 1: 1, 2: 1, 3: 1 } }, 'Uadmin');
  const postHistory = await api('getRepairHistory', { page: 1, pageSize: 20 }, 'Uadmin');
  const postUsers = await api('getUsers', { page: 1, pageSize: 20 }, 'Uadmin');
  const postMaster = await api('getMasterData', {}, 'Ustaff005');
  ok('board and REPAIR_HISTORY empty while USER and Master preserved',
    postBoard.columns.every(c => c.all === 0) &&
    postHistory.total === 0 &&
    postUsers.counts.all === S.users.length &&
    postMaster.offices.length === S.offices.length);

  // ยืนยันว่าตั๋วใหม่หลังล้างระบบต้องเริ่มที่ TK-1
  const afterPurgeTicket = await api('createTicket', base, 'Ustaff006');
  ok('first ticket after purge all resets to TK-1', afterPurgeTicket.status === 'success' && afterPurgeTicket.ticketId === 1);

  // --- Security Hardening ---
  // 1) createTicket ต้องปฏิเสธ docPdfUrl ที่ไม่ใช่ลิงก์ PDF จากถัง Supabase ของระบบเรา
  for (const [label, badUrl] of [
    ['javascript scheme', 'javascript:alert(1)'],
    ['foreign domain', 'https://evil.example/storage/v1/object/public/fast-ticket-files/pdfs/memo_TK-1_x.pdf'],
    ['non-pdfs folder', 'https://test-proj.supabase.co/storage/v1/object/public/fast-ticket-files/images/img_1.jpg'],
    ['dotdot filename', 'https://test-proj.supabase.co/storage/v1/object/public/fast-ticket-files/pdfs/..'],
    ['query injection', 'https://test-proj.supabase.co/storage/v1/object/public/fast-ticket-files/pdfs/memo_1.pdf?x=1'],
  ]) {
    const rBadPdf = await api('createTicket', Object.assign({}, base, { docPdfUrl: badUrl }), 'Ustaff006');
    ok('createTicket rejects bad docPdfUrl (' + label + ')', rBadPdf.status === 'error' && /ลิงก์เอกสาร PDF ไม่ถูกต้อง/.test(rBadPdf.message));
  }

  // 2) คำสั่งเสี่ยงสูงบน GAS ต้องอ่านสิทธิ์สดจาก DB เสมอ (แม้แคชบทบาทถูกปลอม/ค้างเป็น Admin)
  for (const act of ['purgeAllTickets', 'permanentDeleteTrashItem', 'purgeExpiredTrash']) {
    window.__cache['role_Ustaff008'] = 'Admin';
    const payload = act === 'purgeAllTickets'
      ? { scope: 'all', confirmText: 'ล้างตั๋วทั้งหมด' }
      : act === 'permanentDeleteTrashItem'
        ? { type: 'ticket', id: 1 }
        : { all: true };
    const rStale = await api(act, payload, 'Ustaff008');
    ok(act + ' bypasses stale role cache and rejects Staff',
      rStale.status === 'error' && /ไม่มีสิทธิ์/.test(rStale.message) && window.__cache['role_Ustaff008'] === 'Staff');
  }

  // 3) จำกัดความถี่ (Rate Limit) ต่อผู้ใช้: generateDocument 20 ครั้ง/10 นาที และ createTicket 15 ครั้ง/10 นาที
  let genOkCount = 0;
  for (let i = 0; i < 20; i++) {
    const rg = await api('generateDocument', { name: 'ผู้ใช้ทดสอบโควตา', problem_type: 'เครือข่าย' }, 'Urate001');
    if (rg.status === 'success') genOkCount++;
  }
  const genLimited = await api('generateDocument', { name: 'ผู้ใช้ทดสอบโควตา', problem_type: 'เครือข่าย' }, 'Urate001');
  const genOtherUser = await api('generateDocument', { name: 'อีกคน', problem_type: 'เครือข่าย' }, 'Ustaff007');
  ok('generateDocument rate limit blocks 21st call per user without affecting others',
    genOkCount === 20 && genLimited.status === 'error' && /บ่อยเกินไป/.test(genLimited.message) && genOtherUser.status === 'success');

  let createOkCount = 0;
  for (let i = 0; i < 15; i++) {
    const rc = await api('createTicket', base, 'Urate002');
    if (rc.status === 'success') createOkCount++;
  }
  const createLimited = await api('createTicket', base, 'Urate002');
  ok('createTicket rate limit blocks 16th call per user',
    createOkCount === 15 && createLimited.status === 'error' && /บ่อยเกินไป/.test(createLimited.message));

  // --- Automated Backup (GAS Trigger) ---
  // 1) ต้องปฏิเสธหากยังไม่ได้ตั้ง Script Property BACKUP_DRIVE_FOLDER_ID
  window.__backupFolderId = null;
  const bakMissing = await window.gasRunFn(() => backupDatabaseAuto());
  ok('backupDatabaseAuto requires BACKUP_DRIVE_FOLDER_ID',
    bakMissing.status === 'error' && /BACKUP_DRIVE_FOLDER_ID/.test(bakMissing.message));

  // 2) สำรองทั้ง 7 ตารางลง Drive, ลบไฟล์สำรองเกิน 30 วัน, คงไฟล์สำรองที่ยังไม่หมดอายุและไฟล์ใหม่ไว้
  const backupFolder = 'backup-folder-1';
  const oldBackup = {
    _trashed: false,
    getId: () => 'bak-old-35d',
    getName: () => 'fast-ticket-backup-old.json.gz',
    getDateCreated: () => new Date(Date.now() - 35 * DAY),
    isTrashed() { return this._trashed; },
    setTrashed(v) { this._trashed = !!v; },
  };
  const recentBackup = {
    _trashed: false,
    getId: () => 'bak-fresh-5d',
    getName: () => 'fast-ticket-backup-recent.json.gz',
    getDateCreated: () => new Date(Date.now() - 5 * DAY),
    isTrashed() { return this._trashed; },
    setTrashed(v) { this._trashed = !!v; },
  };
  window.__driveFolderFiles[backupFolder] = [oldBackup, recentBackup];
  window.__backupFolderId = backupFolder;

  const bakOk = await window.gasRunFn(() => backupDatabaseAuto());
  const folderFiles = window.__driveFolderFiles[backupFolder] || [];
  const newestFile = folderFiles.find(f => f !== oldBackup && f !== recentBackup);
  const parsedSnap = newestFile ? JSON.parse(newestFile.getBlob().getDataAsString()) : null;
  const expectedTables = ['EXCISE_OFFICE', 'BRANCH', 'DEPARTMENT', 'ISSUE_CATEGORY', 'USER', 'TICKET', 'REPAIR_HISTORY'];
  const dbUserCount = Number((await window.db.query('SELECT COUNT(*)::int AS n FROM "USER"')).rows[0].n);
  eq('backupDatabaseAuto status & pruned', [bakOk.status, bakOk.pruned, oldBackup.isTrashed(), recentBackup.isTrashed()], ['success', 1, true, false]);
  ok('backupDatabaseAuto file created & valid snapshot',
    /^fast-ticket-backup-.*\.json\.gz$/.test(bakOk.fileName || '') &&
    newestFile && newestFile.isTrashed() === false &&
    parsedSnap && expectedTables.every(tbl => Array.isArray(parsedSnap.tables[tbl])) &&
    parsedSnap.tables.USER.length === dbUserCount &&
    parsedSnap.tables.USER.length >= S.users.length);

  let trigErr = null;
  try { installDatabaseBackupTrigger(); } catch (e) { trigErr = e; }
  ok('installDatabaseBackupTrigger registers without error', trigErr === null);
  window.__backupFolderId = null;
}

window.__testResult = { passes, fails };
export default { passes, fails };
