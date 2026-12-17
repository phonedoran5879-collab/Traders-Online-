// 저장소: DATABASE_URL 이 있으면 PostgreSQL, 없으면 data/ 폴더의 파일
const fs = require('fs');
const path = require('path');

const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
let pool = null;

async function init() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = require('pg');
    const ssl = /render\.com|sslmode=require|amazonaws|neon\.tech|supabase/.test(url) ? { rejectUnauthorized: false } : false;
    pool = new Pool({ connectionString: url, ssl });
    await pool.query('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    console.log('[store] PostgreSQL 사용');
  } else {
    fs.mkdirSync(DIR, { recursive: true });
    console.log('[store] 파일 저장 사용:', DIR, '(Render 무료 인스턴스에서는 재배포 시 지워질 수 있음)');
  }
}

const fileOf = k => path.join(DIR, encodeURIComponent(k) + '.txt');

async function get(k) {
  if (pool) {
    const r = await pool.query('SELECT v FROM kv WHERE k = $1', [k]);
    return r.rows[0] ? r.rows[0].v : null;
  }
  try { return fs.readFileSync(fileOf(k), 'utf8'); } catch { return null; }
}

async function set(k, v) {
  if (pool) {
    await pool.query('INSERT INTO kv (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v', [k, v]);
    return;
  }
  const f = fileOf(k), tmp = f + '.tmp';
  fs.writeFileSync(tmp, v);
  fs.renameSync(tmp, f);
}

module.exports = { init, get, set };
