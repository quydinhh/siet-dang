// Mở app thật (index.html của siet-dang) trong trình duyệt, nối với máy chủ chạy trên máy, dữ liệu giả.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { chromium } from 'playwright';
import { app, call, end, reset, sent, sql, today } from './local.mjs';
const ROOT = new URL('..', import.meta.url), APP = readFileSync(new URL('index.html', ROOT), 'utf8');
// Bản app trước khi máy chủ đổi lần gần nhất: điện thoại chưa mở lại vẫn chạy bản này.
const OLD_APP = () => execFileSync('git', ['show', '0eafa50:index.html'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e7 });
const HOME = 'https://quydinhh.github.io/siet-dang/';
let browser; before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM }); }); after(async () => { await browser.close(); await end(); }); // Đóng các máy của bài thử trước, vì máy còn mở vẫn tự đồng bộ.
beforeEach(async () => { await Promise.all(browser.contexts().map((c) => c.close())); await reset(); });
const day = (n) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
const doc = async (k) => JSON.parse((await sql('SELECT data FROM app_doc WHERE key = $1', [k]))[0]?.data ?? 'null');

// Mọi hàm của app nằm trong một khối riêng, nên mở thêm một cửa nhỏ để bài thử gọi được.
function page(h) { const i = h.lastIndexOf('}\n</script>'); assert.ok(i > 0); return h.slice(0, i) + ';window.T={get go(){return go},flush,addSched,saveWorkout,actSheet,editMeasure,setHabit,saveCyc,get D(){return D},get logI(){return logI},get stack(){return stack},get syncing(){return syncing}};\n' + h.slice(i); }
async function open(who, { html = APP, net = {} } = {}) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', timezoneId: 'Asia/Ho_Chi_Minh' });
  const p = await c.newPage(); p.errors = []; p.reqs = []; p.net = net; p.on('pageerror', (e) => p.errors.push(e.message));
  await p.route('**/*', async (r) => {
    const q = r.request(), u = new URL(q.url());
    if (u.href.startsWith(HOME)) return u.href === HOME ? r.fulfill({ body: page(html), contentType: 'text/html' }) : r.abort();
    if (!u.host.endsWith('.aws.neon.tech')) return r.abort();
    p.reqs.push([q.method(), u.pathname, q.postDataJSON()]);
    if (net.off) return r.abort();
    if (net.fail) return r.fulfill({ status: net.fail, json: { error: 'x' }, headers: { 'access-control-allow-origin': '*' } });
    if (net.slow?.[u.pathname]) await new Promise((r) => setTimeout(r, net.slow[u.pathname]));
    const a = await app.fetch(new Request(u.href, { method: q.method(), headers: q.headers(), body: q.postDataBuffer() ?? undefined }));
    if (net.lost && q.method() !== 'GET') { net.lost = false; return r.abort(); }
    return r.fulfill({ status: a.status, headers: Object.fromEntries(a.headers), body: Buffer.from(await a.arrayBuffer()) });
  });
  await p.goto(HOME); await p.locator('.login input').fill(who === 'pt' ? 'pt-test-0001' : 'hv-test-0002'); await p.locator('#lbtn').click();
  await p.locator('[data-tab="today"]').waitFor(); await synced(p);
  return p;
}
const out = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('sd2:out') || '[]'));
const local = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('sd2:db')));
async function synced(p) { for (let i = 0; i < 100; i++) { await p.waitForTimeout(60); if (!(await p.evaluate(() => T.syncing)) && !(await out(p)).length && (await local(p))?.workouts) return; } throw new Error('not synced: ' + JSON.stringify(await out(p))); }
const pull = async (p) => { await p.evaluate(() => T.flush()); await synced(p); };
async function book(p, note, n = 1) {
  await p.evaluate(() => T.addSched('gym')); await p.locator('#s_date').fill(day(n)); await p.locator('#s_note').fill(note); await p.locator('#fs .btn').click(); await p.waitForTimeout(250);
}
// Ghi một hiệp như người tập: sửa số rồi chạm cảm giác (1 Dễ, 2 Vừa, 3 Nặng, 4 Đau). Thanh dưới bỏ qua lần chạm trong 0,7 giây sau lần trước.
async function openLog(p) { await p.locator('.bar [data-tab="train"]').click(); await p.locator('.cta[data-log]').click(); await p.locator('#skg').waitFor(); }
async function logSet(p, kg, reps, feel = 2) { await p.waitForTimeout(750); await p.locator('#skg').fill(kg); await p.locator('#srp').fill(reps); await p.locator(`#dk [data-feel="${feel}"]`).click(); }
const notes = async () => (await doc('sched'))?.list.map((x) => x.note);

