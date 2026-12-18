// 저장소: 연결 주소가 있으면 PostgreSQL, 없으면 폴더 안의 파일
// makeStore 로 주 저장소와 백업 미러(보조 저장소)를 따로 만들 수 있다.
const fs = require('fs');
const path = require('path');

function makeStore({ url, dir, label }) {
  let pool = null;
  const fileOf = k => path.join(dir, encodeURIComponent(k) + '.txt');
  return {
    label,
    async init() {
      if (url) {
        const { Pool } = require('pg');
        const ssl = /render\.com|sslmode=require|amazonaws|neon\.tech|supabase/.test(url) ? { rejectUnauthorized: false } : false;
        pool = new Pool({ connectionString: url, ssl, max: 4 });
        await pool.query('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
        console.log(`[store:${label}] PostgreSQL`);
      } else {
        fs.mkdirSync(dir, { recursive: true });
        console.log(`[store:${label}] 파일 ${dir}`);
      }
    },
    async get(k) {
      if (pool) { const r = await pool.query('SELECT v FROM kv WHERE k = $1', [k]); return r.rows[0] ? r.rows[0].v : null; }
      try { return fs.readFileSync(fileOf(k), 'utf8'); } catch { return null; }
    },
    async set(k, v) {
      if (pool) { await pool.query('INSERT INTO kv (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v', [k, v]); return; }
      const f = fileOf(k), tmp = f + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, v);
      fs.renameSync(tmp, f);
    },
    async del(k) {
      if (pool) { await pool.query('DELETE FROM kv WHERE k = $1', [k]); return; }
      try { fs.unlinkSync(fileOf(k)); } catch {}
    },
    async keys(prefix) {
      if (pool) {
        const r = await pool.query("SELECT k FROM kv WHERE k LIKE $1 ESCAPE '\\'", [prefix.replace(/[\\%_]/g, m => '\\' + m) + '%']);
        return r.rows.map(x => x.k);
      }
      try {
        return fs.readdirSync(dir).filter(f => f.endsWith('.txt')).map(f => decodeURIComponent(f.slice(0, -4))).filter(k => k.startsWith(prefix));
      } catch { return []; }
    },
  };
}

const ROOT = path.join(__dirname, '..');
const main = makeStore({ url: process.env.DATABASE_URL, dir: process.env.DATA_DIR || path.join(ROOT, 'data'), label: 'main' });
const mirror = (process.env.BACKUP_DATABASE_URL || process.env.BACKUP_DIR)
  ? makeStore({ url: process.env.BACKUP_DATABASE_URL, dir: process.env.BACKUP_DIR || path.join(ROOT, 'backup'), label: 'mirror' })
  : null;

module.exports = { main, mirror, persistent: !!process.env.DATABASE_URL };
