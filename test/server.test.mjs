import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { after, beforeEach, test } from 'node:test';
import { call, cron, end, reset, sent, sql, today } from './local.mjs';
beforeEach(reset); after(end);
const day = (n) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
const doc = async (k) => JSON.parse((await sql('SELECT data FROM app_doc WHERE key = $1', [k]))[0]?.data ?? 'null');
const state = async (who = 'pt') => (await call(who, 'GET', '/api/state')).j;
const W = (o = {}) => ({ id: 'w1', date: today, day: 'A', withPt: false, entries: [{ ex: 'ht', sets: [{ kg: 10, reps: 12, f: 2 }] }], note: 'ghi chú', dur: 50, cardio: true, warm: true, ...o });

test('everything the app saves comes back as it was sent', async () => {
  const program = { A: { name: 'Mông', items: [{ ex: 'ht', sets: 3, reps: '12', sw: { x: 1 }, no: 2 }] } };
  for (const [k, data] of Object.entries({ profile: { height: '163' }, program, pkg: { total: 24 }, aiweek: { at: 'x', pub: true }, cycle: { on: true, start: today, mode: 'r10', note: 'nhẹ' } })) assert.equal((await call('pt', 'PUT', '/api/doc/' + k, { data })).s, 200, k);
  await call('hv', 'POST', '/api/workouts', W({ per: true, red: 10 }));
  await call('hv', 'POST', '/api/measures', { id: 'm1', date: today, weight: 54.3, waist: 70, hip: 90, thigh: null, note: '' });
  await call('hv', 'POST', '/api/habits', { date: today, stretch: true });
  await call('hv', 'POST', '/api/activities', { id: 'a1', date: today, type: 'run', min: 30, dist: 4.25, rpe: 2, hr: 150, note: 'x' });
  const s = await state();
  assert.deepEqual(s.program, program); assert.deepEqual(s.cycle, { on: true, start: today, mode: 'r10', note: 'nhẹ' });
  assert.deepEqual(s.workouts, [{ ...W({ per: true, red: 10 }), by: 'hv' }]);
  assert.equal(s.measures[0].weight, 54.3); assert.equal(s.habits[today].stretch, true);
  const { at, ...a } = s.activities[0]; assert.deepEqual(a, { type: 'run', min: 30, dist: 4.25, rpe: 2, note: 'x', hr: 150, id: 'a1', date: today, by: 'hv' });
});

test('two people editing the same item: the second is told, nothing is overwritten', async () => {
  await call('pt', 'PUT', '/api/doc/sched', { data: { list: [] } });
  const pt = await state('pt'), hv = await state('hv');
  assert.match(pt.rev.sched, /^[0-9a-f]{32}$/); assert.equal(pt.rev.sched, hv.rev.sched); assert.equal(pt.rev.pkg, '');
  const mine = { list: [{ id: 's1', date: day(1), time: '18:00', note: '', by: 'pt' }] };
  const first = await call('pt', 'PUT', '/api/doc/sched', { data: mine, rev: pt.rev.sched });
  assert.equal(first.s, 200); assert.equal(first.j.rev, (await state()).rev.sched);
  const late = await call('hv', 'PUT', '/api/doc/sched', { data: { list: [] }, rev: hv.rev.sched });
  assert.equal(late.s, 409); assert.deepEqual(await doc('sched'), mine);
  sent();
  assert.equal((await call('pt', 'PUT', '/api/doc/sched', { data: mine, rev: pt.rev.sched })).s, 200, 'same edit sent again after a lost answer');
  assert.equal(sent(), '', 'and nobody is notified twice');
  assert.equal((await call('pt', 'PUT', '/api/doc/sched', { data: { list: [] }, rev: first.j.rev })).s, 200, 'next edit from the new version');
});

test('an item nobody has saved yet, and apps and schedules that send no version', async () => {
  const two = await Promise.all(['24', '12'].map((total) => call('pt', 'PUT', '/api/doc/pkg', { data: { total }, rev: '' })));
  assert.deepEqual(two.map((x) => x.s).sort(), [200, 409]);
  assert.equal((await call('pt', 'PUT', '/api/doc/pkg', { data: { total: '9' } })).s, 200); assert.equal((await doc('pkg')).total, '9');
  const { rev } = await state(); await sql(`UPDATE app_doc SET data = data || '{"note":"lịch AI"}' WHERE key = 'pkg'`);
  assert.equal((await call('pt', 'PUT', '/api/doc/pkg', { data: { total: '1' }, rev: rev.pkg })).s, 409, 'a write straight to the database is noticed too');
});

