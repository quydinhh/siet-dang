// API cho app "Siết dáng" — PT + học viên dùng chung dữ liệu.
// Không dùng thư viện ngoài: Postgres qua SQL-over-HTTP của Neon.
// Mã nguồn chính. Deploy xong phải giữ file này khớp với bản đang chạy (xem README.md cùng thư mục).
// Biến môi trường (secret): PT_CODE, HV_CODE, VAPID_PRIVATE. Config: VAPID_PUBLIC. DATABASE_URL do Neon tự gắn.
import { timingSafeEqual, createHash, createECDH, createPrivateKey, sign as csign, hkdfSync, randomBytes, createCipheriv } from 'node:crypto';

const CS = process.env.DATABASE_URL || '';
const SQL_URL = (() => {
  try { return 'https://' + new URL(CS).hostname.replace(/^[^.]+\./, 'api.') + '/sql'; } catch { return ''; }
})();

async function q(query, params = []) {
  const r = await fetch(SQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Neon-Connection-String': CS,
      'Neon-Raw-Text-Output': 'true',
      'Neon-Array-Mode': 'false'
    },
    body: JSON.stringify({ query, params })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('db: ' + (j.message || r.status));
  return j.rows || [];
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type',
  'Access-Control-Max-Age': '86400'
};
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });
const err = (msg, status) => json({ error: msg }, status);

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
// Chuẩn hoá mã: bàn phím Telex đổi W→Ư, có thể thêm dấu; bỏ khoảng trắng, gạch nối.
const norm = (s) => String(s || '')
  .normalize('NFC').replace(/[Ưư]/g, 'W').replace(/[Đđ]/g, 'D')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toUpperCase().replace(/[^0-9A-Z]/g, '');
function roleOf(req) {
  let raw = '';
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') || '');
  if (m) { try { raw = decodeURIComponent(m[1]); } catch { raw = m[1]; } }
  const code = norm(raw);
  if (!code) return null;
  if (process.env.PT_CODE && same(code, norm(process.env.PT_CODE))) return 'pt';
  if (process.env.HV_CODE && same(code, norm(process.env.HV_CODE))) return 'hv';
  return null;
}

/* Nhập sai mã 10 lần thì nơi đó phải đợi 15 phút. Giữ trong bộ nhớ: mã đủ dài để không dò được,
   nên đây chỉ là lớp chặn thêm và không đáng một lần ghi database cho mỗi lần sai. */
const WRONG = new Map(), MAX_WRONG = 10, LOCK_MS = 15 * 60e3;
const caller = (req) => (req.headers.get('x-forwarded-for') || '').split(',').pop().trim() || '?';
function locked(who) {
  const w = WRONG.get(who);
  if (w && Date.now() - w.at >= LOCK_MS) { WRONG.delete(who); return false; }
  return !!w && w.n >= MAX_WRONG;
}
function countWrong(who) {
  const w = WRONG.get(who);
  if (!w && WRONG.size >= 1000) WRONG.delete(WRONG.keys().next().value);
  WRONG.set(who, { n: (w ? w.n : 0) + 1, at: Date.now() });
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
// Ngày có thật: 2026-02-30 đúng dạng nhưng Postgres sẽ báo lỗi.
const isDay = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(v + 'T00:00:00Z');
  return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
};
// Giống khoảng cho phép ở form số đo của app (MET trong index.html).
const BODY = { weight: [30, 200], waist: [40, 160], hip: [50, 180], thigh: [25, 110] };
// Máy ở múi giờ sớm hơn Việt Nam có thể đã sang ngày mai.
const tooLate = (day) => day > addDays(ict(), 1);
const DOCS = new Set(['profile', 'program', 'pkg', 'aiweek', 'sched', 'cycle']);
const HV_DOCS = new Set(['sched', 'cycle']);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
// Ngày theo giờ Việt Nam (UTC+7).
const ict = (ms = Date.now()) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const fdv = (ymd) => { const d = new Date(ymd + 'T00:00:00Z'); return `${WD[d.getUTCDay()]} ${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`; };
const nf = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
const ACTS = { walk: 'Đi bộ', run: 'Chạy bộ', bike: 'Đạp xe', swim: 'Bơi', yoga: 'Yoga', badminton: 'Cầu lông', pickle: 'Pickleball', dance: 'Nhảy', other: 'Khác' };
const RPE = { 1: 'Nhẹ', 2: 'Vừa', 3: 'Mạnh' };
const actTxt = (a) => `${ACTS[a.type] || 'Hoạt động'}${a.min ? ' ' + a.min + ' phút' : ''}${a.dist ? ' · ' + nf(a.dist) + ' km' : ''}${a.rpe ? ' · ' + RPE[a.rpe] : ''}`;
const cleanAct = (a) => {
  const o = {};
  if (!a || typeof a !== 'object') return o;
  if (ACTS[a.type]) o.type = a.type;
  const num = (v, lo, hi, d) => (v === '' || v == null || isNaN(+v) ? undefined : Math.min(hi, Math.max(lo, Math.round(+v * d) / d)));
  const m = num(a.min, 0, 600, 1); if (m != null) o.min = m;
  const k = num(a.dist, 0, 300, 100); if (k != null && k > 0) o.dist = k;
  if (RPE[a.rpe]) o.rpe = +a.rpe;
  return o;
};