test('both sides plan at the same time: the second one is told and nothing disappears', async () => {
  const pt = await open('pt'), hv = await open('hv');
  await book(pt, 'đầu tiên'); await synced(pt); await pull(hv);
  await book(pt, 'của PT', 2); await synced(pt);
  await book(hv, 'của học viên', 3); await hv.getByText('vừa được sửa ở máy khác').waitFor(); await synced(hv);
  assert.deepEqual(await notes(), ['đầu tiên', 'của PT']);
  assert.deepEqual((await local(hv)).sched.list.map((x) => x.note), ['đầu tiên', 'của PT']);
  await book(hv, 'của học viên', 3); await synced(hv);
  assert.deepEqual(await notes(), ['đầu tiên', 'của PT', 'của học viên']);
  assert.deepEqual([...pt.errors, ...hv.errors], []);
});

test('one person editing quickly, without network, and with a lost answer', async () => {
  const net = {}, pt = await open('pt', { net });
  for (let i = 1; i <= 5; i++) await book(pt, 'nhanh ' + i, i);
  await synced(pt); assert.equal((await notes()).length, 5);
  net.off = true; await book(pt, 'tắt mạng 1', 6); await book(pt, 'tắt mạng 2', 7); await pt.waitForTimeout(300);
  assert.equal((await notes()).length, 5); await pt.reload(); await pt.waitForTimeout(300); net.off = false; await pull(pt);
  assert.deepEqual((await notes()).slice(5), ['tắt mạng 1', 'tắt mạng 2']);
  net.lost = true; await book(pt, 'mất câu trả lời', 8); await pt.waitForTimeout(400); await book(pt, 'ngay sau đó', 9); await pull(pt);
  assert.deepEqual((await notes()).slice(7), ['mất câu trả lời', 'ngay sau đó']); assert.deepEqual(pt.errors, []);
});

test('profile: a field changed elsewhere while the form was open is kept', async () => {
  await call('pt', 'PUT', '/api/doc/profile', { data: { name: 'Test', height: '160', goal: 'cũ' } });
  const pt = await open('pt'); await pt.locator('[data-tab="me"]').click(); await pt.locator('#pfedit').click();
  await pt.locator('#p_goal').waitFor({ timeout: 3000 });
  await call('pt', 'PUT', '/api/doc/profile', { data: { name: 'Test', height: '163', goal: 'cũ' } }); await pt.evaluate(() => T.flush()); await pt.waitForTimeout(400);
  await pt.locator('#p_goal').fill('mới'); await pt.locator('#fp button.btn').click(); await synced(pt);
  const d = await doc('profile'); assert.equal(d.goal, 'mới'); assert.equal(d.height, '163');
});

test('everything recorded in the app comes back with the same values', async () => {
  const items = ['ht', 'rdl', 'kb'].map((ex) => ({ ex, sets: 3, reps: '12–15', rest: 60 }));
  await call('pt', 'PUT', '/api/doc/program', { data: { A: { name: 'Mông', cardio: 'Đi bộ 15 phút', items } } });
  await call('pt', 'PUT', '/api/doc/cycle', { data: { on: true, start: day(-1), mode: 'r10', note: '' } });
  const hv = await open('hv'); hv.reqs.length = 0;
  await openLog(hv); await logSet(hv, '12,5', '13'); await logSet(hv, '12,5', '13', 4); await hv.waitForTimeout(750); await hv.getByRole('button', { name: 'Gối' }).click();
  await hv.evaluate(() => { T.D.note = 'ghi chú "có ngoặc" & <b>'; T.D.cardio = true; T.saveWorkout('A', 47); });
  await hv.evaluate(() => T.editMeasure()); await hv.locator('#mweight').fill('54,3'); await hv.locator('#mwaist').fill('70,5'); await hv.locator('#fm .btn').click(); await hv.waitForTimeout(250);
  await hv.evaluate(() => T.actSheet()); await hv.locator('[data-at="run"]').click(); await hv.locator('#a_min').fill('32'); await hv.locator('#a_dist').fill('4,25'); await hv.locator('#a_hr').fill('151'); await hv.locator('#a_note').fill('quanh hồ'); await hv.locator('#fa button.btn').click();
  await hv.evaluate(() => T.setHabit(new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10), { stretch: true })); await hv.waitForTimeout(900); await synced(hv);
  const s = (await call('hv', 'GET', '/api/state')).j, posts = hv.reqs.filter((r) => r[0] === 'POST' && r[1] !== '/api/live');
  assert.deepEqual(posts.map((r) => r[1].slice(5)).sort(), ['activities', 'habits', 'measures', 'workouts']);
  for (const [, path, body] of posts) {
    const k = path.slice(5), got = k === 'habits' ? { date: body.date, ...s.habits[body.date] } : s[k].find((x) => x.id === body.id);
    assert.deepEqual(Object.fromEntries(Object.keys(body).map((f) => [f, got[f]])), body, k);
  }
  const w = s.workouts[0]; assert.equal(w.per, true); assert.equal(w.red, 10); assert.deepEqual(w.entries[0].sets, [{ kg: 12.5, reps: 13, f: 2 }, { kg: 12.5, reps: 13, f: 4, dau: 'Gối' }]);
  assert.ok(hv.reqs.some((r) => r[1] === '/api/live')); assert.deepEqual(hv.errors, []);
});