test('a forgotten session is reminded twice, a saved or cancelled one never', async () => {
  const old = async (min) => sql(`UPDATE app_doc SET data = jsonb_set(data, '{at}', to_jsonb($1::bigint)) WHERE key = 'live_hv'`, [Date.now() - min * 6e4]);
  await call('hv', 'POST', '/api/live', { day: 'B' }); await call('pt', 'POST', '/api/live', { day: 'A' });
  assert.deepEqual((await cron('live')).j, { ok: true, done: [] });
  await old(24); assert.deepEqual((await cron('live')).j.done, []);
  for (const [min, n] of [[26, 1], [91, 2]]) {
    await old(min);
    assert.deepEqual((await cron('live')).j.done, ['hv']); assert.equal(sent(), 'hv'); assert.equal((await doc('live_hv')).sent, n);
    assert.deepEqual((await cron('live')).j.done, [], 'the next run stays quiet');
  }
  await call('hv', 'POST', '/api/live', { day: 'B' }); assert.equal((await doc('live_hv')).sent, 0, 'a new set starts the count again');
  await old(120); const twice = await Promise.all([cron('live'), cron('live')]);
  assert.equal(twice.flatMap((x) => x.j.done).length, 1, 'the schedule firing twice sends one'); assert.equal(sent(), 'hv');
  await old(45); await call('hv', 'POST', '/api/workouts', W()); sent();
  assert.deepEqual((await cron('live')).j.done, []); assert.equal(await doc('live_hv'), null); assert.equal((await doc('live_pt')).day, 'A');
  await call('pt', 'POST', '/api/live', { off: true }); assert.equal(await doc('live_pt'), null);
  assert.equal((await call('hv', 'POST', '/api/live', { off: true })).s, 200);
});

test('evening reminder: only what the app promises', async () => {
  await call('hv', 'POST', '/api/measures', { id: 'm1', date: day(-3), weight: 54 }); sent();
  assert.deepEqual((await cron('evening')).j.done, [], 'rest day with nothing due');
  await call('hv', 'POST', '/api/workouts', W()); sent();
  assert.deepEqual((await cron('evening')).j.done, ['evening']); assert.equal(sent(), 'hv');
  await reset(); await call('hv', 'POST', '/api/measures', { id: 'm1', date: day(-3), weight: 54 }); await call('hv', 'POST', '/api/workouts', W()); await call('hv', 'POST', '/api/habits', { date: today, stretch: true });
  assert.deepEqual((await cron('evening')).j.done, [], 'trained and stretched');
  await sql('UPDATE measure SET date = $1', [day(-14)]);
  assert.deepEqual((await cron('evening')).j.done, ['evening'], 'two weeks since the last measuring');
  await reset(); await call('hv', 'POST', '/api/measures', { id: 'm1', date: today, weight: 54 });
  await call('pt', 'PUT', '/api/doc/sched', { data: { list: [{ id: 's1', date: today, kind: 'act', act: { type: 'walk', min: 30 } }] } });
  assert.deepEqual((await cron('evening')).j.done, ['evening'], 'given activity not logged');
});

test('who is told about what', async () => {
  const told = async (who, m, p, b) => { sent(); assert.equal((await call(who, m, p, b)).s, 200); return sent(); };
  assert.equal(await told('hv', 'POST', '/api/workouts', W()), 'pt'); assert.equal(await told('hv', 'POST', '/api/workouts', W({ dur: 60 })), '');
  assert.equal(await told('pt', 'POST', '/api/workouts', W({ id: 'w2' })), '');
  assert.equal(await told('pt', 'POST', '/api/workouts', W({ ai: { pub: false, r: {} } })), ''); assert.equal(await told('pt', 'POST', '/api/workouts', W({ ai: { pub: true, r: {} } })), 'hv'); assert.equal(await told('pt', 'POST', '/api/workouts', W({ ai: { pub: true, r: {} } })), '');
  assert.equal(await told('hv', 'POST', '/api/measures', { id: 'm1', date: today, weight: 54 }), 'pt'); assert.equal(await told('hv', 'POST', '/api/measures', { id: 'm1', date: today, weight: 55 }), '');
  assert.equal(await told('hv', 'PUT', '/api/doc/cycle', { data: { on: true, start: today, mode: null, note: '' } }), 'pt'); assert.equal(await told('pt', 'PUT', '/api/doc/cycle', { data: { on: true, start: today, mode: 'r10' } }), 'hv');
  assert.equal(await told('pt', 'PUT', '/api/doc/cycle', { data: { on: true, start: today, mode: 'r10', note: 'nhẹ' } }), '', 'only a new level is news');
  assert.equal(await told('hv', 'PUT', '/api/doc/cycle', { data: { on: true, start: day(-1), mode: 'light', note: 'x' } }), ''); assert.deepEqual(await doc('cycle'), { on: true, start: today, mode: 'r10', note: 'nhẹ' }, 'the trainee cannot pick the level');
  assert.equal(await told('hv', 'PUT', '/api/doc/cycle', { data: { on: false, start: today } }), 'pt'); assert.deepEqual(await doc('cycle'), { on: false, start: today }, 'the date stays for the three-month reminder');
  assert.equal(await told('pt', 'PUT', '/api/doc/sched', { data: { list: [{ id: 's1', date: day(1), time: '18:00' }] } }), 'hv');
});