async function body(req, max = 300000) {
  const t = await req.text();
  if (t.length > max) throw Object.assign(new Error('Dữ liệu quá lớn'), { status: 413 });
  const d = parse(t);
  if (!d || typeof d !== 'object') throw Object.assign(new Error('JSON không hợp lệ'), { status: 400 });
  return d;
}

// Bản sao đầy đủ, từng dòng như trong database; không gồm ảnh và đăng ký thông báo. restore.mjs nạp lại file này.
const COPIED = ['app_doc', 'workout', 'measure', 'habit', 'activity'];
async function copyAll() {
  const cols = COPIED.map((t, i) => `(SELECT coalesce(json_agg(t), '[]') FROM ${t} t) AS ${t}`).join(', ');
  const [row] = await q(`SELECT row_to_json(x)::text AS data FROM (SELECT ${cols}) x`);
  return { app: 'siet-dang', version: 2, exportedAt: new Date().toISOString(), tables: parse(row.data) };
}

const tellWorkoutAi = (day, date) => notify('hv', { title: 'PT vừa gửi nhận xét buổi tập', body: `Buổi ${day} ngày ${fdv(date)} — mở app để xem việc cần làm buổi sau.`, url: './#prog', tag: 'aisess' });
const tellActivityAi = (act) => notify('hv', { title: 'PT vừa nhận xét hoạt động của bạn', body: `${actTxt(act)} — mở app để xem.`, url: './#today', tag: 'aiact' });

const FULL_WORKOUTS = 120;
async function state(role) {
  const since = addDays(ict(), -120), psince = addDays(ict(), -21);
  const [docs, ws, ms, hs, ps, as] = await Promise.all([
    q('SELECT key, data::text AS data, md5(data::text) AS rev FROM app_doc'),
    q("SELECT id, date::text AS date, day, with_pt::text AS with_pt, data::text AS data, by_role, created_at::text AS c FROM workout ORDER BY date DESC, created_at DESC"),
    q("SELECT id, date::text AS date, data::text AS data, by_role FROM measure ORDER BY date ASC, created_at ASC"),
    q('SELECT date::text AS date, data::text AS data FROM habit WHERE date >= $1::date ORDER BY date', [since]),
    q("SELECT id, date::text AS date, kind, note, ref, ai::text AS ai, by_role, created_at::text AS c, (img IS NOT NULL)::text AS has FROM meal_photo WHERE kind = 'act' AND date >= $1::date ORDER BY created_at", [psince]),
    q('SELECT id, date::text AS date, data::text AS data, by_role, created_at::text AS c FROM activity WHERE date >= $1::date ORDER BY date DESC, created_at DESC', [since])
  ]);
  const out = { role, profile: {}, program: {}, pkg: {}, sched: {}, cycle: {}, rev: {}, workouts: [], measures: [], habits: {}, photos: [], activities: [], at: new Date().toISOString() };
  // rev là dấu của bản vừa đọc; app gửi lại khi lưu để máy chủ biết có ai sửa xen giữa không.
  for (const k of DOCS) out.rev[k] = '';
  for (const d of docs) if (DOCS.has(d.key)) { out[d.key] = parse(d.data) || {}; out.rev[d.key] = d.rev; }
  out.workouts = ws.map((w) => ({ ...(parse(w.data) || {}), id: w.id, date: w.date, day: w.day, withPt: w.with_pt === 't' || w.with_pt === 'true', by: w.by_role }));
  out.measures = ms.map((m) => ({ ...(parse(m.data) || {}), id: m.id, date: m.date, by: m.by_role }));
  for (const h of hs) out.habits[h.date] = parse(h.data) || {};
  out.photos = ps.map((p) => ({ id: p.id, date: p.date, kind: p.kind, note: p.note || '', ref: p.ref || '', ai: parse(p.ai), by: p.by_role, at: p.c, has: p.has === 't' || p.has === 'true' }));
  out.activities = as.map((a) => ({ ...(parse(a.data) || {}), id: a.id, date: a.date, by: a.by_role, at: a.c }));
  // App chỉ hiện 60 buổi gần nhất. Buổi cũ hơn chỉ cần hiệp tạ để tính kỷ lục và tiến bộ.
  for (const w of out.workouts.slice(FULL_WORKOUTS)) { delete w.ai; delete w.note; }
  if (role !== 'pt') {
    if (out.aiweek && !out.aiweek.pub) delete out.aiweek;
    for (const w of out.workouts) if (w.ai && !w.ai.pub) delete w.ai;
    for (const a of out.activities) if (a.ai && !a.ai.pub) delete a.ai;
  }
  return out;
}

