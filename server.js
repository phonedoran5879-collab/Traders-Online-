// 원화 거래소 - 게임 서버
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const zlib = require('zlib');
const { main: store, mirror } = require('./lib/store');
const createBackup = require('./lib/backup');
const V = require('./lib/vision');

const PORT = process.env.PORT || 3000;
const CFG = {
  SIM_GATE: Number(process.env.SIM_GATE || 0.70),       // 이 이상 닮으면 기존 카드 후보
  LOCAL_MATCH: Number(process.env.LOCAL_MATCH || 0.62), // 국소 차이가 이 이하면 같은 카드
  START_INK: 10000,
  DAILY_INK: 500,
  FEE_MARKET: 0.05, FEE_AUCTION: 0.07, FEE_TRADE: 0.03, ROYALTY: 0.03,
};
const TITLES = [
  { id: 'ember', name: '불씨 수집가', cost: 20 },
  { id: 'curator', name: '큐레이터', cost: 60 },
  { id: 'phoenix', name: '불사조', cost: 120 },
  { id: 'ashking', name: '잿더미의 왕', cost: 300 },
];
const ASH = { '유일': 100, '전설': 30, '희귀': 10, '일반': 3 };

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.json({ limit: '6mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ───────── 상태 ─────────
let S = null;
const feats = {};      // cardId -> 특징
const coarse = {};     // cardId -> 거친 벡터
const imgs = new Map();// cardId -> Buffer
const scans = new Map();
let dirty = false;

const blank = () => ({ users: {}, tokens: {}, cards: {}, copies: {}, listings: {}, auctions: {}, offers: {}, news: [], collector: null, seq: 0 });
const uid = p => p + (++S.seq).toString(36) + crypto.randomBytes(2).toString('hex');
const save = () => { dirty = true; };
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const now = () => Date.now();

class GErr extends Error {}
const fail = m => { throw new GErr(m); };
const need = (c, m) => { if (!c) fail(m); };
const int = (v, lo, hi, name) => {
  const n = Number(v);
  need(Number.isInteger(n) && n >= lo && n <= hi, `${name}은(는) ${lo}~${hi} 사이 정수여야 합니다`);
  return n;
};

const HOLOS = ['none', 'foil', 'rainbow', 'sparkle', 'cosmos', 'gold', 'frame', 'silver', 'rosegold', 'prism', 'aurora', 'radiant',
  'ripple', 'wave', 'scan', 'checker', 'hexa', 'shatter', 'starlight', 'confetti', 'fire', 'ice', 'neon', 'pearl'];
// 예전 카드(홀로 1종)도 같은 모양으로 돌려준다
function holoOf(card) {
  const h = card.holo || {};
  const layers = Array.isArray(h.layers) ? h.layers : (h.type && h.type !== 'none' ? [{ type: h.type, i: h.i ?? 0.8 }] : []);
  return { layers, type: layers[0] ? layers[0].type : 'none', pat: !!h.pat, patTo: h.patTo || 0, fit: h.fit || 'stretch', tile: h.tile || 30 };
}
function rarity(supply) { return supply === 1 ? '유일' : supply <= 10 ? '전설' : supply <= 100 ? '희귀' : '일반'; }
function aliveOf(card) { return card.minted - card.burned; }
function nameOf(id) { return S.users[id] ? S.users[id].name : '?'; }
function serialTag(serial, card) {
  if (serial === 1) return '창작자 번호';
  if (serial === card.supply && card.supply > 1) return '마지막 번호';
  if (/^7+$/.test(String(serial))) return '럭키 7';
  return '';
}
function lastPrice(card) { return card.sales.length ? card.sales[card.sales.length - 1].price : 0; }
function floorPrice(cardId) {
  let f = 0;
  for (const l of Object.values(S.listings)) {
    if (S.copies[l.copyId].cardId === cardId && (!f || l.price < f)) f = l.price;
  }
  return f;
}
function cardSummary(card) {
  return {
    id: card.id, name: card.name, desc: card.desc, tags: card.tags, supply: card.supply,
    minted: card.minted, burned: card.burned, alive: aliveOf(card), rarity: rarity(card.supply),
    mode: card.mode, useSeal: card.useSeal, hint: card.hint, created: card.created,
    creator: nameOf(card.creator), discoverer: card.discoverer ? nameOf(card.discoverer) : null,
    lastPrice: lastPrice(card), high: card.high || 0, floor: floorPrice(card.id),
    holo: holoOf(card),
  };
}
function copySummary(c) {
  const card = S.cards[c.cardId];
  return {
    id: c.id, serial: c.serial, owner: nameOf(c.owner), burned: c.burned,
    locked: c.locked ? c.locked[0] : null, tag: serialTag(c.serial, card),
    last: !c.burned && aliveOf(card) === 1 && card.minted > 1,
    card: cardSummary(card),
  };
}
function news(text, type = 'info') {
  S.news.unshift({ t: now(), text, type });
  if (S.news.length > 150) S.news.length = 150;
  io.emit('news', S.news[0]);
}
function changed() { save(); io.emit('refresh'); }

function mint(card, owner, how) {
  card.minted++;
  const c = { id: uid('c'), cardId: card.id, serial: card.minted, owner, burned: false, locked: null,
    history: [{ uid: owner, t: now(), how }] };
  S.copies[c.id] = c;
  return c;
}
function transfer(copy, to, how, price) {
  copy.owner = to;
  copy.locked = null;
  copy.history.push({ uid: to, t: now(), how, price });
}
function payout(sellerId, card, price, feeRate) {
  const fee = Math.floor(price * feeRate);
  const roy = card.creator !== sellerId ? Math.floor(price * CFG.ROYALTY) : 0;
  S.users[sellerId].ink += price - fee - roy;
  if (roy) {
    const cr = S.users[card.creator];
    cr.ink += roy; cr.royalty = (cr.royalty || 0) + roy;
  }
}
function recordSale(card, copy, price, how) {
  card.sales.push({ t: now(), price, serial: copy.serial, how });
  if (card.sales.length > 300) card.sales.shift();
  if (price > (card.high || 0)) {
    if (card.high) news(`「${card.name}」 #${copy.serial} 최고가 경신: ${price.toLocaleString()} 잉크`, 'record');
    card.high = price;
  } else if (price >= 5000) {
    news(`「${card.name}」 #${copy.serial} ${price.toLocaleString()} 잉크에 ${how}`, 'sale');
  }
}
function ownCopy(user, copyId, allowLocked = false) {
  const c = S.copies[copyId];
  need(c && !c.burned && c.owner === user.id, '내 카드가 아닙니다');
  need(allowLocked || !c.locked, '이미 거래에 묶여 있는 카드입니다');
  return c;
}
function burnCopy(user, c, how) {
  const card = S.cards[c.cardId];
  c.burned = true; c.locked = null;
  c.history.push({ uid: user.id, t: now(), how });
  card.burned++;
  const alive = aliveOf(card);
  if (alive === 1 && card.minted > 1) news(`「${card.name}」이(가) 이제 서버에 단 1장 남았습니다`, 'last');
  if (alive === 0) news(`「${card.name}」의 마지막 사본이 사라졌습니다. 이제 기록으로만 남습니다`, 'extinct');
}

// ───────── 판정 ─────────
function classify(f) {
  const fr = V.rot180(f);
  const cf = V.coarse(f), cr = V.coarse(fr);
  const cands = Object.keys(feats)
    .map(id => ({ id, s: Math.max(V.coarseSim(cf, coarse[id]), V.coarseSim(cr, coarse[id])) }))
    .sort((a, b) => b.s - a.s).slice(0, 8).filter(x => x.s > 0.3);
  let best = { corr: -2, peak: 99 };
  for (const { id } of cands) {
    for (const v of [f, fr]) {
      const r = V.compare(v, feats[id]);
      if (r.corr > best.corr) best = { ...r, id };
    }
  }
  if (best.corr >= CFG.SIM_GATE) {
    return { result: best.peak <= CFG.LOCAL_MATCH ? 'match' : 'forgery', cardId: best.id, corr: best.corr, peak: best.peak };
  }
  return { result: 'new', cardId: null, corr: best.corr, peak: best.peak };
}

// ───────── 인증 ─────────
function hashPass(pass, salt) { return crypto.scryptSync(pass, salt, 32).toString('hex'); }
function auth(req) {
  const u = S.users[S.tokens[req.get('x-token') || '']];
  if (!u) { const e = new GErr('로그인이 필요합니다'); e.code = 401; throw e; }
  return u;
}
const route = fn => (req, res) => {
  try {
    const out = fn(req, res);
    if (out !== undefined) res.json(out);
  } catch (e) {
    if (!(e instanceof GErr)) console.error(e);
    res.status(e.code || 400).json({ error: e instanceof GErr ? e.message : '서버 오류가 났습니다' });
  }
};

app.post('/api/register', route(req => {
  const name = String(req.body.name || '').trim(), pass = String(req.body.pass || '');
  need(/^[가-힣A-Za-z0-9_]{2,12}$/.test(name), '닉네임은 한글·영문·숫자 2~12자');
  need(pass.length >= 4, '비밀번호는 4자 이상');
  need(!Object.values(S.users).some(u => u.name.toLowerCase() === name.toLowerCase()), '이미 있는 닉네임입니다');
  const salt = crypto.randomBytes(8).toString('hex');
  const u = { id: uid('u'), name, salt, pass: hashPass(pass, salt), ink: CFG.START_INK, ash: 0, royalty: 0,
    titles: [], title: '', badges: [], claimed: {}, lastDaily: '', created: now() };
  S.users[u.id] = u;
  const token = crypto.randomBytes(24).toString('hex');
  S.tokens[token] = u.id;
  news(`${name} 님이 거래소에 들어왔습니다`, 'join');
  save();
  return { token };
}));

app.post('/api/login', route(req => {
  const name = String(req.body.name || '').trim(), pass = String(req.body.pass || '');
  const u = Object.values(S.users).find(x => x.name.toLowerCase() === name.toLowerCase());
  need(u && hashPass(pass, u.salt) === u.pass, '닉네임 또는 비밀번호가 틀렸습니다');
  const token = crypto.randomBytes(24).toString('hex');
  S.tokens[token] = u.id;
  save();
  return { token };
}));

app.get('/api/me', route(req => {
  const u = auth(req);
  const copies = Object.values(S.copies).filter(c => c.owner === u.id && !c.burned).map(copySummary);
  const offers = Object.values(S.offers).filter(o => o.status === 'open' && (o.from === u.id || o.to === u.id)).map(offerView);
  return {
    id: u.id, name: u.name, ink: u.ink, ash: u.ash, royalty: u.royalty || 0, title: u.title, titles: u.titles,
    badges: u.badges, dailyReady: u.lastDaily !== today(), copies, offers, titleShop: TITLES,
  };
}));

app.post('/api/daily', route(req => {
  const u = auth(req);
  need(u.lastDaily !== today(), '오늘 보상은 이미 받았습니다');
  u.lastDaily = today(); u.ink += CFG.DAILY_INK;
  changed();
  return { ink: u.ink };
}));

// ───────── 촬영·등록 ─────────
app.post('/api/scan', route(req => {
  const u = auth(req);
  let buf, img;
  try { ({ buf, img } = V.decode(req.body.image)); } catch (e) { fail(e.message); }
  let f;
  try { f = V.features(img); } catch (e) { return { result: 'reject', reason: e.message }; }
  const r = classify(f);
  const scanId = crypto.randomBytes(8).toString('hex');
  scans.set(scanId, { uid: u.id, f, buf, t: now(), ...r });
  for (const [k, v] of scans) if (now() - v.t > 20 * 60e3) scans.delete(k);
  const out = { scanId, result: r.result, score: { corr: +r.corr.toFixed(3), peak: +r.peak.toFixed(3), gate: CFG.SIM_GATE, match: CFG.LOCAL_MATCH } };
  if (r.cardId) {
    const card = S.cards[r.cardId];
    out.card = cardSummary(card);
    if (r.result === 'match') {
      let why = '';
      if (card.mode !== 'field') why = '창작자가 직접 보유·판매하는 카드라 촬영으로는 받을 수 없습니다. 거래소에서 구해 보세요';
      else if (card.minted >= card.supply) why = '발행 수량이 모두 나갔습니다';
      else if (u.claimed[card.id] || card.creator === u.id) why = '이 카드는 이미 한 장 받았습니다 (계정당 1장)';
      out.claimable = !why; out.why = why; out.needSeal = card.useSeal;
    }
  }
  return out;
}));

app.post('/api/claim', route(req => {
  const u = auth(req);
  const sc = scans.get(req.body.scanId);
  need(sc && sc.uid === u.id && sc.result === 'match', '판정 기록이 없습니다. 다시 촬영해 주세요');
  const card = S.cards[sc.cardId];
  need(card.mode === 'field', '촬영으로 받을 수 없는 카드입니다');
  need(card.minted < card.supply, '발행 수량이 모두 나갔습니다');
  need(!u.claimed[card.id] && card.creator !== u.id, '이 카드는 이미 한 장 받았습니다');
  if (card.useSeal) {
    const code = String(req.body.code || '').trim().toUpperCase();
    need(code && card.seals[code] === null, '봉인 코드가 틀렸거나 이미 쓰였습니다');
    card.seals[code] = u.id;
  }
  const c = mint(card, u.id, '발굴');
  u.claimed[card.id] = true;
  scans.delete(req.body.scanId);
  if (!card.discoverer) {
    card.discoverer = u.id;
    u.badges.push(`「${card.name}」 발견자`);
    news(`${u.name} 님이 「${card.name}」의 실물을 처음 찾아냈습니다!`, 'discover');
  } else {
    news(`${u.name} 님이 「${card.name}」 #${c.serial}을(를) 발굴했습니다 (남은 ${card.supply - card.minted}장)`, 'claim');
  }
  changed();
  return { copy: copySummary(c) };
}));

app.post('/api/create', route(req => {
  const u = auth(req);
  const sc = scans.get(req.body.scanId);
  need(sc && sc.uid === u.id && sc.result === 'new', '신규로 판정된 촬영이 아닙니다');
  const again = classify(sc.f); // 그 사이 비슷한 카드가 등록됐는지 다시 확인
  need(again.result === 'new', '방금 비슷한 카드가 먼저 등록되었습니다. 다시 촬영해 주세요');
  const name = String(req.body.name || '').trim();
  need(name.length >= 1 && name.length <= 24, '이름은 1~24자');
  const desc = String(req.body.desc || '').trim().slice(0, 200);
  const tags = String(req.body.tags || '').split(/[,\s#]+/).map(t => t.trim()).filter(Boolean).slice(0, 6).map(t => t.slice(0, 12));
  const supply = int(req.body.supply, 1, 999, '수량');
  const mode = req.body.mode === 'field' ? 'field' : 'creator';
  const useSeal = mode === 'field' && !!req.body.useSeal && supply > 1;
  const hint = mode === 'field' ? String(req.body.hint || '').trim().slice(0, 120) : '';

  // 홀로: 종류·세기·모양 이미지(선택). 등록 후에는 바꿀 수 없다.
  const hb = req.body.holo || {};
  const raw = Array.isArray(hb.layers) ? hb.layers : [{ type: hb.type, i: hb.i }];
  const layers = raw.slice(0, 2)
    .map(l => ({ type: HOLOS.includes(l && l.type) ? l.type : 'none', i: Math.max(0.2, Math.min(1, Number(l && l.i) || 0.8)) }))
    .filter(l => l.type !== 'none');
  need(layers.length < 2 || layers[0].type !== layers[1].type, '같은 홀로를 두 번 겹칠 수 없습니다');
  const holo = {
    layers, type: layers[0] ? layers[0].type : 'none', i: layers[0] ? layers[0].i : 0.8,
    pat: false, patTo: [0, 1, 2].includes(Number(hb.patTo)) ? Number(hb.patTo) : 0,
    fit: hb.fit === 'tile' ? 'tile' : 'stretch',
    tile: Math.max(8, Math.min(100, Math.round(Number(hb.tile) || 30))),
  };
  if (holo.patTo === 1 && layers.length < 2) holo.patTo = 0;
  let holoPattern = null;
  if (layers.length && req.body.holoPattern) {
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.holoPattern));
    need(m, '홀로 모양 이미지는 PNG·JPEG·WEBP만 됩니다');
    need(m[2].length < 3e6, '홀로 모양 이미지가 너무 큽니다 (2MB 이하)');
    holoPattern = req.body.holoPattern; holo.pat = true;
  }
  const card = { id: uid('k'), name, desc, tags, supply, mode, useSeal, hint, creator: u.id, created: now(), holo,
    minted: 0, burned: 0, sales: [], high: 0, discoverer: null, seals: {} };
  S.cards[card.id] = card;
  feats[card.id] = sc.f; coarse[card.id] = V.coarse(sc.f);
  imgs.set(card.id, sc.buf);
  putBoth('feat:' + card.id, V.pack(sc.f));
  putBoth('img:' + card.id, sc.buf.toString('base64'));
  if (holoPattern) { holoImgs.set(card.id, holoPattern); putBoth('holo:' + card.id, holoPattern); }
  scans.delete(req.body.scanId);

  if (mode === 'creator') for (let i = 0; i < supply; i++) mint(card, u.id, '발행');
  else mint(card, u.id, '발행');
  let codes = [];
  if (useSeal) {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    while (codes.length < supply - 1) {
      let c = ''; for (let i = 0; i < 6; i++) c += abc[crypto.randomInt(abc.length)];
      if (!(c in card.seals)) { card.seals[c] = null; codes.push(c); }
    }
  }
  news(`새 카드 「${name}」 등록 · ${rarity(supply)} ${supply}장 · ${mode === 'field' ? '현장 발굴' : '창작자 보유'} · ${u.name}`, 'new');
  changed();
  return { card: cardSummary(card), codes };
}));

const holoImgs = new Map();
app.get('/holo/:id', async (req, res) => {
  let s = holoImgs.get(req.params.id);
  if (!s && S.cards[req.params.id] && S.cards[req.params.id].holo && S.cards[req.params.id].holo.pat) {
    s = await getBoth('holo:' + req.params.id);
    if (s) holoImgs.set(req.params.id, s);
  }
  const m = s && /^data:(image\/[a-z]+);base64,(.+)$/.exec(s);
  if (!m) return res.status(404).end();
  res.set('Content-Type', m[1]).set('Cache-Control', 'public, max-age=31536000, immutable').send(Buffer.from(m[2], 'base64'));
});
app.get('/img/:id', async (req, res) => {
  let b = imgs.get(req.params.id);
  if (!b && S.cards[req.params.id]) {
    const s = await getBoth('img:' + req.params.id);
    if (s) { b = Buffer.from(s, 'base64'); imgs.set(req.params.id, b); }
  }
  if (!b) return res.status(404).end();
  res.set('Content-Type', 'image/jpeg').set('Cache-Control', 'public, max-age=31536000, immutable').send(b);
});

// ───────── 조회 ─────────
app.get('/api/cards', route(req => {
  const q = String(req.query.q || '').trim().toLowerCase();
  let list = Object.values(S.cards).filter(c => !q || c.name.toLowerCase().includes(q) || c.tags.some(t => t.toLowerCase().includes(q)) || nameOf(c.creator).toLowerCase().includes(q)).map(cardSummary);
  const sort = req.query.sort;
  if (sort === 'price') list.sort((a, b) => b.lastPrice - a.lastPrice);
  else if (sort === 'rare') list.sort((a, b) => a.alive - b.alive);
  else list.sort((a, b) => b.created - a.created);
  return list.slice(0, 300);
}));

app.get('/api/card/:id', route(req => {
  const u = auth(req);
  const card = S.cards[req.params.id];
  need(card, '없는 카드입니다');
  const copies = Object.values(S.copies).filter(c => c.cardId === card.id).sort((a, b) => a.serial - b.serial).map(copySummary);
  const listings = Object.values(S.listings).filter(l => S.copies[l.copyId].cardId === card.id).map(listingView);
  const auctions = Object.values(S.auctions).filter(a => S.copies[a.copyId].cardId === card.id).map(auctionView);
  const out = { card: cardSummary(card), copies, sales: card.sales.slice(-60), listings, auctions };
  if (card.creator === u.id && card.useSeal) out.seals = Object.entries(card.seals).map(([code, by]) => ({ code, usedBy: by ? nameOf(by) : null }));
  return out;
}));

app.get('/api/copy/:id', route(req => {
  auth(req);
  const c = S.copies[req.params.id];
  need(c, '없는 사본입니다');
  return { copy: copySummary(c), history: c.history.map(h => ({ name: nameOf(h.uid), t: h.t, how: h.how, price: h.price })) };
}));

app.get('/api/user/:name', route(req => {
  auth(req);
  const u = Object.values(S.users).find(x => x.name === req.params.name);
  need(u, '없는 유저입니다');
  return {
    name: u.name, title: u.title, badges: u.badges, royalty: u.royalty || 0,
    copies: Object.values(S.copies).filter(c => c.owner === u.id && !c.burned).map(copySummary),
    created: Object.values(S.cards).filter(c => c.creator === u.id).map(cardSummary),
  };
}));

app.get('/api/news', route(() => S.news.slice(0, 80)));

// ───────── 거래소 ─────────
function listingView(l) { return { id: l.id, price: l.price, seller: nameOf(l.seller), created: l.created, copy: copySummary(S.copies[l.copyId]) }; }
function auctionView(a) {
  return { id: a.id, start: a.start, buyout: a.buyout, end: a.end, topBid: a.topBid, topBidder: a.topBidder ? nameOf(a.topBidder) : null,
    bids: a.bids.length, minNext: minBid(a), seller: nameOf(a.seller), copy: copySummary(S.copies[a.copyId]) };
}
function minBid(a) { return a.topBid ? a.topBid + Math.max(1, Math.ceil(a.topBid * 0.05)) : a.start; }

app.get('/api/market', route(req => {
  auth(req);
  return {
    listings: Object.values(S.listings).sort((a, b) => b.created - a.created).map(listingView),
    auctions: Object.values(S.auctions).sort((a, b) => a.end - b.end).map(auctionView),
    fees: { market: CFG.FEE_MARKET, auction: CFG.FEE_AUCTION, trade: CFG.FEE_TRADE, royalty: CFG.ROYALTY },
  };
}));

app.post('/api/list', route(req => {
  const u = auth(req);
  const c = ownCopy(u, req.body.copyId);
  const price = int(req.body.price, 1, 1e9, '가격');
  const l = { id: uid('l'), copyId: c.id, seller: u.id, price, created: now() };
  S.listings[l.id] = l; c.locked = 'L:' + l.id;
  changed();
  return { ok: true };
}));

app.post('/api/unlist', route(req => {
  const u = auth(req);
  const l = S.listings[req.body.listingId];
  need(l && l.seller === u.id, '내 판매 등록이 아닙니다');
  S.copies[l.copyId].locked = null; delete S.listings[l.id];
  changed();
  return { ok: true };
}));

app.post('/api/buy', route(req => {
  const u = auth(req);
  const l = S.listings[req.body.listingId];
  need(l, '이미 팔렸거나 내려간 물건입니다');
  need(l.seller !== u.id, '내 물건은 살 수 없습니다');
  need(u.ink >= l.price, '잉크가 부족합니다');
  const c = S.copies[l.copyId], card = S.cards[c.cardId];
  u.ink -= l.price;
  delete S.listings[l.id];
  transfer(c, u.id, '구매', l.price);
  payout(l.seller, card, l.price, CFG.FEE_MARKET);
  recordSale(card, c, l.price, '거래');
  changed();
  return { ok: true, ink: u.ink };
}));

// ───────── 경매 ─────────
app.post('/api/auction', route(req => {
  const u = auth(req);
  const c = ownCopy(u, req.body.copyId);
  const start = int(req.body.start, 1, 1e9, '시작가');
  const buyout = req.body.buyout ? int(req.body.buyout, start + 1, 1e9, '즉시 구매가') : 0;
  const minutes = int(req.body.minutes, 1, 1440, '기간(분)');
  const a = { id: uid('a'), copyId: c.id, seller: u.id, start, buyout, end: now() + minutes * 60e3, bids: [], topBid: 0, topBidder: null };
  S.auctions[a.id] = a; c.locked = 'A:' + a.id;
  const card = S.cards[c.cardId];
  news(`「${card.name}」 #${c.serial} 경매 시작 · 시작가 ${start.toLocaleString()} 잉크`, 'auction');
  changed();
  return { ok: true };
}));

function settle(a) {
  delete S.auctions[a.id];
  const c = S.copies[a.copyId], card = S.cards[c.cardId];
  if (a.topBidder) {
    transfer(c, a.topBidder, '경매 낙찰', a.topBid);
    payout(a.seller, card, a.topBid, CFG.FEE_AUCTION);
    recordSale(card, c, a.topBid, '낙찰');
    news(`「${card.name}」 #${c.serial} 경매 종료 · ${nameOf(a.topBidder)} 님이 ${a.topBid.toLocaleString()} 잉크에 낙찰`, 'auction');
  } else {
    c.locked = null;
  }
}

app.post('/api/bid', route(req => {
  const u = auth(req);
  const a = S.auctions[req.body.auctionId];
  need(a && a.end > now(), '끝났거나 없는 경매입니다');
  need(a.seller !== u.id, '내 경매에는 입찰할 수 없습니다');
  let amount = int(req.body.amount, 1, 1e9, '입찰가');
  const isBuyout = a.buyout && amount >= a.buyout;
  if (isBuyout) amount = a.buyout;
  else need(amount >= minBid(a), `최소 ${minBid(a).toLocaleString()} 잉크부터 입찰할 수 있습니다`);
  const refund = a.topBidder === u.id ? a.topBid : 0;
  need(u.ink + refund >= amount, '잉크가 부족합니다');
  if (a.topBidder) S.users[a.topBidder].ink += a.topBid; // 이전 최고 입찰 환불
  u.ink -= amount;
  a.topBid = amount; a.topBidder = u.id;
  a.bids.push({ uid: u.id, amount, t: now() });
  if (isBuyout) settle(a);
  else if (a.end - now() < 60e3) a.end = now() + 60e3; // 마감 직전 입찰 시 1분 연장
  changed();
  return { ok: true, ink: u.ink };
}));

setInterval(() => {
  if (!S) return;
  let any = false;
  for (const a of Object.values(S.auctions)) if (a.end <= now()) { settle(a); any = true; }
  if (any) changed();
}, 2000);

// ───────── 1:1 교환 ─────────
function offerView(o) {
  return { id: o.id, from: nameOf(o.from), to: nameOf(o.to), giveInk: o.giveInk, wantInk: o.wantInk, t: o.t, note: o.note,
    give: o.give.map(id => copySummary(S.copies[id])), want: o.want.map(id => copySummary(S.copies[id])) };
}

app.post('/api/offer', route(req => {
  const u = auth(req);
  const to = Object.values(S.users).find(x => x.name === String(req.body.to || ''));
  need(to && to.id !== u.id, '교환 상대를 찾을 수 없습니다');
  const give = [...new Set(req.body.give || [])].slice(0, 20), want = [...new Set(req.body.want || [])].slice(0, 20);
  const giveInk = int(req.body.giveInk || 0, 0, 1e9, '주는 잉크'), wantInk = int(req.body.wantInk || 0, 0, 1e9, '받는 잉크');
  need(give.length || giveInk, '줄 것을 하나 이상 고르세요');
  need(want.length || wantInk, '받을 것을 하나 이상 고르세요');
  const gc = give.map(id => ownCopy(u, id));
  for (const id of want) { const c = S.copies[id]; need(c && !c.burned && c.owner === to.id, '상대가 가진 카드가 아닙니다'); }
  need(u.ink >= giveInk, '잉크가 부족합니다');
  const o = { id: uid('o'), from: u.id, to: to.id, give, want, giveInk, wantInk, status: 'open', t: now(), note: String(req.body.note || '').slice(0, 80) };
  u.ink -= giveInk; // 보관
  gc.forEach(c => { c.locked = 'O:' + o.id; });
  S.offers[o.id] = o;
  io.emit('offer', { to: to.name, from: u.name });
  changed();
  return { ok: true };
}));

function closeOffer(o, status) {
  o.status = status;
  S.users[o.from].ink += o.giveInk;
  o.give.forEach(id => { const c = S.copies[id]; if (c.locked === 'O:' + o.id) c.locked = null; });
  delete S.offers[o.id];
}

app.post('/api/offer/respond', route(req => {
  const u = auth(req);
  const o = S.offers[req.body.offerId];
  need(o && o.status === 'open', '없는 제안입니다');
  if (req.body.cancel) { need(o.from === u.id, '내 제안이 아닙니다'); closeOffer(o, 'cancel'); changed(); return { ok: true }; }
  need(o.to === u.id, '나에게 온 제안이 아닙니다');
  if (!req.body.accept) { closeOffer(o, 'decline'); changed(); return { ok: true }; }
  const wc = o.want.map(id => ownCopy(u, id));
  need(u.ink >= o.wantInk, '잉크가 부족합니다');
  const from = S.users[o.from];
  o.give.forEach(id => transfer(S.copies[id], u.id, '교환'));
  wc.forEach(c => transfer(c, from.id, '교환'));
  u.ink += o.giveInk - Math.floor(o.giveInk * CFG.FEE_TRADE);
  u.ink -= o.wantInk;
  from.ink += o.wantInk - Math.floor(o.wantInk * CFG.FEE_TRADE);
  o.status = 'done'; delete S.offers[o.id];
  news(`${from.name} 님과 ${u.name} 님의 교환이 성사되었습니다 (카드 ${o.give.length + o.want.length}장)`, 'trade');
  changed();
  return { ok: true };
}));

// ───────── 소각·의뢰·칭호 ─────────
app.post('/api/burn', route(req => {
  const u = auth(req);
  const c = ownCopy(u, req.body.copyId);
  const card = S.cards[c.cardId];
  const gain = ASH[rarity(card.supply)];
  burnCopy(u, c, '소각');
  u.ash += gain;
  changed();
  return { ash: u.ash, gain };
}));

function collector() {
  if (S.collector && S.collector.date === today()) return S.collector;
  const pool = Object.values(S.cards).filter(c => aliveOf(c) > 0);
  const orders = [];
  for (let i = 0; i < 3 && pool.length; i++) {
    const card = pool.splice(crypto.randomInt(pool.length), 1)[0];
    const base = lastPrice(card) || floorPrice(card.id) || { '유일': 5000, '전설': 1500, '희귀': 600, '일반': 300 }[rarity(card.supply)];
    orders.push({ id: uid('q'), cardId: card.id, reward: Math.max(300, Math.round(base * 1.4)), filledBy: null });
  }
  S.collector = { date: today(), orders };
  save();
  return S.collector;
}
app.get('/api/collector', route(req => {
  auth(req);
  return collector().orders.map(o => ({ ...o, filledBy: o.filledBy ? nameOf(o.filledBy) : null, card: cardSummary(S.cards[o.cardId]) }));
}));
app.post('/api/deliver', route(req => {
  const u = auth(req);
  const o = collector().orders.find(x => x.id === req.body.orderId);
  need(o && !o.filledBy, '이미 마감된 의뢰입니다');
  const c = ownCopy(u, req.body.copyId);
  need(c.cardId === o.cardId, '의뢰한 카드가 아닙니다');
  burnCopy(u, c, '수집가 납품');
  u.ink += o.reward; o.filledBy = u.id;
  news(`${u.name} 님이 수집가에게 「${S.cards[c.cardId].name}」을(를) 납품하고 ${o.reward.toLocaleString()} 잉크를 받았습니다`, 'quest');
  changed();
  return { ink: u.ink };
}));

app.post('/api/title', route(req => {
  const u = auth(req);
  const t = TITLES.find(x => x.id === req.body.id);
  if (!req.body.id) { u.title = ''; changed(); return { ok: true }; }
  need(t, '없는 칭호입니다');
  if (!u.titles.includes(t.id)) {
    need(u.ash >= t.cost, '재가 부족합니다');
    u.ash -= t.cost; u.titles.push(t.id);
  }
  u.title = t.name;
  changed();
  return { ok: true };
}));

app.get('/api/rank', route(req => {
  auth(req);
  const users = Object.values(S.users);
  const value = {};
  for (const c of Object.values(S.copies)) if (!c.burned) value[c.owner] = (value[c.owner] || 0) + lastPrice(S.cards[c.cardId]);
  return {
    collectors: users.map(u => ({ name: u.name, title: u.title, v: value[u.id] || 0 })).sort((a, b) => b.v - a.v).slice(0, 20),
    creators: users.map(u => ({ name: u.name, title: u.title, v: u.royalty || 0 })).filter(x => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 20),
    rich: users.map(u => ({ name: u.name, title: u.title, v: u.ink })).sort((a, b) => b.v - a.v).slice(0, 20),
  };
}));

app.get('/healthz', (req, res) => res.send('ok'));

// ───────── 저장 도우미 (주 저장소 + 백업 미러) ─────────
function putBoth(k, v) {
  store.set(k, v).catch(e => console.error('[store]', k, e.message));
  if (mirror) mirror.set(k, v).catch(e => console.error('[mirror]', k, e.message));
}
async function getBoth(k) {
  let v = await store.get(k).catch(() => null);
  if (!v && mirror) {
    v = await mirror.get(k).catch(() => null);
    if (v) store.set(k, v).catch(() => {}); // 주 저장소에 없던 것을 되살림
  }
  return v;
}
async function loadFeats() {
  for (const k of Object.keys(feats)) { delete feats[k]; delete coarse[k]; }
  for (const id of Object.keys(S.cards)) {
    const p = await getBoth('feat:' + id);
    if (p) { feats[id] = V.unpack(p); coarse[id] = V.coarse(feats[id]); }
    else console.warn('[boot] 특징 데이터 없음:', id);
  }
}
async function writeState() {
  const json = JSON.stringify(S);
  await store.set('state', json);
}

// ───────── 자동 백업 ─────────
const BACKUP_SEC = Math.max(3, Number(process.env.BACKUP_SEC || 10));
const backup = createBackup({ main: store, mirror, getState: () => S, intervalSec: BACKUP_SEC });

// ───────── 관리자 (백업 목록·수동 백업·복원·내보내기·가져오기) ─────────
const ADMIN_KEY = process.env.ADMIN_KEY || '';
function admin(req) {
  if (!ADMIN_KEY) fail('서버에 ADMIN_KEY 환경 변수를 먼저 설정하세요');
  const k = req.get('x-admin') || '';
  if (k.length !== ADMIN_KEY.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(ADMIN_KEY))) {
    const e = new GErr('관리자 키가 틀렸습니다'); e.code = 403; throw e;
  }
}
const aroute = fn => async (req, res) => {
  try { admin(req); res.json(await fn(req, res)); }
  catch (e) { if (!(e instanceof GErr)) console.error(e); res.status(e.code || 400).json({ error: e.message }); }
};
app.get('/api/admin/status', aroute(async () => ({
  backup: backup.status(), list: backup.list(),
  counts: { users: Object.keys(S.users).length, cards: Object.keys(S.cards).length, copies: Object.keys(S.copies).length },
  persistent: require('./lib/store').persistent,
  thresholds: { SIM_GATE: CFG.SIM_GATE, LOCAL_MATCH: CFG.LOCAL_MATCH },
})));
app.post('/api/admin/backup', aroute(async () => {
  await writeState();
  const r = await backup.snapshot('manual');
  need(r, '백업에 실패했습니다');
  return r;
}));
async function replaceState(next, why) {
  await backup.snapshot('before-restore');
  S = next;
  await loadFeats();
  await writeState();
  backup.markCurrent(S);
  news(`운영자가 서버를 ${why} 시점으로 되돌렸습니다`, 'system');
  save();
  io.emit('reload');
}
app.get('/api/admin/cards', aroute(async () =>
  Object.values(S.cards).sort((a, b) => b.created - a.created).map(cardSummary)));
// 카드 삭제: 사본·판매·경매·교환·의뢰를 모두 정리하고 돈은 돌려준다.
// 이미지·특징 데이터는 저장소에 남겨서, 삭제 전 백업으로 복원하면 카드가 그대로 돌아온다.
app.post('/api/admin/card/delete', aroute(async req => {
  const card = S.cards[req.body.id];
  need(card, '없는 카드입니다');
  await writeState();
  await backup.snapshot('before-delete');
  const ids = new Set(Object.values(S.copies).filter(c => c.cardId === card.id).map(c => c.id));
  for (const l of Object.values(S.listings)) if (ids.has(l.copyId)) delete S.listings[l.id];
  let refunds = 0;
  for (const a of Object.values(S.auctions)) if (ids.has(a.copyId)) {
    if (a.topBidder) { S.users[a.topBidder].ink += a.topBid; refunds++; }
    delete S.auctions[a.id];
  }
  for (const o of Object.values(S.offers)) if (o.give.some(x => ids.has(x)) || o.want.some(x => ids.has(x))) { closeOffer(o, 'cancel'); refunds++; }
  if (S.collector) S.collector.orders = S.collector.orders.filter(o => o.cardId !== card.id);
  for (const id of ids) delete S.copies[id];
  for (const u of Object.values(S.users)) if (u.claimed) delete u.claimed[card.id];
  delete S.cards[card.id]; delete feats[card.id]; delete coarse[card.id];
  imgs.delete(card.id); holoImgs.delete(card.id);
  news(`운영자가 「${card.name}」 카드를 삭제했습니다 (사본 ${ids.size}장 회수)`, 'system');
  changed();
  return { ok: true, copies: ids.size, refunds };
}));
app.post('/api/admin/restore', aroute(async req => {
  const k = String(req.body.k || '');
  need(/^bk:\d+:/.test(k), '백업을 고르세요');
  let st;
  try { st = await backup.load(k); } catch (e) {
    need(mirror, e.message);
    st = await backup.load(k, mirror);
  }
  await replaceState(st, new Date(+k.split(':')[1] + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 19));
  return { ok: true };
}));
// 전체 내보내기: 상태 + 모든 카드의 특징 데이터 + 이미지 (gzip)
app.get('/api/admin/export', async (req, res) => {
  try { admin(req); } catch (e) { return res.status(e.code || 400).json({ error: e.message }); }
  const out = { v: 1, at: Date.now(), state: S, feats: {}, imgs: {} };
  for (const id of Object.keys(S.cards)) {
    out.feats[id] = await getBoth('feat:' + id);
    out.imgs[id] = await getBoth('img:' + id);
    if (S.cards[id].holo && S.cards[id].holo.pat) { out.holos = out.holos || {}; out.holos[id] = await getBoth('holo:' + id); }
  }
  const gz = zlib.gzipSync(JSON.stringify(out));
  res.set('Content-Type', 'application/gzip')
    .set('Content-Disposition', `attachment; filename="wonhwa-full-${new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json.gz"`)
    .send(gz);
});
app.post('/api/admin/import', express.raw({ type: '*/*', limit: '500mb' }), aroute(async req => {
  let data;
  try { data = JSON.parse(zlib.gunzipSync(req.body).toString('utf8')); } catch { fail('전체 백업 파일(.json.gz)이 아닙니다'); }
  need(data && data.state && data.state.users && data.state.cards, '손상된 백업 파일입니다');
  for (const [id, v] of Object.entries(data.feats || {})) if (v) { await store.set('feat:' + id, v); if (mirror) await mirror.set('feat:' + id, v).catch(() => {}); }
  for (const [id, v] of Object.entries(data.holos || {})) if (v) { await store.set('holo:' + id, v); holoImgs.delete(id); if (mirror) await mirror.set('holo:' + id, v).catch(() => {}); }
  for (const [id, v] of Object.entries(data.imgs || {})) if (v) { await store.set('img:' + id, v); imgs.delete(id); if (mirror) await mirror.set('img:' + id, v).catch(() => {}); }
  await replaceState(data.state, '가져온 백업 파일');
  return { ok: true, cards: Object.keys(S.cards).length };
}));

// ───────── 시작 ─────────
async function loadState() {
  const tryParse = s => { try { const o = JSON.parse(s); return o && o.users && o.cards ? o : null; } catch { return null; } };
  const raw = await store.get('state').catch(() => null);
  let st = tryParse(raw);
  if (st) return st;
  if (raw) console.warn('[boot] 저장된 상태가 손상되어 백업에서 복구합니다');
  let b = await backup.latestValid(store);
  if (b) { console.warn('[boot] 백업에서 복구:', b.k); return b.state; }
  if (mirror) {
    st = tryParse(await mirror.get('state').catch(() => null));
    if (st) { console.warn('[boot] 미러의 상태로 복구'); return st; }
    b = await backup.latestValid(mirror);
    if (b) { console.warn('[boot] 미러 백업에서 복구:', b.k); return b.state; }
  }
  return blank();
}

let closing = false;
async function shutdown(sig) {
  if (closing) return;
  closing = true;
  console.log(`[${sig}] 종료 전 저장·백업`);
  try { await writeState(); await backup.snapshot('shutdown'); } catch (e) { console.error(e.message); }
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

(async () => {
  await store.init();
  if (mirror) await mirror.init();
  await backup.init();
  S = await loadState();
  await loadFeats();
  setInterval(async () => {
    if (!dirty || closing) return;
    dirty = false;
    try { await writeState(); } catch (e) { dirty = true; console.error('[save]', e.message); }
  }, 1000);
  backup.start();
  server.listen(PORT, () => console.log(`원화 거래소 서버 :${PORT} · 카드 ${Object.keys(S.cards).length}장 · 자동 백업 ${BACKUP_SEC}초마다${mirror ? ' (미러 포함)' : ''}`));
})();