test('what each side may do', async () => {
  for (const k of ['profile', 'program', 'pkg', 'aiweek']) assert.equal((await call('hv', 'PUT', '/api/doc/' + k, { data: {} })).s, 403);
  assert.equal((await call('pt', 'PUT', '/api/doc/live', { data: {} })).s, 404);
  await call('pt', 'POST', '/api/workouts', W({ ai: { pub: false, r: 1 } })); await call('pt', 'PUT', '/api/doc/aiweek', { data: { at: 'x', pub: false } });
  assert.equal((await call('hv', 'POST', '/api/workouts', W())).s, 403); assert.equal((await call('hv', 'DELETE', '/api/workouts/w1')).s, 403);
  const s = await state('hv'); assert.equal(s.workouts[0].ai, undefined); assert.equal(s.aiweek, undefined);
});

test('dates that do not exist', async () => {
  for (const date of ['2026-02-30', '2026-13-01', '2026-1-1', '', null]) for (const p of ['workouts', 'measures', 'activities', 'habits', 'photos']) assert.equal((await call('pt', 'POST', '/api/' + p, { id: 'x', date, type: 'run' })).s, 400, `${p} ${date}`);
  assert.equal((await call('pt', 'POST', '/api/workouts', W({ date: '2028-02-29' }))).s, 200);
  await call('pt', 'PUT', '/api/doc/sched', { data: { list: [{ id: 'a', date: '2026-02-30' }, { id: 'b', date: '2026-02-28' }] } });
  assert.deepEqual((await doc('sched')).list.map((x) => x.id), ['b']);
});

test('ten wrong codes stop that address only, and give an error the app retries', async () => {
  const from = (ip) => ({ 'x-forwarded-for': '9.9.9.9, ' + ip }), get = (who, ip) => call(who, 'GET', '/api/state', null, from(ip));
  for (let i = 0; i < 10; i++) assert.equal((await get('PT-SAI-' + i, '1.1.1.1')).s, 401);
  assert.equal((await get('pt', '1.1.1.1')).s, 503); assert.equal((await get('pt', '2.2.2.2')).s, 200);
  for (let i = 0; i < 20; i++) assert.equal((await call('', 'GET', '/api/state', null, from('3.3.3.3'))).s, 401);
  assert.equal((await get('hv', '3.3.3.3')).s, 200, 'requests without a code are not counted');
  const now = Date.now; Date.now = () => now() + 15 * 6e4 + 1; try { assert.equal((await get('pt', '1.1.1.1')).s, 200); } finally { Date.now = now; }
});

test('public addresses touch no data', async () => {
  const { count } = await import('./local.mjs'); count();
  assert.equal((await call('', 'GET', '/health')).s, 200); assert.equal((await call('', 'GET', '/health/db')).s, 401); assert.equal((await call('', 'POST', '/cron/live', {})).s, 401);
  assert.equal(count(), 0);
});

test('numbers that cannot be real are refused, the ones the form allows are not', async () => {
  const M = async (o) => (await call('hv', 'POST', '/api/measures', { id: 'm1', date: today, ...o })).s;
  for (const o of [{ weight: -5 }, { weight: 55, waist: 9999 }, { weight: 29.9 }, { weight: 200.1 }, { weight: 55, date: '2099-01-01' }, { weight: 55, date: day(3) }]) assert.equal(await M(o), 400, JSON.stringify(o));
  assert.equal((await sql('SELECT count(*) n FROM measure'))[0].n, '0');
  // Máy ở múi giờ khác có thể đã sang ngày mới.
  for (const o of [{ weight: 30 }, { weight: 200 }, { waist: 70 }, { weight: 55, date: day(1) }]) assert.equal(await M(o), 200, JSON.stringify(o));
});