test('a session saved while its last set is still on the way is not left open, so nobody is reminded about it', async () => {
  await call('pt', 'PUT', '/api/doc/program', { data: { A: { name: 'Mông', cardio: '', items: [{ ex: 'ht', sets: 3, reps: '12–15', rest: 60 }] } } });
  const net = { slow: { '/api/live': 700 } }, hv = await open('hv', { net });
  await openLog(hv); await logSet(hv, '20', '12');
  await hv.evaluate(() => T.saveWorkout('A', 30)); await synced(hv); await hv.waitForTimeout(2000);
  assert.equal((await call('hv', 'GET', '/api/state')).j.workouts.length, 1); assert.equal(await doc('live_hv'), null); assert.deepEqual(hv.errors, []);
});

test('a swipe back is one step: out of a sub-page, out of a sheet, never into a session that was saved', async () => {
  await call('pt', 'PUT', '/api/doc/program', { data: { A: { name: 'Mông', cardio: '', items: [{ ex: 'ht', sets: 3, reps: '12–15', rest: 60 }] } } });
  const p = await open('hv'), tab = (t) => p.locator(`.bar [data-tab="${t}"]`).click();
  const at = async (name) => { await p.waitForTimeout(250); assert.equal(await p.evaluate(() => [document.querySelector('.bar [aria-current]')?.dataset.tab, ...T.stack.map((x) => x.name), ...(document.querySelector('#sheet').classList.contains('on') ? ['sheet'] : [])].join('/')), name); };
  const swipe = async (name) => { await p.evaluate(() => history.back()); await at(name); };
  await tab('train'); await p.locator('[data-go="warm"]').first().click(); await at('train/warm'); await swipe('train'); await swipe('today');
  await tab('train'); await p.locator('[data-go="warm"]').first().click(); await p.locator('[data-back]').click(); await at('train'); await swipe('today');
  await p.locator('#slist').first().click(); await at('today/sheet'); await swipe('today');
  await p.locator('#slist').first().click(); await at('today/sheet'); await p.locator('#shx').click(); await at('today');
  await openLog(p); await at('train/log'); await swipe('train');
  await p.locator('.cta[data-log]').click(); await logSet(p, '20', '10'); await p.waitForTimeout(750); await p.locator('[data-fin]').click(); await at('train/log/sheet'); await swipe('train/log');
  await p.evaluate(() => T.saveWorkout('A', 45)); await synced(p); await at('today'); await swipe('train');
  await tab('train'); await p.locator('[data-go="warm"]').first().click(); await at('train/warm'); await p.reload(); await at('train/warm'); await swipe('train');
  assert.deepEqual(p.errors, []);
});

test('an exercise can be changed in the middle of a session, for good or for today only', async () => {
  const items = ['gs', 'abd', 'dbr'].map((ex) => ({ ex, sets: 2, reps: '12–15', rest: 60 })), at = (p) => p.locator('.lname').innerText();
  await call('pt', 'PUT', '/api/doc/program', { data: { A: { name: 'Khác', cardio: '', au: today, items: [{ ex: 'abd', sets: 3, reps: '15', rest: 60 }] }, C: { name: 'Toàn thân', cardio: '', items } } });
  const p = await open('pt'), swap = async (id, mine) => { await p.locator('[data-swnow]').click(); await p.locator(`#sheet [data-to="${id}"]`).click(); if (mine != null) await p.locator(`#sheet [data-mine="${mine}"]`).click(); };
  await p.locator('.bar [data-tab="train"]').click(); await p.locator('[data-sel="C"]').click(); await p.locator('[data-lift="1"]').click(); await p.locator('#skg').waitFor();
  // Đổi hẳn sau một hiệp: hiệp đó vẫn thuộc bài cũ, giáo án đổi ở mọi buổi có bài này.
  await logSet(p, '20', '15'); await swap('kb', 0); await p.locator('#sheet [data-ok="1"]').click(); assert.match(await at(p), /Đá chân sau với cáp/i);
  await p.waitForTimeout(900); await synced(p); let g = await doc('program');
  assert.deepEqual([g.A.items[0].ex, g.C.items.map((i) => i.ex), g.C.items[1].sw.from.ex, g.C.items[1].sets], ['kb', ['gs', 'kb', 'dbr'], 'abd', 2]);
  await logSet(p, '5', '15'); await logSet(p, '5', '14', 3);
  // Chỉ đổi hôm nay: các hiệp vừa ghi thuộc bài mới, giáo án giữ nguyên, tắt app mở lại vẫn còn.
  await p.waitForTimeout(750); await p.locator('#dk [data-lift="2"]').click(); await logSet(p, '7', '12'); await swap('row', 1); await p.locator('#sheet [data-ok=""]').click(); assert.match(await at(p), /Kéo cáp ngồi/i);
  await p.reload(); await p.locator('#skg').waitFor(); await p.locator('.strip [data-lift="2"]').click(); assert.match(await at(p), /Kéo cáp ngồi/i); await logSet(p, '7', '11');
  await p.evaluate(() => T.saveWorkout('C', 40)); await p.waitForTimeout(900); await synced(p);
  const w = (await call('pt', 'GET', '/api/state')).j.workouts[0]; g = await doc('program');
  assert.deepEqual(w.entries, [{ ex: 'abd', sets: [{ kg: 20, reps: 15, f: 2 }] }, { ex: 'kb', sets: [{ kg: 5, reps: 15, f: 2 }, { kg: 5, reps: 14, f: 3 }] }, { ex: 'row', sets: [{ kg: 7, reps: 12, f: 2 }, { kg: 7, reps: 11, f: 2 }] }]);
  assert.deepEqual(g.C.items.map((i) => i.ex), ['gs', 'kb', 'dbr']); assert.deepEqual(p.errors, []);
  // Học viên không có nút đổi bài.
  const hv = await open('hv'); await openLog(hv); assert.equal(await hv.locator('[data-swnow]').count(), 0); assert.deepEqual(hv.errors, []);
});