/* ---------------- Web Push (VAPID + aes128gcm, RFC 8291/8292), không dùng thư viện ---------------- */
const b64u = (b) => Buffer.from(b).toString('base64url');
const unb64u = (s) => Buffer.from(String(s || ''), 'base64url');
let VK = null;
function vapidKey() {
  if (VK) return VK;
  const pub = process.env.VAPID_PUBLIC, d = process.env.VAPID_PRIVATE;
  if (!pub || !d) return null;
  const P = unb64u(pub);
  VK = { pub, key: createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d, x: b64u(P.subarray(1, 33)), y: b64u(P.subarray(33, 65)) }, format: 'jwk' }) };
  return VK;
}
export function vapidAuth(endpoint, v = vapidKey(), now = Date.now()) {
  const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const c = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://quydinhh.github.io/siet-dang/' }));
  const s = csign('sha256', Buffer.from(h + '.' + c), { key: v.key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${h}.${c}.${b64u(s)}, k=${v.pub}`;
}
// Mã hoá nội dung theo RFC 8291 (aes128gcm). `fixed` chỉ dùng khi kiểm thử.
export function encryptPush(keys, text, fixed) {
  const ua = unb64u(keys.p256dh), auth = unb64u(keys.auth);
  if (ua.length !== 65 || auth.length < 16) throw new Error('bad keys');
  const ecdh = createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(unb64u(fixed.priv)); else ecdh.generateKeys();
  const as = ecdh.getPublicKey();
  const ikm = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(ua), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
  const salt = fixed ? unb64u(fixed.salt) : randomBytes(16);
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const ci = createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([ci.update(Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([2])])), ci.final(), ci.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0); head.writeUInt32BE(4096, 16); head.writeUInt8(65, 20);
  return Buffer.concat([head, as, ct]);
}
const PUSH_HOSTS = /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
function validSub(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname) && unb64u(s.keys.p256dh).length === 65 && unb64u(s.keys.auth).length >= 16;
  } catch { return false; }
}
async function sendTo(rows, msg) {
  const v = vapidKey();
  if (!v || !rows.length) return 0;
  let ok = 0;
  await Promise.all(rows.map(async (r) => {
    const sub = typeof r.sub === 'string' ? parse(r.sub) : r.sub;
    try {
      const res = await fetch(sub.endpoint, {
        method: 'POST',
        headers: { Authorization: vapidAuth(sub.endpoint, v), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: 'normal' },
        body: encryptPush(sub.keys, JSON.stringify(msg)),
        signal: AbortSignal.timeout(8000)
      });
      if (res.status === 404 || res.status === 410) await q('DELETE FROM push_sub WHERE endpoint = $1', [sub.endpoint]);
      else if (res.ok) { ok++; await q('UPDATE push_sub SET last_ok = now(), fails = 0 WHERE endpoint = $1', [sub.endpoint]); }
      else { console.error('push', res.status, (await res.text()).slice(0, 200)); await q('UPDATE push_sub SET fails = fails + 1 WHERE endpoint = $1', [sub.endpoint]); }
    } catch (e) { console.error('push err', String(e).slice(0, 200)); }
  }));
  return ok;
}
async function notify(role, msg) {
  try { return await sendTo(await q('SELECT sub::text AS sub FROM push_sub WHERE role = $1', [role]), msg); }
  catch (e) { console.error('notify', e); return 0; }
}
// Ghi dấu đã gửi; trả về true nếu là lần đầu (chống gửi trùng khi Neon gửi lại trigger).
const once = async (key) => (await q('INSERT INTO push_log (key) VALUES ($1) ON CONFLICT (key) DO NOTHING RETURNING key', [key])).length > 0;

const sessLine = (s) => `${fdv(s.date)}${s.time ? ' lúc ' + s.time : ''}${s.note ? ' — ' + s.note : ''}`;

/* Buổi đang tập dở: app báo mỗi lần xong một hiệp, máy chủ nhắc sau 25 phút không có hiệp mới, rồi thêm một lần sau 90 phút. Quá 12 giờ thì thôi. */
const LIVE_MS = [25 * 60e3, 90 * 60e3], LIVE_MAX = 12 * 3600e3;
async function remindUnsaved() {
  const done = [];
  for (const { key, data } of await q("SELECT key, data::text AS data FROM app_doc WHERE key IN ('live_hv', 'live_pt')")) {
    const x = parse(data) || {}, role = key.slice(5), age = Date.now() - x.at;
    const n = LIVE_MS.filter((ms) => age >= ms).length;
    if (n <= (x.sent || 0) || age >= LIVE_MAX) continue;
    // Chỉ ghi khi buổi vẫn như lúc đọc: vừa ghi hiệp mới, vừa lưu xong hoặc trigger chạy hai lần thì không nhắc.
    const mine = await q("UPDATE app_doc SET data = data || jsonb_build_object('sent', $2::int) WHERE key = $1 AND data = $3::jsonb RETURNING key", [key, n, data]);
    if (!mine.length) continue;
    await notify(role, { title: 'Buổi tập chưa hoàn thành', body: `Buổi ${x.day} vẫn đang mở. Xong rồi thì mở app bấm “Lưu buổi tập”.`, url: './#train', tag: 'live' });
    done.push(role);
  }
  return { ok: true, done };
}
const stopLive = (role) => q('DELETE FROM app_doc WHERE key = $1', ['live_' + role]);

async function cron(path) {
  if (path === '/cron/live') return remindUnsaved();
  const today = ict();
  const docs = await q("SELECT key, data::text AS data FROM app_doc WHERE key IN ('sched','aiweek')");
  const D = {};
  for (const d of docs) D[d.key] = parse(d.data) || {};
  const list = Array.isArray(D.sched?.list) ? D.sched.list : [];
  const gym = (day) => list.filter((x) => x.date === day && x.kind !== 'act').sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  const done = [];

  if (path === '/cron/noon') {
    const acts = list.filter((x) => x.date === today && x.kind === 'act');
    if (acts.length && await once('act:' + today)) {
      await notify('hv', { title: 'Hôm nay PT giao vận động', body: acts.map((x) => actTxt(x.act || {}) + (x.note ? ' — ' + x.note : '')).join('; ') + '. Làm xong nhớ ghi lại trong app nhé.', url: './#today', tag: 'act' });
      done.push('act');
    }
    const s = gym(today);
    if (s.length && await once('train:' + today)) {
      const t = s.map((x) => x.time).filter(Boolean).join(', ');
      await notify('hv', { title: 'Hôm nay có buổi tập', body: `${t ? 'Lúc ' + t + '. ' : ''}Ăn nhẹ trước tập 1–2 tiếng, mang nước và khăn nhé.`, url: './#today', tag: 'train' });
      await notify('pt', { title: 'Hôm nay có buổi với học viên', body: s.map(sessLine).join('; '), url: './#today', tag: 'train' });
      done.push('train');
    }
  }

  if (path === '/cron/evening') {
    const lines = [];
    const lm = (await q('SELECT max(date)::text AS d FROM measure'))[0]?.d;
    const due = !lm || Date.parse(today) - Date.parse(lm) >= 14 * 864e5;
    if (due && !(await q("SELECT 1 FROM push_log WHERE key LIKE 'measure:%' AND at > now() - interval '3 days'")).length) {
      lines.push('Sáng mai nhớ cân và đo vòng eo, mông, đùi khi vừa ngủ dậy.');
      await once('measure:' + today);
    }
    const actPlan = list.filter((x) => x.date === today && x.kind === 'act');
    if (actPlan.length) {
      const doneIds = new Set((await q("SELECT data->>'plan' AS p FROM activity WHERE date = $1::date", [today])).map((r) => r.p));
      const left = actPlan.filter((x) => !doneIds.has(x.id));
      if (left.length) lines.push('Chưa ghi vận động PT giao: ' + left.map((x) => actTxt(x.act || {})).join('; ') + '.');
    }
    const moved = (await q('SELECT 1 AS x FROM workout WHERE date = $1::date UNION ALL SELECT 1 FROM activity WHERE date = $1::date LIMIT 1', [today])).length > 0;
    const h = (await q('SELECT data::text AS data FROM habit WHERE date = $1::date', [today]))[0];
    if (moved && !(h && (parse(h.data) || {}).stretch)) lines.push('Hôm nay đã vận động — giãn cơ 7 phút trong app trước khi ngủ nhé.');
    const next = gym(addDays(today, 1))[0];
    if (next) lines.push(`Mai có buổi tập${next.time ? ' lúc ' + next.time : ''} — ngủ sớm nhé.`);
    if (lines.length && await once('eve:' + today)) {
      await notify('hv', { title: 'Nhắc nhỏ buổi tối', body: lines.join(' '), url: './#today', tag: 'evening' });
      done.push('evening');
    }
  }

  if (path === '/cron/late') {
    const drafts = (await q("SELECT id, date::text AS date FROM workout WHERE data ? 'ai' AND coalesce(data->'ai'->>'pub','false') <> 'true' AND date >= $1::date", [addDays(today, -4)]))
      .concat(await q("SELECT id, date::text AS date FROM activity WHERE data ? 'ai' AND coalesce(data->'ai'->>'pub','false') <> 'true' AND date >= $1::date", [addDays(today, -4)]));
    let n = 0;
    for (const d of drafts) if (await once('draft:' + d.id)) n++;
    const aw = D.aiweek;
    let wk = false;
    if (aw && aw.at && !aw.pub && await once('draftw:' + aw.at)) wk = true;
    if (n || wk) {
      await notify('pt', { title: 'Có nhận xét AI chờ duyệt', body: [n ? `${n} buổi tập / hoạt động` : '', wk ? 'đánh giá 4 tuần' : ''].filter(Boolean).join(' và ') + ' — mở Tiến độ để đọc và bấm “Cho học viên xem”.', url: './#prog', tag: 'draft' });
      done.push('draft');
    }
  }
  return { ok: true, today, done };
}

async function handle(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
  if (path === '/' || path === '/health') return json({ ok: true, app: 'siet-dang' });
  if (path === '/health/auth') return json({ pt: !!process.env.PT_CODE, hv: !!process.env.HV_CODE });
  if (path === '/health/push') return json({ push: !!vapidKey() });

  // Neon Function Trigger theo lịch: Neon xoá mọi header X-Neon-* do client tự gửi,
  // nên có header này nghĩa là lời gọi đến từ hệ thống trigger của Neon.
  if (path.startsWith('/cron/')) {
    if (req.method !== 'POST' || !req.headers.get('x-neon-trigger-invocation-id')) return err('not a trigger call', 401);
    const r = await cron(path);
    console.log('cron', path, JSON.stringify(r));
    return json(r);
  }

  const who = caller(req);
  // 503 chứ không 429: app bỏ thay đổi đang chờ gửi khi gặp lỗi 4xx, còn lỗi 5xx thì giữ lại để gửi sau.
  if (locked(who)) return err('Nhập sai mã quá nhiều lần. Đợi 15 phút rồi thử lại.', 503);
  const role = roleOf(req);
  if (!role) {
    if (req.headers.get('authorization')) countWrong(who);
    return err('Mã truy cập không đúng', 401);
  }
  const other = role === 'pt' ? 'hv' : 'pt';

  if (req.method === 'GET' && path === '/api/state') {
    const s = await state(role), mark = createHash('sha256').update(JSON.stringify({ ...s, at: '' })).digest('base64url').slice(0, 22);
    return json(new URL(req.url).searchParams.get('have') === mark ? { role, same: true } : { ...s, mark });
  }
  if (req.method === 'GET' && path === '/api/export') return role === 'pt' ? json(await copyAll()) : err('Chỉ PT được tải bản sao', 403);

  let m;
  if (req.method === 'PUT' && (m = /^\/api\/doc\/([a-z]+)$/.exec(path))) {
    if (!DOCS.has(m[1])) return err('Không có mục này', 404);
    if (role !== 'pt' && !HV_DOCS.has(m[1])) return err('Chỉ PT được sửa mục này', 403);
    const d = await body(req);
    let data = d.data ?? {};
    if (m[1] === 'sched') {
      const list = (Array.isArray(data.list) ? data.list : []).filter((x) => x && isDay(x.date)).slice(0, 60)
        .map((x) => ({ id: ID.test(x.id || '') ? x.id : 's' + x.date, date: x.date, time: /^\d{1,2}:\d{2}$/.test(x.time || '') ? x.time : '', note: String(x.note || '').slice(0, 120), by: x.by === 'hv' ? 'hv' : 'pt', ...(x.kind === 'act' ? { kind: 'act', act: cleanAct(x.act) } : {}) }));
      data = { list };
    }
    const old = (await q('SELECT data::text AS data FROM app_doc WHERE key = $1', [m[1]]))[0];
    const od = old ? parse(old.data) || {} : {};
    if (m[1] === 'cycle') {
      // Học viên chỉ bật, tắt. Mức tập và ghi chú do PT chọn; ngày bắt đầu giữ nguyên trong suốt kỳ.
      // Lúc tắt vẫn giữ ngày để app nhắc khi quá 3 tháng không có kỳ mới.
      const today = ict(), start = isDay(data.start) && data.start <= today ? data.start : '';
      if (!data.on) data = { on: false, ...(start ? { start } : {}) };
      else data = { on: true, start: od.on && isDay(od.start) ? od.start : start || today,
        ...(role === 'pt' ? { mode: ['keep', 'r10', 'r20', 'light'].includes(data.mode) ? data.mode : null, note: String(data.note || '').slice(0, 200) }
          : { mode: (od.on && od.mode) || null, note: (od.on && od.note) || '' }) };
    }
    /* Có rev: chỉ ghi khi bản trong database vẫn là bản app đã đọc. Trùng nội dung cũng coi là xong,
       vì app gửi lại khi không nhận được câu trả lời. Không có rev (app bản cũ): ghi đè như trước. */
    const at = typeof d.rev === 'string' ? d.rev : null;
    const saved = await q(`INSERT INTO app_doc (key, data, updated_at, updated_by) VALUES ($1, $2::jsonb, now(), $3)
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by
      WHERE $4::text IS NULL OR md5(app_doc.data::text) = $4::text OR app_doc.data = EXCLUDED.data
      RETURNING md5(data::text) AS rev`, [m[1], JSON.stringify(data), role, at]);
    if (!saved.length) return err('Mục này vừa được sửa ở máy khác. App đã tải bản mới, bạn xem rồi sửa lại nhé.', 409);
    if (m[1] === 'aiweek' && data.pub && !od.pub)
      await notify('hv', { title: 'PT vừa gửi đánh giá 4 tuần', body: 'Mở app xem tiến độ và kế hoạch tuần tới của bạn.', url: './#prog', tag: 'aiweek' });
    if (m[1] === 'sched') {
      const today = ict(), had = new Set((od.list || []).map((x) => x.date + (x.time || '')));
      const add = data.list.filter((x) => x.date >= today && !had.has(x.date + (x.time || '')));
      const addG = add.filter((x) => x.kind !== 'act'), addA = add.filter((x) => x.kind === 'act');
      if (addG.length) await notify(other, { title: role === 'pt' ? 'PT vừa hẹn buổi tập' : 'Học viên vừa hẹn buổi tập', body: addG.slice(0, 3).map(sessLine).join('; '), url: './#today', tag: 'sched' });
      if (addA.length) await notify(other, { title: role === 'pt' ? 'PT giao vận động ngoài phòng tập' : 'Học viên lên lịch vận động', body: addA.slice(0, 3).map((x) => `${fdv(x.date)}: ${actTxt(x.act || {})}${x.note ? ' — ' + x.note : ''}`).join('; '), url: './#today', tag: 'schedact' });
    }
    if (m[1] === 'cycle' && role === 'hv' && data.on !== !!od.on)
      await notify('pt', { title: 'Học viên vừa cập nhật tình trạng', body: data.on ? 'Mở app để chọn mức tập phù hợp.' : 'Tập lại bình thường được rồi.', url: './#today', tag: 'cycle' });
    if (m[1] === 'cycle' && role === 'pt' && data.mode && data.mode !== od.mode)
      await notify('hv', { title: 'PT vừa cập nhật mức tập', body: 'Mở app để xem mức tập hôm nay.', url: './#today', tag: 'cycle' });
    return json({ ok: true, rev: saved[0].rev });
  }

  if (req.method === 'POST' && path === '/api/live') {
    const d = await body(req);
    if (d.off) await stopLive(role);
    else await q(`INSERT INTO app_doc (key, data, updated_at, updated_by) VALUES ($1, $2::jsonb, now(), $3)
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      ['live_' + role, JSON.stringify({ at: Date.now(), day: String(d.day || '').slice(0, 4), sent: 0 }), role]);
    return json({ ok: true });
  }

  if (req.method === 'POST' && path === '/api/habits') {
    const d = await body(req);
    if (!isDay(d.date)) return err('Thiếu ngày', 400);
    if (d.date > addDays(ict(), 1) || d.date < addDays(ict(), -60)) return err('Ngày không hợp lệ', 400);
    const p = {};
    const n = (v, lo, hi, step) => (v === '' || v == null || isNaN(+v) ? undefined : Math.min(hi, Math.max(lo, Math.round(+v / step) * step)));
    if ('steps' in d) p.steps = n(d.steps, 0, 100000, 1) ?? null;
    if ('sleep' in d) p.sleep = n(d.sleep, 0, 16, 0.5) ?? null;
    if ('water' in d) p.water = n(d.water, 0, 10000, 50) ?? null;
    if ('note' in d) p.note = String(d.note || '').slice(0, 300);
    if ('doms' in d) p.doms = n(d.doms, 1, 5, 1) ?? null;
    if ('energy' in d) p.energy = n(d.energy, 1, 3, 1) ?? null;
    if ('stretch' in d) p.stretch = d.stretch ? true : null;
    for (const k of Object.keys(p)) if (p[k] === null) delete p[k];
    const rm = ['steps', 'sleep', 'water', 'doms', 'energy', 'stretch'].filter((k) => k in d && (d[k] === '' || d[k] == null || (k === 'stretch' && !d[k])));
    await q(`INSERT INTO habit (date, data, by_role) VALUES ($1::date, $2::jsonb, $3)
      ON CONFLICT (date) DO UPDATE SET data = (habit.data || EXCLUDED.data) - $4::text[], updated_at = now(), by_role = EXCLUDED.by_role`, [d.date, JSON.stringify(p), role, rm]);
    return json({ ok: true });
  }

  if (req.method === 'POST' && path === '/api/activities') {
    const d = await body(req);
    if (!ID.test(d.id || '') || !isDay(d.date)) return err('Thiếu id hoặc ngày', 400);
    const old = (await q('SELECT by_role, data::text AS data FROM activity WHERE id = $1', [d.id]))[0];
    if (!old && d.edit) return err('Hoạt động này đã bị xoá', 404);
    if (old && role === 'hv' && old.by_role !== 'hv') return err('Chỉ PT được sửa hoạt động này', 403);
    const od = old ? parse(old.data) || {} : {};
    const data = { ...cleanAct(d), note: String(d.note || '').slice(0, 300) };
    if (!data.type) return err('Chọn loại hoạt động', 400);
    if (ID.test(d.plan || '')) data.plan = d.plan;
    const hr = +d.hr; if (hr >= 40 && hr <= 230) data.hr = Math.round(hr);
    if (role === 'pt' && d.ai && typeof d.ai === 'object' && JSON.stringify(d.ai).length < 8000) data.ai = d.ai;
    else if (od.ai) data.ai = od.ai;
    if (od.fromShot) data.fromShot = od.fromShot;
    await q('INSERT INTO activity (id, date, data, by_role) VALUES ($1, $2::date, $3::jsonb, $4) ON CONFLICT (id) DO UPDATE SET date = EXCLUDED.date, data = EXCLUDED.data, updated_at = now()',
      [d.id, d.date, JSON.stringify(data), old ? old.by_role : role]);
    if (role === 'hv' && !old) await notify('pt', { title: 'Học viên vừa ghi vận động', body: `${actTxt(data)}${data.note ? ' — ' + data.note.slice(0, 80) : ''}`, url: './#today', tag: 'hvact' });
    if (role === 'pt' && data.ai && data.ai.pub && !(od.ai && od.ai.pub))
      await tellActivityAi(data);
    return json({ ok: true });
  }
  if (req.method === 'DELETE' && (m = /^\/api\/activities\/([A-Za-z0-9_-]{1,64})$/.exec(path))) {
    const old = (await q('SELECT by_role FROM activity WHERE id = $1', [m[1]]))[0];
    if (!old) return json({ ok: true });
    if (role === 'hv' && old.by_role !== 'hv') return err('Chỉ PT được xoá hoạt động này', 403);
    // Ảnh trước: đứt giữa chừng thì hoạt động còn đó, app gửi lại là xóa nốt.
    await q("DELETE FROM meal_photo WHERE kind = 'act' AND ref = $1", [m[1]]);
    await q('DELETE FROM activity WHERE id = $1', [m[1]]);
    return json({ ok: true });
  }

  if (req.method === 'POST' && path === '/api/photos') {
    const d = await body(req, 900000);
    if (!ID.test(d.id || '') || !isDay(d.date)) return err('Thiếu id hoặc ngày', 400);
    const mm = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(d.img || ''));
    if (!mm || mm[1].length > 800000) return err('Ảnh không hợp lệ hoặc quá lớn', 400);
    const kind = d.kind === 'water' ? 'water' : d.kind === 'act' ? 'act' : 'meal';
    const ref = ID.test(d.ref || '') ? d.ref : null;
    await q('INSERT INTO meal_photo (id, date, kind, img, note, by_role, ref) VALUES ($1, $2::date, $3, $4, $5, $6, $7) ON CONFLICT (id) DO UPDATE SET note = EXCLUDED.note, date = EXCLUDED.date, ref = EXCLUDED.ref',
      [d.id, d.date, kind, mm[1], String(d.note || '').slice(0, 200), role, ref]);
    return json({ ok: true });
  }
  if (req.method === 'POST' && (m = /^\/api\/photos\/([A-Za-z0-9_-]{1,64})\/note$/.exec(path))) {
    const d = await body(req);
    await q('UPDATE meal_photo SET note = $2 WHERE id = $1', [m[1], String(d.note || '').slice(0, 200)]);
    return json({ ok: true });
  }
  if (req.method === 'GET' && (m = /^\/api\/photos\/([A-Za-z0-9_-]{1,64})$/.exec(path))) {
    const r = (await q('SELECT img FROM meal_photo WHERE id = $1', [m[1]]))[0];
    if (!r || !r.img) return err('Ảnh không còn', 404);
    return new Response(Buffer.from(r.img, 'base64'), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400', ...CORS } });
  }
  if (req.method === 'DELETE' && (m = /^\/api\/photos\/([A-Za-z0-9_-]{1,64})$/.exec(path))) {
    const old = (await q('SELECT by_role FROM meal_photo WHERE id = $1', [m[1]]))[0];
    if (!old) return json({ ok: true });
    if (role === 'hv' && old.by_role !== 'hv') return err('Chỉ PT được xoá ảnh này', 403);
    await q('DELETE FROM meal_photo WHERE id = $1', [m[1]]);
    return json({ ok: true });
  }

  if (req.method === 'GET' && path === '/api/push/key') return json({ key: process.env.VAPID_PUBLIC || '' });
  if (req.method === 'POST' && path === '/api/push/sub') {
    const d = await body(req);
    const s = d.sub;
    if (!s || !s.keys || !validSub(s)) return err('Đăng ký thông báo không hợp lệ', 400);
    await q('INSERT INTO push_sub (endpoint, role, sub, ua) VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT (endpoint) DO UPDATE SET role = EXCLUDED.role, sub = EXCLUDED.sub, ua = EXCLUDED.ua, fails = 0',
      [s.endpoint, role, JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }), String(d.ua || '').slice(0, 120)]);
    return json({ ok: true });
  }
  if (req.method === 'POST' && path === '/api/push/unsub') {
    const d = await body(req);
    await q('DELETE FROM push_sub WHERE endpoint = $1 AND role = $2', [String(d.endpoint || ''), role]);
    return json({ ok: true });
  }
  if (req.method === 'POST' && path === '/api/push/test') {
    const d = await body(req);
    const rows = await q('SELECT sub::text AS sub FROM push_sub WHERE endpoint = $1 AND role = $2', [String(d.endpoint || ''), role]);
    if (!rows.length) return err('Máy này chưa bật thông báo', 404);
    const ok = await sendTo(rows, { title: 'Siết dáng', body: 'Thông báo đã hoạt động trên máy này ✓', url: './#me', tag: 'test' });
    return ok ? json({ ok: true }) : err('Gửi thử không thành công — thử tắt rồi bật lại thông báo', 502);
  }

  if (req.method === 'POST' && path === '/api/workouts') {
    const d = await body(req);
    if (!ID.test(d.id || '') || !isDay(d.date)) return err('Thiếu id hoặc ngày', 400);
    const old = await q('SELECT by_role, data::text AS data FROM workout WHERE id = $1', [d.id]);
    if (!old[0] && d.edit) return err('Buổi này đã bị xoá', 404);
    if (old[0] && role === 'hv' && old[0].by_role !== 'hv') return err('Chỉ PT được sửa buổi này', 403);
    const data = { entries: Array.isArray(d.entries) ? d.entries.slice(0, 40) : [], note: String(d.note || '').slice(0, 2000), dur: Number(d.dur) || 0, cardio: !!d.cardio, warm: !!d.warm };
    if (d.per) data.per = true; // buổi tập trong kỳ, app không lấy làm mốc tăng giảm tạ
    if (d.per && +d.red > 0 && +d.red <= 50) data.red = +d.red;
    const oldAi = old[0] ? (parse(old[0].data) || {}).ai : undefined;
    if (role === 'pt' && d.ai && typeof d.ai === 'object' && JSON.stringify(d.ai).length < 20000) data.ai = d.ai;
    else if (oldAi) data.ai = oldAi;
    await q('INSERT INTO workout (id, date, day, with_pt, data, by_role) VALUES ($1, $2::date, $3, $4::boolean, $5::jsonb, $6) ON CONFLICT (id) DO UPDATE SET date = EXCLUDED.date, day = EXCLUDED.day, with_pt = EXCLUDED.with_pt, data = EXCLUDED.data, updated_at = now()',
      [d.id, d.date, String(d.day || '').slice(0, 4), d.withPt ? 'true' : 'false', JSON.stringify(data), old[0] ? old[0].by_role : role]);
    if (!old[0]) {
      await stopLive(role);
      const hurt = data.entries.some((e) => Array.isArray(e?.sets) && e.sets.some((x) => x?.f === 4));
      if (role === 'hv') await notify('pt', { title: 'Học viên vừa ghi buổi tập', body: `Buổi ${String(d.day || '').slice(0, 4)}: ${data.entries.length} bài${data.dur ? ', ' + data.dur + ' phút' : ''}${hurt ? '. Có hiệp báo đau' : ''}.`, url: './#prog', tag: 'hvwk' });
    }
    if (role === 'pt' && data.ai && data.ai.pub && !(oldAi && oldAi.pub))
      await tellWorkoutAi(String(d.day || '').slice(0, 4), d.date);
    return json({ ok: true });
  }

  // Nhận xét đi riêng, để bản cũ trên máy PT không ghi đè số học viên vừa sửa và không làm sống lại buổi đã xoá.
  if (req.method === 'PUT' && (m = /^\/api\/(workouts|activities)\/([A-Za-z0-9_-]{1,64})\/ai$/.exec(path))) {
    if (role !== 'pt') return err('Chỉ PT được sửa nhận xét', 403);
    const { ai } = await body(req), isWorkout = m[1] === 'workouts';
    if (!ai || typeof ai !== 'object' || JSON.stringify(ai).length >= (isWorkout ? 20000 : 8000)) return err('Nhận xét không hợp lệ', 400);
    const [table, what] = isWorkout ? ['workout', 'Buổi này'] : ['activity', 'Hoạt động này'];
    const old = (await q(`SELECT ${isWorkout ? 'day, ' : ''}date::text AS date, data::text AS data FROM ${table} WHERE id = $1`, [m[2]]))[0];
    const kept = old && (await q(`UPDATE ${table} SET data = jsonb_set(data, '{ai}', $2::jsonb), updated_at = now() WHERE id = $1 RETURNING id`, [m[2], JSON.stringify(ai)]))[0];
    if (!kept) return err(what + ' đã bị xoá', 404);
    const was = parse(old.data) || {};
    if (ai.pub && !was.ai?.pub) await (isWorkout ? tellWorkoutAi(old.day, old.date) : tellActivityAi(was));
    return json({ ok: true });
  }

  if (req.method === 'POST' && path === '/api/measures') {
    const d = await body(req);
    if (!ID.test(d.id || '') || !isDay(d.date)) return err('Thiếu id hoặc ngày', 400);
    const num = (v) => (v === '' || v == null || isNaN(+v) ? null : Math.round(+v * 10) / 10);
    const data = { weight: num(d.weight), waist: num(d.waist), hip: num(d.hip), thigh: num(d.thigh), note: String(d.note || '').slice(0, 500) };
    if (Object.entries(BODY).some(([k, [lo, hi]]) => data[k] !== null && !(data[k] >= lo && data[k] <= hi))) return err('Số đo không hợp lý, xem lại giúp mình', 400);
    if (tooLate(d.date)) return err('Ngày đo chưa tới', 400);
    const old = await q('SELECT by_role FROM measure WHERE id = $1', [d.id]);
    if (old[0] && role === 'hv' && old[0].by_role !== 'hv') return err('Chỉ PT được sửa số đo này', 403);
    await q('INSERT INTO measure (id, date, data, by_role) VALUES ($1, $2::date, $3::jsonb, $4) ON CONFLICT (id) DO UPDATE SET date = EXCLUDED.date, data = EXCLUDED.data',
      [d.id, d.date, JSON.stringify(data), old[0] ? old[0].by_role : role]);
    if (role === 'hv' && !old[0]) {
      const t = [data.weight && `cân ${nf(data.weight)} kg`, data.waist && `eo ${nf(data.waist)} cm`].filter(Boolean).join(', ');
      await notify('pt', { title: 'Học viên vừa cập nhật số đo', body: t ? t + '.' : 'Mở app để xem.', url: './#prog', tag: 'hvmeasure' });
    }
    return json({ ok: true });
  }

  if (req.method === 'DELETE' && (m = /^\/api\/(workouts|measures)\/([A-Za-z0-9_-]{1,64})$/.exec(path))) {
    const t = m[1] === 'workouts' ? 'workout' : 'measure';
    const old = await q(`SELECT by_role FROM ${t} WHERE id = $1`, [m[2]]);
    if (!old[0]) return json({ ok: true });
    if (role === 'hv' && old[0].by_role !== 'hv') return err('Chỉ PT được xoá mục này', 403);
    await q(`DELETE FROM ${t} WHERE id = $1`, [m[2]]);
    return json({ ok: true });
  }

  return err('Không tìm thấy', 404);
}

export default {
  async fetch(req) {
    try {
      return await handle(req);
    } catch (e) {
      console.error(e);
      return err(e.status ? e.message : 'Lỗi máy chủ, thử lại sau', e.status || 500);
    }
  }
};