test('an activity whose removal is cut half way is removed whole when the app asks again', async () => {
  await call('hv', 'POST', '/api/activities', { id: 'a1', date: today, type: 'run', min: 30 });
  await call('hv', 'POST', '/api/photos', { id: 'p1', date: today, kind: 'act', ref: 'a1', img: 'data:image/jpeg;base64,AAAA' });
  await sql("CREATE FUNCTION no() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'cut'; END $f$"); await sql('CREATE TRIGGER t BEFORE DELETE ON activity FOR EACH ROW EXECUTE FUNCTION no()');
  try { assert.equal((await call('hv', 'DELETE', '/api/activities/a1')).s, 500); } finally { await sql('DROP TRIGGER t ON activity'); await sql('DROP FUNCTION no()'); }
  assert.equal((await call('hv', 'DELETE', '/api/activities/a1')).s, 200);
  assert.deepEqual(await sql('SELECT (SELECT count(*) FROM meal_photo) p, (SELECT count(*) FROM activity) a'), [{ p: '0', a: '0' }]);
});

test('a comment changes only the comment', async () => {
  const row = async (t) => JSON.parse((await sql(`SELECT data FROM ${t}`))[0].data), ai = (who, p, b) => call(who, 'PUT', `/api/${p}/ai`, b);
  await call('hv', 'POST', '/api/workouts', W()); await call('hv', 'POST', '/api/activities', { id: 'a1', date: today, type: 'run', min: 30, dist: 4 });
  await call('hv', 'POST', '/api/workouts', W({ dur: 65, edit: true })); sent();
  assert.equal((await ai('pt', 'workouts/w1', { ai: { pub: true, r: { x: 1 } } })).s, 200); assert.equal(sent(), 'hv');
  const w = await row('workout'); assert.equal(w.dur, 65); assert.deepEqual(w.ai, { pub: true, r: { x: 1 } }); assert.equal(w.edit, undefined);
  await ai('pt', 'workouts/w1', { ai: { pub: true, r: { x: 2 } } }); assert.equal(sent(), '', 'told once');
  await call('hv', 'POST', '/api/workouts', W({ dur: 70, edit: true })); assert.deepEqual((await row('workout')).ai, { pub: true, r: { x: 2 } }, 'an edit keeps the comment');
  await ai('pt', 'activities/a1', { ai: { pub: false } }); assert.equal(sent(), ''); await ai('pt', 'activities/a1', { ai: { pub: true } }); assert.equal(sent(), 'hv'); assert.equal((await row('activity')).dist, 4);
  assert.equal((await ai('hv', 'workouts/w1', { ai: { pub: true } })).s, 403);
  for (const b of [{}, { ai: 'x' }, { ai: { r: 'x'.repeat(20000) } }]) assert.equal((await ai('pt', 'workouts/w1', b)).s, 400);
});

test('a removed session stays removed', async () => {
  await call('hv', 'POST', '/api/workouts', W()); await call('hv', 'POST', '/api/activities', { id: 'a1', date: today, type: 'run', min: 30 });
  await call('hv', 'DELETE', '/api/workouts/w1'); await call('hv', 'DELETE', '/api/activities/a1'); sent();
  for (const [m, p, b] of [['PUT', 'workouts/w1/ai', { ai: { pub: true } }], ['PUT', 'activities/a1/ai', { ai: { pub: true } }], ['POST', 'workouts', W({ edit: true })], ['POST', 'activities', { id: 'a1', date: today, type: 'run', min: 31, edit: true }]]) assert.equal((await call('pt', m, '/api/' + p, b)).s, 404, p);
  assert.equal(sent(), ''); assert.deepEqual(await sql('SELECT (SELECT count(*) FROM workout) w, (SELECT count(*) FROM activity) a'), [{ w: '0', a: '0' }]);
});

test('years of training: everything reaches the app and the copy, old sessions without their texts', async () => {
  await sql(`INSERT INTO workout (id, date, day, data, by_role) SELECT 'w' || g, current_date - g, 'A', '{"entries":[{"ex":"ht","sets":[{"kg":20,"reps":12}]}],"note":"dài","dur":50,"ai":{"pub":true}}', 'hv' FROM generate_series(1, 700) g`);
  await sql(`INSERT INTO measure (id, date, data, by_role) SELECT 'm' || g, current_date - g, jsonb_build_object('weight', 50 + g % 5), 'hv' FROM generate_series(1, 1100) g`);
  await call('hv', 'POST', '/api/measures', { id: 'moi', date: today, weight: 54.3 });
  const s = await state(), by = [...s.workouts].sort((a, b) => (a.date < b.date ? 1 : -1));
  assert.equal(s.workouts.length, 700); assert.equal(s.measures.length, 1101); assert.ok(s.measures.some((m) => m.id === 'moi'));
  assert.ok(by.slice(0, 60).every((w) => w.note && w.ai && w.dur)); assert.ok(by.slice(120).every((w) => w.entries[0].sets[0].kg === 20 && !w.note && !w.ai));
  const x = await call('pt', 'GET', '/api/export'); assert.equal(x.s, 200); assert.equal(x.j.version, 2);
  assert.deepEqual(['workout', 'measure'].map((t) => x.j.tables[t].length), [700, 1101]); assert.ok(x.j.tables.workout.every((w) => (typeof w.data === 'string' ? JSON.parse(w.data) : w.data).note === 'dài'));
  assert.equal((await call('hv', 'GET', '/api/export')).s, 403); assert.equal((await call('', 'GET', '/api/export')).s, 401);
});