test('sets saved under the wrong exercise move to the right one with the same numbers', async () => {
  await call('pt', 'PUT', '/api/doc/program', { data: { C: { name: 'Toàn thân', cardio: '', items: ['gs', 'abd'].map((ex) => ({ ex, sets: 3, reps: '12–15', rest: 60 })) } } });
  const sets = [{ kg: 5, reps: 15, f: 2 }, { kg: 7.5, reps: 12, f: 4, dau: 'Gối' }], ai = { pub: true, r: { diem: 8 } };
  await call('pt', 'POST', '/api/workouts', { id: 'w-1', date: today, day: 'C', withPt: true, dur: 50, note: 'ghi chú', cardio: true, warm: true, per: true, red: 10, ai, entries: [{ ex: 'gs', sets }, { ex: 'abd', sets }] });
  const p = await open('pt'), saved = async () => (await call('pt', 'GET', '/api/state')).j, was = (await saved()).workouts[0], ex = async () => { await p.waitForTimeout(900); await synced(p); const s = await saved(); return [...s.workouts[0].entries.map((e) => e.ex), ...s.program.C.items.map((i) => i.ex)]; };
  await p.locator('.cta[data-wo]').click(); const fix = async (ok) => { await p.locator('[data-wex="1"]').click(); await p.locator('#sheet [data-to="kb"]').click(); await p.locator(`#sheet [data-ok="${ok}"]`).click(); };
  await fix(''); assert.deepEqual(await ex(), ['gs', 'kb', 'gs', 'abd']); assert.deepEqual((await saved()).workouts[0], { ...was, entries: [{ ex: 'gs', sets }, { ex: 'kb', sets }] });
  await p.locator('#toast button').click(); assert.deepEqual(await ex(), ['gs', 'abd', 'gs', 'abd']);
  await fix('1'); assert.deepEqual(await ex(), ['gs', 'kb', 'gs', 'kb']);
  await p.locator('#toast button').click(); assert.deepEqual(await ex(), ['gs', 'abd', 'gs', 'abd']); assert.deepEqual((await saved()).workouts[0], was); assert.deepEqual(p.errors, []);
});

test('an exercise the PT dropped leaves the plan and every list, and past sessions keep it', async () => {
  const items = (l) => l.map((ex) => ({ ex, sets: 4, reps: '12–15', rest: 60 })), plan = async (k) => (await doc('program'))[k].items.map((i) => i.ex);
  await call('pt', 'PUT', '/api/doc/program', { data: { A: { name: 'Mông', cardio: '', au: today, items: items(['ht', 'pt']) }, C: { name: 'Toàn thân', cardio: '', items: items(['gs', 'pt', 'kb']) } } });
  await call('pt', 'PUT', '/api/doc/aiweek', { data: { at: today, pub: false, r: { ket_luan: 'x', de_xuat: ['pt', 'be'].map((sang) => ({ loai: 'bai', ma: 'ht', sang, ly_do: 'x', khuyen: 'nen', vi_sao: 'x', nguon: ['own'] })) } } });
  await call('pt', 'POST', '/api/workouts', { id: 'w-1', date: today, day: 'C', withPt: true, dur: 50, entries: [{ ex: 'pt', sets: [{ kg: 5, reps: 15, f: 2 }] }] });
  // Học viên mở trước: giáo án chưa đổi, chỉ PT mới sửa được giáo án.
  const hv = await open('hv'); assert.deepEqual(await plan('A'), ['ht', 'pt']); assert.deepEqual(hv.errors, []);
  const p = await open('pt'); await p.waitForTimeout(900); await synced(p);
  assert.deepEqual([await plan('A'), await plan('C')], [['ht', 'kb'], ['gs', 'be', 'kb']]); assert.equal((await doc('program')).A.items[1].sets, 4);
  assert.deepEqual(p.reqs.filter((r) => r[0] === 'PUT').map((r) => r[1]), ['/api/doc/program'], 'saved once');
  await p.locator('.cta[data-wo]').click(); assert.match(await p.locator('[data-wex="0"]').innerText(), /Kéo cáp qua háng/);
  await p.locator('[data-wex="0"]').click(); assert.equal(await p.locator('#sheet [data-to="kb"]').count(), 1); assert.equal(await p.locator('#swx option[value="pt"]').count(), 0); await p.locator('#shx').click();
  await p.evaluate(() => T.go('lib')); assert.equal(await p.locator('[data-add]').count(), 25); assert.equal(await p.locator('[data-add="pt"]').count(), 0);
  await p.evaluate(() => T.go('swap')); assert.match(await p.locator('#view').innerText(), /Thay cho kéo cáp qua háng/); assert.equal(await p.locator('[data-sw="un"]').count(), 0);
  await p.evaluate(() => T.go('ai')); assert.equal(await p.locator('[data-dx="ap"]').count(), 1); assert.deepEqual(p.errors, []);
});

