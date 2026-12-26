// Chạy máy chủ Coach với Postgres trên máy và dữ liệu giả: thay lời gọi SQL qua HTTP của Neon và dịch vụ thông báo bằng bản trên máy.
// Cần biến LOCAL_DATABASE_URL trỏ tới một database chỉ dùng để thử, tên kết thúc bằng _e2e; mọi bảng trong đó bị xóa và tạo lại.
import { createECDH, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
const url = process.env.LOCAL_DATABASE_URL;
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\/\w+_e2e$/.test(url || '')) throw new Error('LOCAL_DATABASE_URL phải là Postgres trên máy, tên database kết thúc bằng _e2e');

process.env.PT_CODE = 'PT-TEST-0001'; process.env.HV_CODE = 'HV-TEST-0002';
process.env.DATABASE_URL = 'postgresql://u:p@ep-local.region.example/neondb';
const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
process.env.VAPID_PUBLIC = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
process.env.VAPID_PRIVATE = jwk.d;

const pool = new pg.Pool({ connectionString: url, options: '-c TimeZone=UTC' });
export const sql = async (text, values = []) => (await pool.query({ text, values, types: { getTypeParser: () => (v) => v } })).rows;
export const pushes = [];
export const end = () => pool.end();
let queries = 0;
export const count = () => { const n = queries; queries = 0; return n; };
globalThis.fetch = async (to, opt = {}) => {
  if (String(to).startsWith('https://web.push.apple.com')) { pushes.push(String(to).split('/').pop()); return new Response('', { status: 201 }); }
  if (String(to) !== 'https://api.region.example/sql') throw new Error('Lời gọi ra ngoài: ' + to);
  queries++;
  const b = JSON.parse(opt.body);
  try { return Response.json({ rows: await sql(b.query, b.params) }); } catch (e) { return Response.json({ message: e.message }, { status: 400 }); }
};
export async function reset() {
  await sql('DROP SCHEMA public CASCADE'); await sql('CREATE SCHEMA public');
  await pool.query(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'));
  const ua = createECDH('prime256v1'); ua.generateKeys();
  const keys = { p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.from('0123456789abcdef').toString('base64url') };
  for (const r of ['pt', 'hv']) await sql('INSERT INTO push_sub (endpoint, role, sub) VALUES ($1, $2, $3)', ['https://web.push.apple.com/' + r, r, JSON.stringify({ endpoint: 'https://web.push.apple.com/' + r, keys })]);
  pushes.length = 0;
}
export const app = (await import(process.env.SERVER ? pathToFileURL(resolve(process.env.SERVER)).href : '../server/index.mjs')).default;
export const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const CODES = { pt: 'PT-TEST-0001', hv: 'HV-TEST-0002' };
export async function call(who, method, path, body, headers = {}) {
  const r = await app.fetch(new Request('https://coach.test' + path, { method, headers: { ...(who ? { authorization: 'Bearer ' + (CODES[who] || who) } : {}), 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }));
  return { s: r.status, j: await r.json().catch(() => null) };
}
export const cron = (name) => call('', 'POST', '/cron/' + name, {}, { 'x-neon-trigger-invocation-id': 'x' });
export const sent = () => pushes.splice(0).sort().join();