test('nothing changed: a short answer; any change, by anyone, or a new day: the full one', async () => {
  const get = async (who, have) => (await call(who, 'GET', '/api/state' + (have ? '?have=' + have : ''))).j;
  let { mark } = await get('pt'); assert.ok(mark); const same = await get('pt', mark); assert.equal(same.same, true); assert.equal(same.workouts, undefined);
  const steps = [['hv', 'POST', '/api/workouts', W()], ['hv', 'POST', '/api/workouts', W({ dur: 60 })], ['pt', 'PUT', '/api/workouts/w1/ai', { ai: { pub: false } }], ['hv', 'POST', '/api/measures', { id: 'm1', date: today, weight: 54 }], ['hv', 'POST', '/api/measures', { id: 'm1', date: today, weight: 55 }],
    ['hv', 'POST', '/api/habits', { date: today, stretch: true }], ['hv', 'POST', '/api/activities', { id: 'a1', date: today, type: 'run', min: 30 }], ['hv', 'POST', '/api/photos', { id: 'p1', date: today, kind: 'act', ref: 'a1', img: 'data:image/jpeg;base64,AAAA' }], ['pt', 'PUT', '/api/doc/profile', { data: { height: 163 } }], ['hv', 'DELETE', '/api/activities/a1'], ['hv', 'DELETE', '/api/workouts/w1'], ['hv', 'DELETE', '/api/measures/m1']];
  for (const [who, m, p, b] of steps) { assert.equal((await call(who, m, p, b)).s, 200, m + p); const s = await get('pt', mark); assert.ok(!s.same && s.workouts, `${m} ${p}`); assert.notEqual(s.mark, mark); mark = s.mark; assert.equal((await get('pt', mark)).same, true); }
});

test('the copy loads into an empty database and gives the same data back, and never into one that is in use', async () => {
  await call('pt', 'PUT', '/api/doc/profile', { data: { height: '163', note: 'dòng "có dấu"\nhai dòng' } });
  await call('hv', 'POST', '/api/workouts', W({ red: 10 })); await call('pt', 'PUT', '/api/workouts/w1/ai', { ai: { text: 'tốt', at: 'x' } });
  await call('hv', 'POST', '/api/measures', { id: 'm1', date: today, weight: 54.3, waist: 70 });
  await call('hv', 'POST', '/api/habits', { date: today, stretch: true });
  await call('hv', 'POST', '/api/activities', { id: 'a1', date: today, type: 'run', min: 30, dist: 4.25 });
  const copy = (await call('pt', 'GET', '/api/export')).j, seen = await state(), file = mkdtempSync(tmpdir() + '/coach-') + '/copy.json';
  for (const t of Object.keys(copy.tables)) assert.ok(copy.tables[t].length, t);
  writeFileSync(file, JSON.stringify(copy));
  const load = () => spawnSync(process.execPath, [fileURLToPath(new URL('../server/restore.mjs', import.meta.url)), file], { env: { ...process.env, DATABASE_URL: process.env.LOCAL_DATABASE_URL }, encoding: 'utf8' });
  await reset(); const done = load(); assert.equal(done.status, 0, done.stderr);
  assert.deepEqual((await call('pt', 'GET', '/api/export')).j.tables, copy.tables);
  const back = await state(); for (const x of [seen, back]) { delete x.at; delete x.mark; } assert.deepEqual(back, seen);
  const again = load(); assert.equal(again.status, 1); assert.match(again.stderr, /Chưa nạp gì/);
  await sql('DROP SCHEMA public CASCADE'); await sql('CREATE SCHEMA public'); // database mới tinh, chưa có bảng nào
  assert.equal(load().status, 0); assert.deepEqual((await call('pt', 'GET', '/api/export')).j.tables, copy.tables);
});