test('a session in progress keeps the dropped exercise until it is saved', async () => {
  await call('pt', 'PUT', '/api/doc/program', { data: { A: { name: 'Mông', cardio: '', items: ['ht', 'abd'].map((ex) => ({ ex, sets: 2, reps: '12–15', rest: 60 })) } } });
  const p = await open('pt'), plan = async () => (await doc('program')).A.items.map((i) => i.ex); await openLog(p); await logSet(p, '20', '12');
  const g = await doc('program'); g.A.items[1].ex = 'pt'; await call('pt', 'PUT', '/api/doc/program', { data: g }); await pull(p); await p.waitForTimeout(900); await synced(p); assert.deepEqual(await plan(), ['ht', 'pt']);
  await p.evaluate(() => T.saveWorkout('A', 45)); await synced(p); await p.waitForTimeout(900); await synced(p); assert.deepEqual(await plan(), ['ht', 'kb']); assert.deepEqual(p.errors, []);
});

test('server trouble: the change waits and the app does not hammer the server', async () => {
  const net = {}, pt = await open('pt', { net }); net.fail = 503; pt.reqs.length = 0;
  await book(pt, 'chờ'); await pt.waitForTimeout(4000);
  assert.ok(pt.reqs.length <= 2, `${pt.reqs.length} requests in 4 s`); assert.equal((await out(pt)).length, 1);
  net.fail = 0; await pull(pt); assert.deepEqual(await notes(), ['chờ']);
});

test('an app that was not updated yet keeps working with this server', async () => {
  const pt = await open('pt', { html: OLD_APP() }), hv = await open('hv');
  await book(pt, 'app cũ'); await synced(pt); await pull(hv); await book(hv, 'app mới', 2); await synced(hv); await pull(pt); await book(pt, 'app cũ lần hai', 3); await synced(pt);
  assert.deepEqual(await notes(), ['app cũ', 'app mới', 'app cũ lần hai']); assert.deepEqual([...pt.errors, ...hv.errors], []);
});

const header = (p) => p.locator('#hsub').innerText();
const measure = async (p, v) => { await p.evaluate(() => T.editMeasure()); for (const [k, x] of Object.entries(v)) await p.locator('#m' + k).fill(x); await p.locator('#fm .btn').click(); };
const logIn = async (p, code) => { await p.locator('.login input').fill(code); await p.locator('#lbtn').click(); await p.locator('#app').waitFor({ state: 'visible' }); };

test('measurement form: a day that has not come is refused, one decimal is what gets sent', async () => {
  const hv = await open('hv'); hv.reqs.length = 0;
  await measure(hv, { date: day(1), weight: '54' }); await hv.getByText('Ngày đo chưa tới').waitFor(); assert.equal(hv.reqs.length, 0);
  await hv.locator('#mdate').fill(today); await hv.locator('#mweight').fill('29,9'); await hv.locator('#fm .btn').click(); await hv.getByText('Xem lại cân nặng').waitFor(); assert.equal(hv.reqs.length, 0);
  await hv.locator('#mweight').fill('54,35'); await hv.locator('#fm .btn').click(); await synced(hv);
  assert.equal(hv.reqs.find((r) => r[0] === 'POST')[2].weight, 54.4); assert.equal((await call('pt', 'GET', '/api/state')).j.measures[0].weight, 54.4); assert.deepEqual(hv.errors, []);
});

test('too many requests or a timeout: the change waits instead of being dropped', async () => {
  const net = {}, hv = await open('hv', { net });
  for (const [i, code] of [429, 408].entries()) { net.fail = code; await measure(hv, { weight: String(54 + i) }); await hv.waitForTimeout(300); assert.equal((await out(hv)).length, 1, String(code)); net.fail = 0; await pull(hv); }
  assert.deepEqual((await call('pt', 'GET', '/api/state')).j.measures.map((m) => m.weight).sort(), [54, 55]);
});

