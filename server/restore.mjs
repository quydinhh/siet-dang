// Nạp file "Tải dữ liệu về máy" của Coach vào một database TRỐNG (chưa có bảng thì tạo theo schema.sql):
//   DATABASE_URL=... node server/restore.mjs coach-2026-12-24.json
import { readFileSync } from 'node:fs';
import pg from 'pg';
const TABLES = ['app_doc', 'workout', 'measure', 'habit', 'activity'];
const file = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (file.app !== 'siet-dang' || file.version !== 2) throw new Error('Không phải bản sao đầy đủ của Coach');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query('BEGIN');
  if (!(await db.query("SELECT to_regclass('app_doc') AS t")).rows[0].t) await db.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  for (const t of TABLES) {
    if ((await db.query(`SELECT 1 FROM ${t} LIMIT 1`)).rowCount) throw new Error(`${t} đã có dữ liệu`);
    await db.query(`INSERT INTO ${t} SELECT * FROM jsonb_populate_recordset(null::${t}, $1::jsonb)`, [JSON.stringify(file.tables[t])]);
    console.log(t, file.tables[t].length);
  }
  await db.query('COMMIT');
} catch (e) { console.error('Chưa nạp gì.', e.message); process.exitCode = 1; } finally { await db.end(); }
