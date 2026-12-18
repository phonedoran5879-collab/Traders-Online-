// 자동 백업: 몇 초마다 서버 전체 상태를 압축 스냅샷으로 남기고, 오래된 것은 시간·일 단위로 솎아낸다.
const zlib = require('zlib');
const crypto = require('crypto');

const KEEP_RECENT = 180;   // 최근 자동 백업 (10초 간격이면 약 30분)
const KEEP_HOURLY = 72;    // 최근 72시간은 시간마다 1개
const KEEP_DAILY = 30;     // 최근 30일은 하루마다 1개
const KEEP_MANUAL = 50;    // 수동·종료·복원 직전 백업

module.exports = function createBackup({ main, mirror, getState, intervalSec }) {
  let index = []; // 최신순 {k, t, reason, size}
  let lastHash = '', busy = false, lastAt = 0, lastErr = null, timer = null;

  const parse = k => { const m = /^bk:(\d+):(.+)$/.exec(k); return m ? { k, t: +m[1], reason: m[2], size: 0 } : null; };

  async function init() {
    index = (await main.keys('bk:')).map(parse).filter(Boolean).sort((a, b) => b.t - a.t);
  }

  async function snapshot(reason = 'auto') {
    if (busy) return null;
    busy = true;
    try {
      const json = JSON.stringify(getState());
      const h = crypto.createHash('sha1').update(json).digest('hex');
      if (reason === 'auto' && h === lastHash) return null; // 바뀐 게 없으면 건너뜀
      const gz = zlib.gzipSync(json, { level: 6 }).toString('base64');
      const t = Date.now(), k = `bk:${t}:${reason}`;
      await main.set(k, gz);
      if (mirror) {
        try { await mirror.set(k, gz); await mirror.set('state', json); } catch (e) { console.error('[backup:mirror]', e.message); }
      }
      lastHash = h; lastAt = t; lastErr = null;
      index.unshift({ k, t, reason, size: gz.length });
      await prune();
      return { k, t };
    } catch (e) {
      lastErr = e.message;
      console.error('[backup]', e.message);
      return null;
    } finally { busy = false; }
  }

  async function prune() {
    const keep = new Set(), now = Date.now(), hours = new Set(), days = new Set();
    index.filter(x => x.reason === 'auto').slice(0, KEEP_RECENT).forEach(x => keep.add(x.k));
    index.filter(x => x.reason !== 'auto').slice(0, KEEP_MANUAL).forEach(x => keep.add(x.k));
    for (const x of index) {
      const hb = Math.floor(x.t / 3600e3), db = Math.floor((x.t + 9 * 3600e3) / 86400e3);
      if (now - x.t < KEEP_HOURLY * 3600e3 && !hours.has(hb)) { hours.add(hb); keep.add(x.k); }
      if (now - x.t < KEEP_DAILY * 86400e3 && !days.has(db)) { days.add(db); keep.add(x.k); }
    }
    const drop = index.filter(x => !keep.has(x.k));
    if (!drop.length) return;
    index = index.filter(x => keep.has(x.k));
    for (const x of drop) {
      await main.del(x.k).catch(() => {});
      if (mirror) await mirror.del(x.k).catch(() => {});
    }
  }

  async function load(k, from = main) {
    const gz = await from.get(k);
    if (!gz) throw new Error('백업을 찾을 수 없습니다');
    const st = JSON.parse(zlib.gunzipSync(Buffer.from(gz, 'base64')).toString('utf8'));
    if (!st || !st.users || !st.cards) throw new Error('손상된 백업입니다');
    return st;
  }

  // 가장 최근의 읽을 수 있는 백업 (손상된 것은 건너뜀)
  async function latestValid(from = main) {
    const ks = (await from.keys('bk:')).map(parse).filter(Boolean).sort((a, b) => b.t - a.t);
    for (const x of ks) {
      try { return { state: await load(x.k, from), k: x.k }; } catch { /* 다음 것 */ }
    }
    return null;
  }

  function start() { timer = setInterval(() => snapshot('auto'), intervalSec * 1000); }
  function status() {
    return { intervalSec, count: index.length, lastAt, lastErr, mirror: !!mirror, mirrorLabel: mirror ? mirror.label : null };
  }
  function list() { return index.slice(0, 400); }
  function markCurrent(state) { lastHash = crypto.createHash('sha1').update(JSON.stringify(state)).digest('hex'); }

  return { init, snapshot, load, latestValid, start, status, list, markCurrent, stop: () => clearInterval(timer) };
};