test('the code is refused: what was not sent waits for the same code, never for another one', async () => {
  await call('pt', 'PUT', '/api/doc/program', { data: { A: { name: 'Mông', items: [{ ex: 'ht', sets: 3, reps: '12', rest: 60 }] } } });
  const net = {}, hv = await open('hv', { net }); net.off = true;
  await measure(hv, { weight: '54' }); await openLog(hv); await hv.locator('#skg').fill('20'); await hv.waitForTimeout(200);
  await hv.evaluate(() => T.setHabit(new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10), { stretch: true })); // còn trong 0,7 giây chờ của app
  net.off = false; net.fail = 401; await hv.evaluate(() => T.flush()); await hv.getByText('Còn 2 thay đổi chưa gửi').waitFor();
  assert.equal(await hv.evaluate(() => localStorage.getItem('sd2:db')), null); net.fail = 0; hv.reqs.length = 0; await hv.waitForTimeout(900);
  await logIn(hv, 'pt-test-0001'); await synced(hv); assert.ok(hv.reqs.every((r) => r[0] === 'GET' || r[1] === '/api/push/sub'), JSON.stringify(hv.reqs)); assert.equal((await sql('SELECT count(*) n FROM measure'))[0].n, '0');
  await hv.locator('[data-tab="me"]').click(); await hv.locator('#logout').click(); await logIn(hv, 'hv-test-0002'); await synced(hv);
  const s = (await call('pt', 'GET', '/api/state')).j; assert.equal(s.measures[0].weight, 54); assert.equal(s.habits[today].stretch, true); assert.equal(await hv.evaluate(() => T.D.sets['A:0'][0].kg), '20');
  assert.equal(await hv.evaluate(() => localStorage.getItem('sd2:held')), '{}'); assert.deepEqual(hv.errors, []);
});

test('storage is full: photos stop first, everything else still survives a restart, and the app says so', async () => {
  const net = {}, hv = await open('hv', { net }), junk = (left) => hv.evaluate((left) => { localStorage.removeItem('junk'); let n = 0, lo = 0, hi = 6e6; while (hi - lo > 100) { n = (lo + hi) >> 1; try { localStorage.setItem('junk', 'x'.repeat(n)); lo = n; } catch { hi = n; } } localStorage.setItem('junk', 'x'.repeat(Math.max(0, lo - left))); }, left);
  const jpg = Buffer.from(await hv.evaluate(async () => { const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d'); for (let i = 0; i < 4000; i++) { x.fillStyle = `hsl(${Math.random() * 360} 80% 50%)`; x.fillRect(Math.random() * 600, Math.random() * 600, 20, 20); } return c.toDataURL('image/jpeg').split(',')[1]; }), 'base64');
  const run = async (min) => { await hv.evaluate(() => T.actSheet()); await hv.locator('#a_min').fill(min); await hv.locator('#a_shot').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: jpg }); await hv.locator('#a_prev').waitFor(); await hv.locator('#fa button.btn').click(); };
  net.off = true; await pull(hv).catch(() => {}); await junk(100000);
  await run('30'); await hv.getByText('chưa nhận thêm ảnh').waitFor(); assert.equal((await out(hv)).length, 0); await hv.locator('#fa button.btn').click(); await hv.waitForTimeout(300);
  assert.deepEqual((await out(hv)).map((o) => o.p), ['/api/activities']); assert.equal((await local(hv)).photos.length, 0);
  await junk(20); await measure(hv, { weight: '54' }); await hv.locator('#toast', { hasText: 'Đừng đóng app' }).waitFor(); assert.match(await header(hv), /Máy hết chỗ lưu/);
  net.off = false; await pull(hv); assert.doesNotMatch(await header(hv), /hết chỗ/); const s = (await call('pt', 'GET', '/api/state')).j; assert.equal(s.measures[0].weight, 54); assert.equal(s.activities[0].min, 30);
  await junk(20); await run('40'); await hv.waitForTimeout(1200); await hv.evaluate(() => localStorage.removeItem('junk')); await pull(hv); assert.equal((await call('pt', 'GET', '/api/state')).j.photos.length, 1, 'with network a photo is still sent'); assert.deepEqual(hv.errors, []);
});

const show = async (p) => {
  await p.locator('.bar [data-tab="prog"]').click(); await p.locator('[data-go="hist"]').first().click(); await p.locator('[data-wo="w1"]').first().click(); await p.locator('[data-aipub="w1"]').click();
  await p.evaluate(() => T.actSheet('a1')); await p.locator('#a_pub').click(); await p.waitForTimeout(250); assert.deepEqual((await out(p)).map((o) => o.p), ['/api/workouts/w1/ai', '/api/activities/a1/ai']);
};
test('the coach comments from an old copy: newer numbers stay, a removed session stays removed', async () => {
  await call('hv', 'POST', '/api/workouts', { id: 'w1', date: today, day: 'A', entries: [{ ex: 'ht', sets: [{ kg: 20, reps: 12 }] }], dur: 40 });
  await call('pt', 'PUT', '/api/workouts/w1/ai', { ai: { at: '2026-12-24T01:02:03.000Z', pub: false, r: { nhan_xet: 'tốt' } } });
  await call('hv', 'POST', '/api/activities', { id: 'a1', date: today, type: 'run', min: 30, dist: 4 }); await call('pt', 'PUT', '/api/activities/a1/ai', { ai: { at: '2026-12-24T01:02:03.000Z', pub: false, r: { nhan_xet: 'đều' } } });
  const net = {}, pt = await open('pt', { net }); net.off = true;
  await call('hv', 'POST', '/api/workouts', { id: 'w1', date: today, day: 'A', entries: [{ ex: 'ht', sets: [{ kg: 25, reps: 12 }] }], dur: 65, edit: true }); await call('hv', 'POST', '/api/activities', { id: 'a1', date: today, type: 'run', min: 45, dist: 6, edit: true }); sent();
  await show(pt); net.off = false; await pull(pt);
  const s = (await call('hv', 'GET', '/api/state')).j; assert.equal(s.workouts[0].dur, 65); assert.equal(s.workouts[0].entries[0].sets[0].kg, 25); assert.equal(s.workouts[0].ai.pub, true); assert.equal(s.activities[0].min, 45); assert.equal(s.activities[0].ai.pub, true);
  net.off = true; await call('hv', 'DELETE', '/api/workouts/w1'); await call('hv', 'DELETE', '/api/activities/a1'); await show(pt); net.off = false; await pull(pt);
  const l = await local(pt); assert.equal(l.workouts.length, 0); assert.equal(l.activities.length, 0); assert.deepEqual(pt.errors, []);
  assert.deepEqual(await sql('SELECT (SELECT count(*) FROM workout) w, (SELECT count(*) FROM activity) a'), [{ w: '0', a: '0' }]);
});

test('the copy is made by the server and holds what the app no longer keeps', async () => {
  await sql(`INSERT INTO workout (id, date, day, data, by_role) SELECT 'w' || g, current_date - g, 'A', '{"entries":[{"ex":"ht","sets":[{"kg":20,"reps":12}]}],"note":"dài","dur":50}', 'hv' FROM generate_series(1, 200) g`);
  const net = {}, pt = await open('pt', { net }); await pt.locator('[data-tab="me"]').click(); net.off = true; await pt.locator('#dlall').click(); await pt.getByText('Cần có mạng').waitFor(); net.off = false; await pull(pt);
  const [d] = await Promise.all([pt.waitForEvent('download'), pt.locator('#dlall').click()]); const x = JSON.parse(readFileSync(await d.path(), 'utf8'));
  assert.match(d.suggestedFilename(), /^coach-20\d\d-\d\d-\d\d\.json$/); assert.equal(x.app, 'siet-dang'); assert.equal(x.version, 2); assert.equal(x.tables.workout.length, 200); assert.deepEqual(pt.errors, []);
});

test('the plan changes on another phone during a session: recorded sets stay with their own exercise', async () => {
  const items = (l) => l.map((ex) => ({ ex, sets: 2, reps: '12–15', rest: 60 })), put = (l) => call('pt', 'PUT', '/api/doc/program', { data: { A: { name: 'Mông', cardio: '', items: items(l) } } });
  await put(['pt', 'gs', 'row']); const hv = await open('hv'); await openLog(hv); await logSet(hv, '20', '12');
  // PT mở app thì bài đã bỏ được thay ngay, học viên đang ghi dở nhận giáo án mới.
  const p = await open('pt'); await p.waitForTimeout(900); await synced(p); await pull(hv); assert.match(await hv.locator('.lname').innerText(), /Đá chân sau với cáp/i);
  await logSet(hv, '5', '15'); await put(['kb', 'row']); await pull(hv);
  await hv.evaluate(() => T.saveWorkout('A', 45)); await synced(hv);
  assert.deepEqual((await call('pt', 'GET', '/api/state')).j.workouts[0].entries, [{ ex: 'pt', sets: [{ kg: 20, reps: 12, f: 2 }] }, { ex: 'kb', sets: [{ kg: 5, reps: 15, f: 2 }] }]); assert.deepEqual([...hv.errors, ...p.errors], []);
});

const PLAN = () => ({ A: { name: 'Mông lưng', cardio: '', items: ['ht', 'rdl', 'lat', 'row', 'plank'] }, B: { name: 'Chân bụng', cardio: '', items: ['lp', 'abd', 'lc', 'bug'] }, C: { name: 'Toàn thân', cardio: '', items: ['gs', 'dbr', 'dsp', 'lgr'] } });
const setPlan = async (P) => { for (const d of Object.values(P)) d.items = d.items.map((ex) => ({ ex, sets: 3, reps: '12–15', rest: 60 })); await call('pt', 'PUT', '/api/doc/program', { data: P }); };
const planOf = async () => Object.fromEntries(Object.entries(await doc('program')).map(([d, x]) => [d, x.items.map((i) => i.ex)]));
const settle = async (p) => { await p.waitForTimeout(900); await synced(p); };

test('chest and triceps are placed by the app once: two pushing days, before the closing core work, and never again after an undo', async () => {
  await setPlan(PLAN()); const hv = await open('hv'); assert.deepEqual((await planOf()).A, ['ht', 'rdl', 'lat', 'row', 'plank'], 'only the PT changes the plan');
  const p = await open('pt'); await settle(p);
  // Buổi C đã có đẩy vai nên hai bài đẩy ngực nằm ở A và B, kéo cáp tay sau ở C.
  const want = { A: ['ht', 'rdl', 'lat', 'row', 'pu', 'plank'], B: ['lp', 'abd', 'lc', 'dbp', 'bug'], C: ['gs', 'dbr', 'dsp', 'tp', 'lgr'] };
  assert.deepEqual(await planOf(), want); assert.equal((await doc('program')).B.items[3].sets, 2);
  assert.match(await p.locator('#view').innerText(), /App vừa xếp thêm 3 bài/); await pull(hv); await hv.locator('[data-tab="plan"]').click(); assert.match(await hv.locator('#view').innerText(), /Hít đất tay trên ghế/); assert.doesNotMatch(await hv.locator('#view').innerText(), /Theo dõi từng bài/);
  await p.reload(); await p.locator('[data-tab="today"]').waitFor(); await settle(p); assert.deepEqual(await planOf(), want);
  await p.evaluate(() => T.go('swap')); await p.locator('[data-sw="unnew"]').click(); await settle(p); const old = PLAN(); assert.deepEqual(await planOf(), { A: old.A.items, B: old.B.items, C: old.C.items });
  await p.reload(); await p.locator('[data-tab="today"]').waitFor(); await settle(p); assert.deepEqual((await planOf()).B, old.B.items); assert.deepEqual([...p.errors, ...hv.errors], []);
});

test('a painful shoulder keeps pushing exercises out, and a one-day plan gets one pushing exercise', async () => {
  await setPlan(PLAN()); await call('pt', 'POST', '/api/workouts', { id: 'w-1', date: day(-10), day: 'C', withPt: true, dur: 50, entries: [{ ex: 'dsp', sets: [{ kg: 3, reps: 8, f: 4, dau: 'Vai' }] }] });
  let p = await open('pt'); await settle(p); assert.deepEqual(Object.values(await planOf()).flat().filter((x) => ['dbp', 'pu', 'pf', 'tp'].includes(x)), ['tp']); assert.deepEqual(p.errors, []);
  await p.context().close(); await reset(); await setPlan({ A: PLAN().A }); p = await open('pt'); await settle(p); assert.deepEqual(await planOf(), { A: ['ht', 'rdl', 'lat', 'row', 'dbp', 'tp', 'plank'] });
});

test('the PT places exercises while the trainee is recording: sets follow their exercise', async () => {
  await setPlan({ A: PLAN().A }); const hv = await open('hv'); await openLog(hv); await logSet(hv, '10', '12');
  await hv.locator('.strip [data-lift="4"]').click(); await hv.waitForTimeout(750); await hv.locator('#srp').fill('25'); await hv.locator('#dk [data-feel="2"]').click();
  const p = await open('pt'); await settle(p); await pull(hv);
  assert.deepEqual(await hv.evaluate(() => [T.D.sets['A:0'].filter((s) => s.done).length, T.D.sets['A:6'].filter((s) => s.done).length, (T.D.sets['A:4'] || []).filter((s) => s.done).length, (T.D.old || []).length, T.logI]), [1, 1, 0, 0, 6]);
  await hv.evaluate(() => T.saveWorkout('A', 45)); await synced(hv); const w = (await call('pt', 'GET', '/api/state')).j.workouts[0];
  assert.deepEqual(w.entries.map((e) => [e.ex, e.sets.length]), [['ht', 1], ['plank', 1]]); assert.deepEqual([...p.errors, ...hv.errors], []);
});

test('every exercise says what to do next: change, lower, raise or keep, with the reason', async () => {
  const P = { A: PLAN().A }; await setPlan(P); { const g = await doc('program'); g.A.au = today; await call('pt', 'PUT', '/api/doc/program', { data: g }); }
  const S = (kg, reps, f = 2) => Array.from({ length: 3 }, () => ({ kg, reps, f }));
  for (const [i, e] of [[['ht', S(40, 15)], ['rdl', S(5, 12, 4)], ['lat', S(15, 13)], ['row', S(20, 8, 3)]], [['ht', S(40, 16)], ['rdl', S(5, 12, 4)], ['lat', S(15, 13)], ['row', S(20, 8, 3)]]].entries())
    await call('pt', 'POST', '/api/workouts', { id: 'w-' + i, date: day(-9 + i * 5), day: 'A', withPt: true, dur: 50, entries: e.map(([ex, sets]) => ({ ex, sets })) });
  const p = await open('pt'); await p.locator('.bar [data-tab="plan"]').click();
  assert.deepEqual(await p.locator('.kl .nd').allInnerTexts(), ['Tăng tạ', 'Nên đổi', 'Giữ nguyên', 'Giảm tạ', 'Bài mới']);
  await p.locator('[data-go="swap"]').click(); const t = await p.locator('#view').innerText();
  assert.match(t, /1 nên đổi, 1 giảm, 1 tăng/); assert.match(t, /Đau ở 2 trong 2 buổi/); assert.match(t, /Giảm 1 bài\s+Kéo cáp ngồi/); assert.match(t, /Tăng 1 bài\s+Đẩy hông tựa ghế/); assert.match(t, /Chưa tập 1 bài\s+Plank/); assert.deepEqual(p.errors, []);
});
