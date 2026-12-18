// 원화 거래소 - 클라이언트
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Number(n || 0).toLocaleString();
const RC = { '유일': 'r-u', '전설': 'r-l', '희귀': 'r-r', '일반': 'r-c' };
let TOKEN = localStorage.getItem('wh_token');
let ME = null, VIEW = 'market', marketTab = 'buy', rankTab = 'collectors', cardQ = '', cardSort = 'new';

// ───────── 공통 ─────────
async function api(path, body) {
  const r = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-token': TOKEN || '' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({ error: '서버 응답을 읽지 못했습니다' }));
  if (r.status === 401) { logout(); throw new Error(j.error); }
  if (!r.ok) throw new Error(j.error || '오류');
  if (body && navigator.vibrate) navigator.vibrate(12);
  return j;
}
let ADMIN = localStorage.getItem('wh_admin') || '';
async function adminApi(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'x-admin': ADMIN }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({ error: '서버 응답을 읽지 못했습니다' }));
  if (!r.ok) throw new Error(j.error || '오류');
  return j;
}
function toast(msg) {
  const d = document.createElement('div'); d.textContent = msg;
  $('#toast').prepend(d); setTimeout(() => d.remove(), 4000);
}
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };
function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return '방금'; if (s < 3600) return Math.floor(s / 60) + '분 전';
  if (s < 86400) return Math.floor(s / 3600) + '시간 전'; return Math.floor(s / 86400) + '일 전';
}
function left(end) {
  const s = Math.max(0, Math.floor((end - Date.now()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
  return (h ? h + '시간 ' : '') + (h || m ? m + '분 ' : '') + ss + '초';
}
function cardHTML(card, copy, extra = '') {
  const badge = copy && copy.last ? '최후의 1장' : copy && copy.tag ? copy.tag : card.alive === 0 ? '사라짐' : '';
  const lock = copy && copy.locked ? { L: '판매 중', A: '경매 중', O: '교환 대기' }[copy.locked] : '';
  const ha = Holo.holoParts(card);
  return `<div class="tcard ${RC[card.rarity]} ${ha.cls} ${extra}" data-card="${card.id}" ${copy ? `data-copy="${copy.id}"` : ''}>
    ${ha.outer}<div class="art"><img loading="lazy" src="/img/${card.id}" alt="" draggable="false">${ha.inner}</div>
    <div class="meta"><b>${esc(card.name)}</b><span>${copy ? `#${copy.serial}/${card.supply}` : `${card.alive}/${card.supply}`}</span></div>
    ${badge ? `<div class="badge">${badge}</div>` : ''}${lock ? `<div class="lock">${lock}</div>` : ''}</div>`;
}
const MODALS = [];
function modal(html, opt = {}) {
  const m = document.createElement('div');
  m.className = 'modal' + (opt.wide ? ' wide' : '') + (opt.cls ? ' ' + opt.cls : '');
  m.innerHTML = `<div class="sheet"><div class="grab"></div><button class="x" title="닫기 (Esc)">×</button>${html}</div>`;
  m.addEventListener('click', e => { if (e.target === m || e.target.classList.contains('x')) closeModal(m); });
  $('#modals').append(m);
  if (!MODALS.length) history.pushState({ modal: 1 }, ''); // 뒤로가기 버튼으로 닫을 수 있게
  MODALS.push(m);
  // 모바일: 손잡이를 잡고 아래로 쓸어 닫기
  const sheet = m.querySelector('.sheet'), grab = m.querySelector('.grab');
  let y0 = null;
  grab.onpointerdown = e => { y0 = e.clientY; grab.setPointerCapture(e.pointerId); sheet.style.transition = 'none'; };
  grab.onpointermove = e => { if (y0 !== null) sheet.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; };
  grab.onpointerup = grab.onpointercancel = e => {
    if (y0 === null) return;
    const dy = e.clientY - y0; y0 = null; sheet.style.transition = ''; sheet.style.transform = '';
    if (dy > 90) closeModal(m);
  };
  return m;
}
function dropModal(m) {
  const i = MODALS.indexOf(m); if (i < 0) return;
  MODALS.splice(i, 1);
  if (m.onclose) m.onclose();
  m.parentNode && m.parentNode.removeChild(m);
}
let ignorePop = false;
function closeModal(m) {
  if (!MODALS.includes(m)) return;
  dropModal(m);
  if (!MODALS.length && history.state && history.state.modal) { ignorePop = true; history.back(); }
}
window.addEventListener('popstate', () => {
  if (ignorePop) { ignorePop = false; return; }
  const m = MODALS[MODALS.length - 1];
  if (!m) return;
  dropModal(m);
  if (MODALS.length) history.pushState({ modal: 1 }, '');
});
function closeAll() {
  while (MODALS.length) dropModal(MODALS[MODALS.length - 1]);
  if (history.state && history.state.modal) { ignorePop = true; history.back(); }
}

// ───────── 로그인 ─────────
function logout() { TOKEN = null; localStorage.removeItem('wh_token'); $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); }
async function enter(path) {
  const j = await api(path, { name: $('#lname').value, pass: $('#lpass').value });
  TOKEN = j.token; localStorage.setItem('wh_token', TOKEN);
  await socket.on('reload', () => location.reload());

// ───────── 키보드 (PC) ─────────
const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
document.addEventListener('keydown', e => {
  const top = MODALS[MODALS.length - 1];
  if (e.key === 'Escape' && top) { e.preventDefault(); closeModal(top); return; }
  if (top && top.onkey && !typing()) { top.onkey(e); return; }
  if (top || typing() || e.ctrlKey || e.metaKey || e.altKey || $('#app').classList.contains('hidden')) return;
  const tabs = { '1': 'market', '2': 'cards', '3': 'mine', '4': 'news' };
  if (tabs[e.key]) go(tabs[e.key]);
  else if (e.key === 'c' || e.key === 'C') openCapture();
  else if (e.key === '/') { e.preventDefault(); if (VIEW !== 'cards') { go('cards'); setTimeout(() => $('#cq')?.focus(), 400); } else $('#cq')?.focus(); }
  else if (e.key === '?') showKeys();
});
document.addEventListener('keyup', e => { const top = MODALS[MODALS.length - 1]; if (top && top.onkeyup) top.onkeyup(e); });
function showKeys() {
  modal(`<h3>단축키</h3><div class="keylist">
    <div><kbd>1</kbd>~<kbd>4</kbd><span>거래소 · 도감 · 내 카드 · 소식</span></div>
    <div><kbd>C</kbd><span>원화 촬영 / 이미지 열기</span></div>
    <div><kbd>Ctrl</kbd>+<kbd>V</kbd><span>복사한 그림 바로 등록 (화면 캡처 등)</span></div>
    <div><kbd>/</kbd><span>카드 검색</span></div>
    <div><kbd>Esc</kbd><span>창 닫기</span></div>
    <div><kbd>←↑→↓</kbd><span>모서리 1px 이동 (<kbd>Shift</kbd> 10px)</span></div>
    <div><kbd>Tab</kbd><span>다음 모서리</span></div>
    <div><kbd>Space</kbd><span>미리보기에서 원본 비교</span></div>
    <div><kbd>Enter</kbd><span>다음 단계 / 판정</span></div></div>`);
}
$('#keysBtn').onclick = showKeys;

// ───────── 이미지 끌어놓기 · 붙여넣기 ─────────
function captureFile(file) {
  if (!ME) return;
  const top = MODALS[MODALS.length - 1];
  if (top && top.querySelector('#cs1') && !top.querySelector('#cs1').classList.contains('hidden')) loadPhoto(top, file);
  else { closeAll(); setTimeout(() => openCapture(file), 50); }
}
window.addEventListener('paste', e => {
  if (typing()) return;
  const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (item) { e.preventDefault(); captureFile(item.getAsFile()); }
});
let dragN = 0;
window.addEventListener('dragenter', e => { if ([...e.dataTransfer.types].includes('Files')) { dragN++; document.body.classList.add('dragging'); } });
window.addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault(); dragN = 0; document.body.classList.remove('dragging');
  const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
  if (f) captureFile(f);
});

boot();
}
$('#btnLogin').onclick = guard(() => enter('/api/login'));
$('#btnReg').onclick = guard(() => enter('/api/register'));
['#lname', '#lpass'].forEach(q => $(q).onkeydown = e => { if (e.key === 'Enter') $('#btnLogin').click(); });

async function boot() {
  if (!TOKEN) return logout();
  try { await refreshMe(); } catch { return; }
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  selectTab(VIEW);
  render();
}
async function refreshMe() {
  ME = await api('/api/me');
  $('#wInk').textContent = num(ME.ink); $('#wAsh').textContent = num(ME.ash);
  const inc = ME.offers.filter(o => o.to === ME.name).length;
  const mine = document.querySelector('.tabs [data-v=mine]');
  mine.querySelector('.dot')?.remove();
  if (inc) mine.insertAdjacentHTML('beforeend', `<span class="dot">${inc}</span>`);
}

function go(v) {
  if (v === 'capture') return openCapture();
  VIEW = v; localStorage.setItem('wh_view', v);
  selectTab(v);
  window.scrollTo(0, 0);
  render();
}
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => go(b.dataset.v));
VIEW = localStorage.getItem('wh_view') || 'market';

let renderBusy = false, renderAgain = false;
async function render() {
  if (renderBusy) { renderAgain = true; return; }
  renderBusy = true;
  try {
    await refreshMe();
    const v = $('#view');
    if (VIEW === 'market') v.innerHTML = await viewMarket();
    else if (VIEW === 'cards') v.innerHTML = await viewCards();
    else if (VIEW === 'mine') v.innerHTML = await viewMine();
    else if (VIEW === 'news') v.innerHTML = await viewNews();
    bindView();
  } catch (e) { toast(e.message); }
  renderBusy = false;
  if (renderAgain) { renderAgain = false; render(); }
}

// ───────── 거래소 ─────────
async function viewMarket() {
  const m = await api('/api/market');
  const seg = `<div class="seg"><button data-mt="buy" class="${marketTab === 'buy' ? 'on' : ''}">즉시 구매 ${m.listings.length}</button><button data-mt="auction" class="${marketTab === 'auction' ? 'on' : ''}">경매 ${m.auctions.length}</button></div>`;
  if (marketTab === 'buy') {
    const rows = m.listings.map(l => `<div class="item"><div class="thumb">${cardHTML(l.copy.card, l.copy)}</div><div class="body">
      <b>${esc(l.copy.card.name)} <span class="rar ${l.copy.card.rarity}">${l.copy.card.rarity}</span></b>
      <div class="muted">#${l.copy.serial}/${l.copy.card.supply} · 판매자 <a class="u" data-user="${esc(l.seller)}">${esc(l.seller)}</a>${l.copy.card.lastPrice ? ` · 최근가 ${num(l.copy.card.lastPrice)}` : ''}</div>
      <div class="row" style="margin-top:6px"><span class="price">${num(l.price)} 잉크</span>${l.seller === ME.name ? `<button class="sm" data-unlist="${l.id}">내리기</button>` : `<button class="sm gold" data-buy="${l.id}" data-p="${l.price}">구매</button>`}</div>
      </div></div>`).join('');
    return seg + (rows || '<div class="empty">판매 중인 카드가 없습니다.<br>내 카드에서 판매를 등록해 보세요.</div>') + `<p class="muted">수수료: 판매 ${m.fees.market * 100}% · 원작자 로열티 ${m.fees.royalty * 100}%</p>`;
  }
  const rows = m.auctions.map(a => `<div class="item"><div class="thumb">${cardHTML(a.copy.card, a.copy)}</div><div class="body">
    <b>${esc(a.copy.card.name)} <span class="rar ${a.copy.card.rarity}">${a.copy.card.rarity}</span></b>
    <div class="muted">#${a.copy.serial}/${a.copy.card.supply} · 출품 ${esc(a.seller)} · 입찰 ${a.bids}회 · <span data-end="${a.end}">${left(a.end)}</span> 남음</div>
    <div class="muted">${a.topBid ? `최고 <span class="price">${num(a.topBid)}</span> (${esc(a.topBidder)})` : `시작가 <span class="price">${num(a.start)}</span>`}${a.buyout ? ` · 즉시 ${num(a.buyout)}` : ''}</div>
    ${a.seller === ME.name ? '' : `<div class="row" style="margin-top:6px"><input type="number" inputmode="numeric" value="${a.minNext}" id="bid-${a.id}"><button class="sm gold" data-bid="${a.id}">입찰</button></div>`}
    </div></div>`).join('');
  return seg + (rows || '<div class="empty">진행 중인 경매가 없습니다.</div>') + `<p class="muted">마감 1분 안에 입찰이 들어오면 1분 연장됩니다. 낙찰 수수료 ${m.fees.auction * 100}%.</p>`;
}

// ───────── 도감 ─────────
async function viewCards() {
  const list = await api(`/api/cards?q=${encodeURIComponent(cardQ)}&sort=${cardSort}`);
  return `<div class="row"><input id="cq" placeholder="이름·태그·창작자 검색" value="${esc(cardQ)}"><select id="cs" style="flex:.5">
    <option value="new" ${cardSort === 'new' ? 'selected' : ''}>최신</option><option value="price" ${cardSort === 'price' ? 'selected' : ''}>시세</option><option value="rare" ${cardSort === 'rare' ? 'selected' : ''}>희소</option></select></div>
    <h2>등록된 카드 ${list.length}종</h2>
    <div class="grid">${list.map(c => cardHTML(c)).join('') || '<div class="empty">아직 등록된 카드가 없습니다. 첫 원화를 찍어 보세요!</div>'}</div>`;
}

// ───────── 내 카드 ─────────
async function viewMine() {
  const m = ME;
  const inc = m.offers.filter(o => o.to === m.name), out = m.offers.filter(o => o.from === m.name);
  const offerHTML = o => `<div class="panel"><div class="muted">${o.from === m.name ? `${esc(o.to)} 님에게 보낸 제안` : `<a class="u" data-user="${esc(o.from)}">${esc(o.from)}</a> 님의 제안`} · ${ago(o.t)}</div>
    ${o.note ? `<div style="margin:6px 0">“${esc(o.note)}”</div>` : ''}
    <div class="cmp"><div><div class="muted">${esc(o.from)} 님이 줌</div><div class="pick">${o.give.map(c => cardHTML(c.card, c)).join('')}</div>${o.giveInk ? `<div class="price">+${num(o.giveInk)} 잉크</div>` : ''}</div>
    <div><div class="muted">${esc(o.to)} 님이 줌</div><div class="pick">${o.want.map(c => cardHTML(c.card, c)).join('')}</div>${o.wantInk ? `<div class="price">+${num(o.wantInk)} 잉크</div>` : ''}</div></div>
    <div class="row" style="margin-top:8px">${o.to === m.name ? `<button class="gold sm" data-acc="${o.id}">수락</button><button class="sm" data-dec="${o.id}">거절</button>` : `<button class="sm" data-cancel="${o.id}">제안 취소</button>`}</div></div>`;
  return `<div class="panel"><div class="row" style="justify-content:space-between"><div><b style="font-size:18px">${esc(m.name)}</b> ${m.title ? `<span class="rar 전설">${esc(m.title)}</span>` : ''}</div>
      ${m.dailyReady ? '<button class="gold sm" id="daily" style="flex:none">출석 보상 500</button>' : '<span class="muted" style="flex:none">오늘 출석 완료</span>'}</div>
      <div class="stats" style="margin-top:10px"><div><b>${num(m.ink)}</b><span>잉크</span></div><div><b>${num(m.ash)}</b><span>재</span></div><div><b>${m.copies.length}</b><span>보유 카드</span></div><div><b>${num(m.royalty)}</b><span>로열티 수입</span></div></div>
      ${m.badges.length ? `<div class="muted" style="margin-top:8px">배지: ${m.badges.map(esc).join(' · ')}</div>` : ''}</div>
    <div class="row"><button id="newOffer">교환 제안하기</button><button id="myGallery">내 진열장 보기</button></div>
    ${inc.length ? `<h2>받은 교환 제안 ${inc.length}</h2>${inc.map(offerHTML).join('')}` : ''}
    ${out.length ? `<h2>보낸 교환 제안 ${out.length}</h2>${out.map(offerHTML).join('')}` : ''}
    <h2>보유 카드 ${m.copies.length}장</h2>
    <div class="grid">${m.copies.sort((a, b) => a.card.name.localeCompare(b.card.name) || a.serial - b.serial).map(c => cardHTML(c.card, c, 'mine')).join('') || '<div class="empty">카드가 없습니다. 촬영하거나 거래소에서 사 보세요.</div>'}</div>
    <h2>칭호 상점 (재로 구매)</h2>
    <div class="panel">${m.titleShop.map(t => `<div class="row" style="margin:4px 0"><span>${t.name}</span><span class="muted" style="flex:.6">${m.titles.includes(t.id) ? '보유' : t.cost + ' 재'}</span>
      <button class="sm" data-title="${t.id}" ${m.title === t.name ? 'disabled' : ''}>${m.titles.includes(t.id) ? (m.title === t.name ? '장착 중' : '장착') : '구매'}</button></div>`).join('')}
      ${m.title ? '<button class="sm" data-title="" style="margin-top:6px">칭호 해제</button>' : ''}<p class="muted">카드를 소각하면 등급에 따라 재를 얻습니다 (유일 100 · 전설 30 · 희귀 10 · 일반 3).</p></div>
    <div class="row" style="margin-top:16px"><button class="sm" id="logout">로그아웃</button><button class="sm ${ADMIN ? 'red' : ''}" id="adminBtn">${ADMIN ? '관리자 모드 끄기' : '관리자 모드'}</button></div>
    ${ADMIN ? '<p class="muted">관리자 모드: 카드 정보 화면 맨 아래에 삭제 버튼이 보입니다. 백업·복원은 <a class="u" href="/admin.html" target="_blank">관리 페이지</a>에서.</p>' : ''}`;
}

// ───────── 소식 ─────────
async function viewNews() {
  const [q, n, r] = await Promise.all([api('/api/collector'), api('/api/news'), api('/api/rank')]);
  const myByCard = {};
  ME.copies.forEach(c => { if (!c.locked) (myByCard[c.card.id] = myByCard[c.card.id] || []).push(c); });
  const orders = q.map(o => `<div class="item"><div class="thumb">${cardHTML(o.card)}</div><div class="body"><b>「${esc(o.card.name)}」 아무 번호 1장</b>
    <div>보상 <span class="price">${num(o.reward)} 잉크</span></div>
    <div class="muted">${o.filledBy ? `${esc(o.filledBy)} 님이 납품 완료` : '납품한 카드는 소각됩니다 (먼저 납품한 1명만)'}</div>
    ${!o.filledBy && myByCard[o.cardId] ? `<button class="sm gold" data-deliver="${o.id}" data-copy="${myByCard[o.cardId][0].id}" style="margin-top:6px">#${myByCard[o.cardId][0].serial} 납품</button>` : ''}</div></div>`).join('');
  const lists = { collectors: ['수집가 (보유 카드 시세 합)', r.collectors], creators: ['창작자 (로열티 수입)', r.creators], rich: ['잉크 부자', r.rich] };
  const [ttl, rows] = lists[rankTab];
  return `<h2>오늘의 수집가 의뢰</h2>${orders || '<div class="empty">의뢰할 카드가 아직 없습니다.</div>'}
    <h2>랭킹</h2><div class="seg">${Object.keys(lists).map(k => `<button data-rk="${k}" class="${k === rankTab ? 'on' : ''}">${lists[k][0].split(' ')[0]}</button>`).join('')}</div>
    <div class="panel"><div class="muted">${ttl}</div>${rows.map((x, i) => `<div class="row" style="margin:6px 0"><span style="flex:.15">${i + 1}</span><a class="u" data-user="${esc(x.name)}">${esc(x.name)}</a><span class="muted">${esc(x.title)}</span><span class="price" style="text-align:right">${num(x.v)}</span></div>`).join('') || '<div class="muted">아직 없음</div>'}</div>
    <h2>시장 소식</h2>${n.map(x => `<div class="news ${x.type}"><time>${ago(x.t)}</time>${esc(x.text)}</div>`).join('') || '<div class="empty">조용합니다.</div>'}`;
}

// ───────── 화면 이벤트 ─────────
function bindView() {
  const v = $('#view');
  v.querySelectorAll('[data-mt]').forEach(b => b.onclick = () => { marketTab = b.dataset.mt; render(); });
  v.querySelectorAll('[data-rk]').forEach(b => b.onclick = () => { rankTab = b.dataset.rk; render(); });
  v.querySelectorAll('[data-buy]').forEach(b => b.onclick = guard(async () => {
    if (!confirm(`${num(b.dataset.p)} 잉크에 구매할까요?`)) return;
    await api('/api/buy', { listingId: b.dataset.buy }); toast('구매했습니다'); render();
  }));
  v.querySelectorAll('[id^=bid-]').forEach(i => i.onkeydown = e => { if (e.key === 'Enter') v.querySelector(`[data-bid="${i.id.slice(4)}"]`).click(); });
  v.querySelectorAll('[data-unlist]').forEach(b => b.onclick = guard(async () => { await api('/api/unlist', { listingId: b.dataset.unlist }); render(); }));
  v.querySelectorAll('[data-bid]').forEach(b => b.onclick = guard(async () => {
    const amount = Number($('#bid-' + b.dataset.bid).value);
    await api('/api/bid', { auctionId: b.dataset.bid, amount }); toast('입찰했습니다'); render();
  }));
  v.querySelectorAll('[data-acc],[data-dec],[data-cancel]').forEach(b => b.onclick = guard(async e => {
    e.stopPropagation();
    const id = b.dataset.acc || b.dataset.dec || b.dataset.cancel;
    if (b.dataset.acc && !confirm('교환을 수락할까요?')) return;
    await api('/api/offer/respond', { offerId: id, accept: !!b.dataset.acc, cancel: !!b.dataset.cancel });
    toast(b.dataset.acc ? '교환 완료!' : '처리했습니다'); render();
  }));
  v.querySelectorAll('[data-deliver]').forEach(b => b.onclick = guard(async e => {
    e.stopPropagation();
    if (!confirm('납품하면 이 카드는 소각됩니다. 진행할까요?')) return;
    await api('/api/deliver', { orderId: b.dataset.deliver, copyId: b.dataset.copy }); toast('납품 완료!'); render();
  }));
  v.querySelectorAll('[data-title]').forEach(b => b.onclick = guard(async () => { await api('/api/title', { id: b.dataset.title }); render(); }));
  v.querySelectorAll('[data-user]').forEach(a => a.onclick = e => { e.stopPropagation(); openUser(a.dataset.user); });
  v.querySelectorAll('.tcard').forEach(t => t.onclick = () => {
    if (t.classList.contains('mine')) openMyCopy(t.dataset.copy); else openCard(t.dataset.card);
  });
  const cq = $('#cq'); if (cq) { cq.onchange = () => { cardQ = cq.value; render(); }; $('#cs').onchange = e => { cardSort = e.target.value; render(); }; }
  const d = $('#daily'); if (d) d.onclick = guard(async () => { await api('/api/daily', {}); toast('출석 보상 500 잉크!'); render(); });
  const no = $('#newOffer'); if (no) no.onclick = () => openOffer();
  const mg = $('#myGallery'); if (mg) mg.onclick = () => openUser(ME.name);
  const lo = $('#logout'); if (lo) lo.onclick = logout;
  const ab = $('#adminBtn'); if (ab) ab.onclick = guard(async () => {
    if (ADMIN) { ADMIN = ''; localStorage.removeItem('wh_admin'); toast('관리자 모드를 껐습니다'); return render(); }
    const k = prompt('관리자 키 (서버 환경 변수 ADMIN_KEY)'); if (!k) return;
    ADMIN = k;
    try { await adminApi('/api/admin/status'); } catch (e) { ADMIN = ''; throw e; }
    localStorage.setItem('wh_admin', k); toast('관리자 모드를 켰습니다'); render();
  });
}
setInterval(() => document.querySelectorAll('[data-end]').forEach(s => { s.textContent = left(+s.dataset.end); }), 1000);

// ───────── 카드 상세 ─────────
function spark(sales) {
  if (sales.length < 2) return '<div class="muted">거래가 더 쌓이면 시세 그래프가 보입니다.</div>';
  const ps = sales.map(s => s.price), mx = Math.max(...ps), mn = Math.min(...ps), W = 300, H = 60;
  const pts = ps.map((p, i) => `${(i / (ps.length - 1) * W).toFixed(1)},${(H - 4 - (mx === mn ? .5 : (p - mn) / (mx - mn)) * (H - 8)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="#d9a752" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="row muted"><span>최저 ${num(mn)}</span><span style="text-align:right">최고 ${num(mx)}</span></div>`;
}
// ───────── 3D 카드 보기 ─────────
const c3tools = (full = true) => `<div class="c3-tools"><button class="sm" data-act="flip">↻ 뒤집기</button><button class="sm" data-act="spin">⟳ 한 바퀴</button>${full ? '<button class="sm gold" data-act="full">⤢ 크게 돌려 보기</button>' : ''}</div>`;
function bindC3Tools(root, c3, card, copy) {
  root.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
    const a = b.dataset.act;
    if (a === 'flip') c3.flip(); else if (a === 'spin') c3.spin(); else if (a === 'zoom') c3.resetZoom();
    else if (a === 'full') openInspector(card, copy);
    else if (a === 'gyro') { const ok = await c3.gyro(); toast(ok ? '휴대폰을 기울여 보세요' : '기울기 센서를 쓸 수 없습니다'); if (ok) b.disabled = true; }
  });
}
function mountC3(m, card, copy, size) {
  const host = m.querySelector('.c3host');
  const c3 = new Holo.Card3D(host, { card, copy, size, auto: true });
  const prev = m.onclose; m.onclose = () => { c3.destroy(); if (prev) prev(); };
  bindC3Tools(host.nextElementSibling, c3, card, copy);
  return c3;
}
function openInspector(card, copy) {
  const m = modal(`<div class="c3host"></div><div class="c3-tools">
      <button class="sm" data-act="flip">↻ 뒤집기</button><button class="sm" data-act="spin">⟳ 한 바퀴</button>
      ${IS_TOUCH ? '<button class="sm" data-act="gyro">기울여서 보기</button>' : ''}<button class="sm" data-act="zoom">원래 크기</button></div>
    <div class="insp-hint">${IS_TOUCH ? '끌어서 돌리기 · 세게 밀면 휙 돌아가요 · 두 번 탭하면 뒤집기 · 두 손가락으로 확대' : '끌어서 돌리기 · 마우스를 올리면 기울어져요 · 휠로 확대 · 더블클릭 또는 <kbd>F</kbd> 뒤집기 · <kbd>Space</kbd> 한 바퀴 · <kbd>0</kbd> 원래 크기'}</div>`, { cls: 'insp' });
  const c3 = new Holo.Card3D(m.querySelector('.c3host'), { card, copy });
  m.onclose = () => c3.destroy();
  bindC3Tools(m.querySelector('.c3-tools'), c3, card, copy);
  m.onkey = e => {
    if (e.key === 'f' || e.key === 'F') c3.flip();
    else if (e.code === 'Space') { e.preventDefault(); c3.spin(); }
    else if (e.key === '0') c3.resetZoom();
  };
}
const openCard = guard(async id => {
  const d = await api('/api/card/' + id);
  const c = d.card;
  const m = modal(`<h3>${esc(c.name)} <span class="rar ${c.rarity}">${c.rarity}</span></h3>
    <div class="c3host"></div>${c3tools()}
    ${c.desc ? `<p>${esc(c.desc)}</p>` : ''}${c.tags.length ? `<p class="muted">${c.tags.map(t => '#' + esc(t)).join(' ')}</p>` : ''}
    <div class="stats"><div><b>${c.supply}</b><span>발행 한도</span></div><div><b>${c.minted}</b><span>발행됨</span></div><div><b>${c.alive}</b><span>현존</span></div><div><b>${num(c.lastPrice)}</b><span>최근가</span></div></div>
    <p class="muted">창작자 <a class="u" data-user="${esc(c.creator)}">${esc(c.creator)}</a> · ${c.mode === 'field' ? '현장 발굴' : '창작자 보유'}${c.useSeal ? ' · 봉인 코드' : ''}${c.discoverer ? ` · 발견자 ${esc(c.discoverer)}` : ''}</p>
    ${c.mode === 'field' && c.minted < c.supply ? `<div class="panel">실물을 찾아 촬영하면 남은 ${c.supply - c.minted}장 중 1장을 받을 수 있습니다.${c.hint ? `<br><b>힌트:</b> ${esc(c.hint)}` : ''}</div>` : ''}
    <h2>시세</h2>${spark(d.sales)}
    ${d.listings.length ? `<h2>판매 중</h2>${d.listings.map(l => `<div class="row" style="margin:6px 0"><span>#${l.copy.serial} · ${esc(l.seller)}</span><span class="price">${num(l.price)}</span>${l.seller === ME.name ? '<span></span>' : `<button class="sm gold" data-buy2="${l.id}" data-p="${l.price}">구매</button>`}</div>`).join('')}` : ''}
    ${d.auctions.length ? `<h2>경매 중</h2>${d.auctions.map(a => `<div class="muted">#${a.copy.serial} · 현재 ${num(a.topBid || a.start)} · <span data-end="${a.end}">${left(a.end)}</span> 남음 (거래소 탭에서 입찰)</div>`).join('')}` : ''}
    ${d.seals ? `<h2>봉인 코드 (창작자만 보임)</h2><p class="muted">실물 카드 뒷면에 하나씩 적어 주세요. 촬영 + 코드가 맞아야 발굴됩니다.</p><div class="codes">${d.seals.map(s => `<span class="${s.usedBy ? 'used' : ''}" title="${esc(s.usedBy || '')}">${s.code}</span>`).join('')}</div>` : ''}
    <h2>사본 ${d.copies.length}장</h2>
    ${d.copies.map(x => `<div class="row" style="margin:5px 0;font-size:14px"><span style="flex:.4">#${x.serial}</span><span>${x.burned ? '<span class="muted">소각됨</span>' : `<a class="u" data-user="${esc(x.owner)}">${esc(x.owner)}</a>`}</span><span class="muted">${x.last ? '최후의 1장' : x.tag}</span><button class="sm" data-hist="${x.id}">이력</button></div>`).join('')}
    ${ADMIN ? `<div class="panel" style="margin-top:18px;border-color:var(--red)"><b>관리자</b><p class="muted">이 카드와 모든 사본(${d.copies.length}장)이 서버에서 사라집니다. 판매·경매·교환은 취소되고 묶인 잉크는 돌려줍니다. 삭제 직전 상태는 자동 백업됩니다.</p><button class="red" id="adminDel" style="width:100%">카드 삭제</button></div>` : ''}`);
  mountC3(m, c, null, 250);
  const del = m.querySelector('#adminDel');
  if (del) del.onclick = guard(async () => {
    if (!confirm(`「${c.name}」 카드를 서버에서 완전히 지울까요?\n사본 ${d.copies.length}장이 모두 사라집니다.`)) return;
    if (prompt(`확인을 위해 카드 이름을 그대로 입력하세요: ${c.name}`) !== c.name) return toast('이름이 달라서 취소했습니다');
    const r = await adminApi('/api/admin/card/delete', { id: c.id });
    toast(`삭제했습니다 (사본 ${r.copies}장 회수)`); closeModal(m); render();
  });
  m.querySelectorAll('[data-user]').forEach(a => a.onclick = () => openUser(a.dataset.user));
  m.querySelectorAll('[data-hist]').forEach(b => b.onclick = () => openHistory(b.dataset.hist));
  m.querySelectorAll('[data-buy2]').forEach(b => b.onclick = guard(async () => {
    if (!confirm(`${num(b.dataset.p)} 잉크에 구매할까요?`)) return;
    await api('/api/buy', { listingId: b.dataset.buy2 }); toast('구매했습니다'); closeModal(m); render();
  }));
});
const openHistory = guard(async id => {
  const d = await api('/api/copy/' + id);
  modal(`<h3>「${esc(d.copy.card.name)}」 #${d.copy.serial} 소유 계보</h3>
    <div class="hist">${d.history.map(h => `<div><b>${esc(h.name)}</b> · ${h.how}${h.price ? ` · ${num(h.price)} 잉크` : ''} <span class="muted">${ago(h.t)}</span></div>`).join('')}</div>`);
});
const openUser = guard(async name => {
  const d = await api('/api/user/' + encodeURIComponent(name));
  const m = modal(`<h3>${esc(d.name)}의 진열장 ${d.title ? `<span class="rar 전설">${esc(d.title)}</span>` : ''}</h3>
    ${d.badges.length ? `<p class="muted">${d.badges.map(esc).join(' · ')}</p>` : ''}
    <div class="row"><span class="muted">보유 ${d.copies.length}장 · 창작 ${d.created.length}종 · 로열티 ${num(d.royalty)}</span>${d.name !== ME.name ? '<button class="sm gold" id="offerTo" style="flex:none">교환 제안</button>' : ''}</div>
    <h2>보유 카드</h2><div class="grid">${d.copies.map(c => cardHTML(c.card, c)).join('') || '<div class="muted">없음</div>'}</div>
    <h2>창작한 카드</h2><div class="grid">${d.created.map(c => cardHTML(c)).join('') || '<div class="muted">없음</div>'}</div>`);
  m.querySelectorAll('.tcard').forEach(t => t.onclick = () => openCard(t.dataset.card));
  const ot = m.querySelector('#offerTo'); if (ot) ot.onclick = () => { closeModal(m); openOffer(d.name); };
});

// ───────── 내 사본 행동 ─────────
function openMyCopy(copyId) {
  const c = ME.copies.find(x => x.id === copyId);
  if (!c) return;
  const card = c.card;
  const lockMsg = c.locked ? `<div class="result bad">지금 ${{ L: '판매 중', A: '경매 중', O: '교환 제안에 묶여' }[c.locked]}입니다. 먼저 해제해야 다른 행동을 할 수 있습니다.</div>` : '';
  const m = modal(`<h3>${esc(card.name)} #${c.serial}/${card.supply}</h3>
    <div class="c3host"></div>${c3tools()}
    <div class="row"><button id="info">카드 정보</button><button id="hist">소유 계보</button></div>
    ${lockMsg}${c.locked ? '' : `
    <h2>판매 등록</h2><div class="row"><input id="sp" type="number" inputmode="numeric" placeholder="가격 (잉크)" value="${card.lastPrice || card.floor || ''}"><button class="gold" id="sell" style="flex:.5">등록</button></div>
    <div class="chips">${card.lastPrice ? `<button class="sm" data-pset="${card.lastPrice}">최근가 ${num(card.lastPrice)}</button>` : ''}${card.floor ? `<button class="sm" data-pset="${Math.max(1, card.floor - 1)}">최저가보다 1 싸게</button>` : ''}<button class="sm" data-pmul="0.9">-10%</button><button class="sm" data-pmul="1.1">+10%</button><button class="sm" data-pmul="1.5">+50%</button></div>
    <h2>경매 출품</h2><div class="row"><input id="as" type="number" inputmode="numeric" placeholder="시작가"><input id="ab" type="number" inputmode="numeric" placeholder="즉시가(선택)"></div>
    <div class="row" style="margin-top:6px"><select id="am"><option value="10">10분</option><option value="60" selected>1시간</option><option value="360">6시간</option><option value="1440">24시간</option></select><button class="gold" id="auc">출품</button></div>
    <h2>소각</h2><p class="muted">이 사본은 영원히 사라지고 「${esc(card.name)}」의 현존 수가 줄어듭니다. 재 ${{ '유일': 100, '전설': 30, '희귀': 10, '일반': 3 }[card.rarity]}개를 얻습니다.</p>
    <button class="red" id="burn">소각하기</button>`}`);
  mountC3(m, card, c, 220);
  m.querySelector('#info').onclick = () => openCard(card.id);
  m.querySelector('#hist').onclick = () => openHistory(c.id);
  if (c.locked) return;
  const sp = m.querySelector('#sp');
  m.querySelectorAll('[data-pset]').forEach(b => b.onclick = () => { sp.value = b.dataset.pset; });
  m.querySelectorAll('[data-pmul]').forEach(b => b.onclick = () => { sp.value = Math.max(1, Math.round((Number(sp.value) || card.lastPrice || 100) * Number(b.dataset.pmul))); });
  sp.onkeydown = e => { if (e.key === 'Enter') m.querySelector('#sell').click(); };
  m.querySelector('#sell').onclick = guard(async () => { await api('/api/list', { copyId, price: Number(m.querySelector('#sp').value) }); toast('판매 등록했습니다'); closeModal(m); render(); });
  m.querySelector('#auc').onclick = guard(async () => {
    await api('/api/auction', { copyId, start: Number(m.querySelector('#as').value), buyout: Number(m.querySelector('#ab').value) || 0, minutes: Number(m.querySelector('#am').value) });
    toast('경매를 시작했습니다'); closeModal(m); render();
  });
  m.querySelector('#burn').onclick = guard(async () => {
    if (!confirm(`「${card.name}」 #${c.serial}을(를) 영원히 소각할까요? 되돌릴 수 없습니다.`)) return;
    const r = await api('/api/burn', { copyId }); toast(`소각 완료 · 재 +${r.gain}`); closeModal(m); render();
  });
}

// ───────── 교환 제안 ─────────
const openOffer = guard(async (target = '') => {
  const m = modal(`<h3>교환 제안</h3><div class="row"><input id="ot" placeholder="상대 닉네임" value="${esc(target)}"><button id="og" style="flex:.4">불러오기</button></div><div id="ob"></div>`);
  const load = guard(async () => {
    const name = m.querySelector('#ot').value.trim();
    const u = await api('/api/user/' + encodeURIComponent(name));
    if (u.name === ME.name) throw new Error('자기 자신과는 교환할 수 없습니다');
    const mine = ME.copies.filter(c => !c.locked), theirs = u.copies.filter(c => !c.locked);
    m.querySelector('#ob').innerHTML = `<h2>내가 줄 것</h2><div class="pick" id="pg">${mine.map(c => cardHTML(c.card, c)).join('') || '<span class="muted">줄 수 있는 카드 없음</span>'}</div>
      <label>함께 줄 잉크</label><input id="gi" type="number" inputmode="numeric" value="0">
      <h2>${esc(u.name)} 님에게 받을 것</h2><div class="pick" id="pw">${theirs.map(c => cardHTML(c.card, c)).join('') || '<span class="muted">거래 가능한 카드 없음</span>'}</div>
      <label>함께 받을 잉크</label><input id="wi" type="number" inputmode="numeric" value="0">
      <label>한마디 (선택)</label><input id="on" maxlength="80">
      <button class="gold" id="send" style="width:100%;margin-top:14px">제안 보내기</button>
      <p class="muted">보내는 동안 내 카드와 잉크는 묶여 있다가, 거절·취소되면 돌아옵니다. 잉크 교환 수수료 3%.</p>`;
    m.querySelectorAll('.pick .tcard').forEach(t => t.onclick = () => t.classList.toggle('sel'));
    m.querySelector('#send').onclick = guard(async () => {
      const sel = id => [...m.querySelectorAll(`#${id} .tcard.sel`)].map(t => t.dataset.copy);
      await api('/api/offer', { to: u.name, give: sel('pg'), want: sel('pw'), giveInk: Number(m.querySelector('#gi').value) || 0, wantInk: Number(m.querySelector('#wi').value) || 0, note: m.querySelector('#on').value });
      toast('교환 제안을 보냈습니다'); closeModal(m); render();
    });
  });
  m.querySelector('#og').onclick = load;
  if (target) load();
});

// ───────── 촬영 · 보정 · 판정 · 등록 ─────────
const OW = 540, OH = 756;
const IS_TOUCH = matchMedia('(pointer: coarse)').matches;
let CAP_MODE = localStorage.getItem('wh_capmode') || 'drawing';

function openCapture(file) {
  const webcam = !IS_TOUCH && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
  const m = modal(`<h3>원화 촬영</h3><div id="cs1">
    <p>카드나 화면 속 그림을 정면에서, 그림이 꽉 차게 찍어 주세요. 그림자나 조명 반사는 자동으로 지워 드려요.</p>
    <div class="row wrap">
      ${IS_TOUCH ? '<button class="gold" id="cam">카메라로 찍기</button>' : ''}
      ${webcam ? '<button class="gold" id="web">웹캠으로 찍기</button>' : ''}
      <button id="gal">${IS_TOUCH ? '사진 고르기' : '이미지 파일 열기'}</button>
    </div>
    ${IS_TOUCH ? '' : '<div class="drop" id="drop">여기에 이미지를 끌어다 놓거나 <b>Ctrl+V</b>로 붙여 넣으세요<br><span class="muted">디지털 드로잉은 화면 캡처를 붙여 넣으면 가장 깨끗합니다</span></div>'}
    <input type="file" accept="image/*" capture="environment" id="fcam" class="hidden"><input type="file" accept="image/*" id="fgal" class="hidden">
    <p class="muted">같은 그림이 이미 등록돼 있으면 그 카드로 인식되고, 조금이라도 다르면 위조로 판정되어 등록되지 않습니다.</p></div>
    <div id="cs2"></div>`, { wide: true, kind: 'capture' });
  const cam = m.querySelector('#cam'); if (cam) cam.onclick = () => m.querySelector('#fcam').click();
  const web = m.querySelector('#web'); if (web) web.onclick = () => openWebcam(m);
  m.querySelector('#gal').onclick = () => m.querySelector('#fgal').click();
  const onFile = e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadPhoto(m, f); };
  m.querySelector('#fcam').onchange = onFile; m.querySelector('#fgal').onchange = onFile;
  const drop = m.querySelector('#drop');
  if (drop) drop.onclick = () => m.querySelector('#fgal').click();
  if (file) loadPhoto(m, file);
  return m;
}
function showStep1(m) { m.querySelector('#cs2').innerHTML = ''; m.querySelector('#cs1').classList.remove('hidden'); }

async function openWebcam(m) {
  const box = m.querySelector('#cs2');
  m.querySelector('#cs1').classList.add('hidden');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: 'environment' } }); }
  catch { toast('웹캠을 열 수 없습니다. 브라우저의 카메라 권한을 확인해 주세요'); return showStep1(m); }
  box.innerHTML = `<video autoplay playsinline muted style="width:100%;border-radius:10px;background:#000"></video>
    <div class="row" style="margin-top:8px"><button class="gold" id="snap">찍기 <kbd>Space</kbd></button><button id="cancel">취소</button></div>`;
  const v = box.querySelector('video'); v.srcObject = stream;
  const stop = () => stream.getTracks().forEach(t => t.stop());
  m.onclose = stop;
  box.querySelector('#cancel').onclick = () => { stop(); showStep1(m); };
  const snap = () => {
    if (!v.videoWidth) return;
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0); stop(); m.onkey = null; fitSource(m, c);
  };
  box.querySelector('#snap').onclick = snap;
  m.onkey = e => { if (e.code === 'Space') { e.preventDefault(); snap(); } };
}

function loadPhoto(m, file) {
  if (!file.type || !file.type.startsWith('image/')) return toast('이미지 파일이 아닙니다');
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0); URL.revokeObjectURL(img.src); fitSource(m, c);
  };
  img.onerror = () => toast('사진을 열 수 없습니다');
  img.src = URL.createObjectURL(file);
}
function fitSource(m, c) {
  const k = Math.min(1, 2000 / Math.max(c.width, c.height));
  const src = document.createElement('canvas');
  src.width = Math.round(c.width * k); src.height = Math.round(c.height * k);
  src.getContext('2d').drawImage(c, 0, 0, src.width, src.height);
  cornerEditor(m, src);
}

// 테두리 색과 다른 영역에서 x+y, x-y 극값으로 네 꼭짓점을 찾는다 (기울어진 카드도 OK)
function guessCorners(src) {
  const s = Math.min(1, 220 / Math.max(src.width, src.height));
  const w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const lum = i => d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11;
  const border = [];
  for (let x = 0; x < w; x++) border.push(lum(x * 4), lum(((h - 1) * w + x) * 4));
  for (let y = 0; y < h; y++) border.push(lum(y * w * 4), lum((y * w + w - 1) * 4));
  border.sort((a, b) => a - b);
  const bg = border[border.length >> 1];
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = Math.abs(lum(i * 4) - bg) > 40 ? 1 : 0;
  let tl = null, tr = null, br = null, bl = null, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (!mask[i] || mask[i - 1] + mask[i + 1] + mask[i - w] + mask[i + w] < 3) continue;
    n++;
    if (!tl || x + y < tl[0] + tl[1]) tl = [x, y];
    if (!br || x + y > br[0] + br[1]) br = [x, y];
    if (!tr || x - y > tr[0] - tr[1]) tr = [x, y];
    if (!bl || y - x > bl[1] - bl[0]) bl = [x, y];
  }
  let quad = [tl, tr, br, bl];
  const ok = n > w * h * 0.05 && tl && Math.hypot(br[0] - tl[0], br[1] - tl[1]) > Math.hypot(w, h) * 0.3;
  // 그림이 사진 전체를 채우면(화면 캡처 등) 가장자리를 그대로 쓴다
  if (!ok) quad = n > w * h * 0.6 ? [[0, 0], [w, 0], [w, h], [0, h]] : [[w * .08, h * .08], [w * .92, h * .08], [w * .92, h * .92], [w * .08, h * .92]];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (ok && dist(quad[0], quad[1]) > dist(quad[1], quad[2]) * 1.15) quad = [quad[3], quad[0], quad[1], quad[2]];
  return quad.map(([x, y]) => [x / s, y / s]);
}

function cornerEditor(m, src) {
  const box = m.querySelector('#cs2');
  m.querySelector('#cs1').classList.add('hidden');
  box.innerHTML = `<p>네 점을 <b>그림(카드)의 모서리</b>에 맞춰 주세요. 노란 두 점이 그림의 위쪽입니다.</p>
    <canvas id="ed"></canvas>
    ${IS_TOUCH ? '' : '<p class="muted keys">점을 클릭해 고르고 <kbd>←↑→↓</kbd> 1px, <kbd>Shift</kbd>+방향키 10px, <kbd>Tab</kbd> 다음 점, <kbd>R</kbd> 방향 돌리기, <kbd>F</kbd> 전체 선택, <kbd>Enter</kbd> 다음</p>'}
    <div class="row wrap" style="margin-top:8px"><button id="rot">↻ 방향 돌리기</button><button id="full">사진 전체</button><button id="redo">다시 찍기</button></div>
    <button class="gold" id="next" style="width:100%;margin-top:8px">다음: 2D 변환 미리보기</button>`;
  const cv = box.querySelector('#ed'), g = cv.getContext('2d');
  const maxW = Math.min(box.clientWidth || 340, 760);
  const k = Math.min(maxW / src.width, (window.innerHeight * (IS_TOUCH ? 0.55 : 0.62)) / src.height);
  cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
  let pts = guessCorners(src), drag = -1, sel = 0, finger = null;
  const draw = () => {
    g.drawImage(src, 0, 0, cv.width, cv.height);
    g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, 0, cv.width, cv.height);
    g.save(); g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)); g.closePath(); g.clip();
    g.drawImage(src, 0, 0, cv.width, cv.height); g.restore();
    g.strokeStyle = '#d9a752'; g.lineWidth = 2; g.beginPath();
    pts.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)); g.closePath(); g.stroke();
    pts.forEach(([x, y], i) => {
      g.beginPath(); g.arc(x * k, y * k, IS_TOUCH ? 13 : 9, 0, 7);
      g.fillStyle = i < 2 ? 'rgba(217,167,82,.9)' : 'rgba(255,255,255,.8)'; g.fill();
      if (i === sel && !IS_TOUCH) { g.strokeStyle = '#ff5a4a'; g.lineWidth = 2.5; g.stroke(); }
    });
    const show = drag >= 0 ? drag : (!IS_TOUCH ? sel : -1);
    if (show >= 0) { // 확대경
      const [px, py] = pts[show], Lz = IS_TOUCH ? 120 : 140, R = (IS_TOUCH ? 36 : 28) / k;
      const fx = finger ? finger[0] : px * k;
      const lx = fx < cv.width / 2 ? cv.width - Lz - 8 : 8;
      g.save(); g.beginPath(); g.rect(lx, 8, Lz, Lz); g.clip();
      g.drawImage(src, px - R, py - R, R * 2, R * 2, lx, 8, Lz, Lz);
      g.strokeStyle = '#ff5a4a'; g.lineWidth = 1; g.beginPath(); g.moveTo(lx + Lz / 2, 8); g.lineTo(lx + Lz / 2, 8 + Lz); g.moveTo(lx, 8 + Lz / 2); g.lineTo(lx + Lz, 8 + Lz / 2); g.stroke();
      g.restore(); g.strokeStyle = '#fff'; g.strokeRect(lx, 8, Lz, Lz);
    }
  };
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  const clampPt = (x, y) => [Math.max(0, Math.min(src.width, x)), Math.max(0, Math.min(src.height, y))];
  let offset = [0, 0];
  cv.onpointerdown = e => {
    const [x, y] = pos(e);
    let best = -1, bd = 1e9;
    pts.forEach(([px, py], i) => { const dd = Math.hypot(px * k - x, py * k - y); if (dd < bd) { bd = dd; best = i; } });
    if (bd < (IS_TOUCH ? 60 : 40)) {
      drag = sel = best; finger = [x, y];
      offset = [pts[best][0] - x / k, pts[best][1] - y / k]; // 손가락에 가려지지 않게 잡은 위치 차이 유지
      cv.setPointerCapture(e.pointerId); draw();
    }
  };
  cv.onpointermove = e => {
    if (drag < 0) { if (!IS_TOUCH) { const [x, y] = pos(e); cv.style.cursor = pts.some(([px, py]) => Math.hypot(px * k - x, py * k - y) < 40) ? 'grab' : 'default'; } return; }
    const [x, y] = pos(e); finger = [x, y];
    pts[drag] = clampPt(x / k + offset[0], y / k + offset[1]); draw();
  };
  cv.onpointerup = cv.onpointercancel = () => { drag = -1; finger = null; draw(); };
  const rotate = () => { pts = [pts[3], pts[0], pts[1], pts[2]]; draw(); };
  const full = () => { pts = [[0, 0], [src.width, 0], [src.width, src.height], [0, src.height]]; draw(); };
  box.querySelector('#rot').onclick = rotate;
  box.querySelector('#full').onclick = full;
  box.querySelector('#redo').onclick = () => { m.onkey = null; showStep1(m); };
  const next = () => { m.onkey = null; previewStep(m, src, pts.map(p => p.slice())); };
  box.querySelector('#next').onclick = next;
  m.onkey = e => {
    const step = e.shiftKey ? 10 : 1, mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (mv) { e.preventDefault(); pts[sel] = clampPt(pts[sel][0] + mv[0] / k * (k < 1 ? k : 1), pts[sel][1] + mv[1] / k * (k < 1 ? k : 1)); draw(); }
    else if (e.key === 'Tab') { e.preventDefault(); sel = (sel + (e.shiftKey ? 3 : 1)) % 4; draw(); }
    else if (e.key === 'r' || e.key === 'R') rotate();
    else if (e.key === 'f' || e.key === 'F') full();
    else if (e.key === 'Enter') { e.preventDefault(); next(); }
  };
  draw();
}

function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
function warp(src, pts) {
  const dst = [[0, 0], [OW, 0], [OW, OH], [0, OH]], A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i], [x, y] = pts[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  const hm = solve(A, b);
  const sd = src.getContext('2d').getImageData(0, 0, src.width, src.height), sw = src.width, sh = src.height, s = sd.data;
  const out = document.createElement('canvas'); out.width = OW; out.height = OH;
  const og = out.getContext('2d'), od = og.createImageData(OW, OH), o = od.data;
  for (let v = 0; v < OH; v++) for (let u = 0; u < OW; u++) {
    const uu = u + .5, vv = v + .5, w = hm[6] * uu + hm[7] * vv + 1;
    const x = Math.min(sw - 1.001, Math.max(0, (hm[0] * uu + hm[1] * vv + hm[2]) / w - .5));
    const y = Math.min(sh - 1.001, Math.max(0, (hm[3] * uu + hm[4] * vv + hm[5]) / w - .5));
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4, j = (v * OW + u) * 4;
    for (let c = 0; c < 3; c++) o[j + c] = s[i00 + c] * (1 - fx) * (1 - fy) + s[i10 + c] * fx * (1 - fy) + s[i01 + c] * (1 - fx) * fy + s[i11 + c] * fx * fy;
    o[j + 3] = 255;
  }
  og.putImageData(od, 0, 0);
  return out;
}

// 2D 변환 미리보기: 그림 모드(그림자·반사 제거) / 실사 모드, 누르고 있으면 원본 비교
function previewStep(m, src, pts) {
  const box = m.querySelector('#cs2');
  const raw = warp(src, pts);
  const rawData = raw.getContext('2d').getImageData(0, 0, OW, OH);
  const out = document.createElement('canvas'); out.width = OW; out.height = OH;
  const og = out.getContext('2d');
  box.innerHTML = `<div class="seg" id="modeSeg">
      <button data-mode="drawing">그림·손그림<br><small>그림자·반사 제거</small></button>
      <button data-mode="photo">실사 사진<br><small>색만 보정</small></button></div>
    <div class="preview"><canvas id="pv"></canvas><div class="hold" id="hold">${IS_TOUCH ? '누르고 있으면 원본' : '누르고 있으면 원본 (<kbd>Space</kbd>)'}</div></div>
    <p class="muted" id="pvMsg"></p>
    <div class="row"><button id="back">모서리 다시</button><button class="gold" id="judge">판정하기</button></div>`;
  const pv = box.querySelector('#pv'); pv.width = OW; pv.height = OH;
  const pg = pv.getContext('2d');
  const run = () => {
    box.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === CAP_MODE));
    const img = new ImageData(new Uint8ClampedArray(rawData.data), OW, OH);
    let msg = '';
    if (CAP_MODE === 'drawing') {
      const r = Illust.cleanDrawing(img);
      if (!r.ok) { Illust.cleanPhoto(img); msg = r.reason; }
      else msg = r.glare ? '그림자와 빛 반사를 지웠습니다. 반사광이 그림을 완전히 가렸던 곳은 되살릴 수 없으니, 이상하면 각도를 바꿔 다시 찍어 주세요.' : '그림자와 조명 얼룩을 지웠습니다.';
    } else { Illust.cleanPhoto(img); msg = '사진의 색과 밝기만 맞췄습니다.'; }
    og.putImageData(img, 0, 0);
    pg.drawImage(out, 0, 0);
    box.querySelector('#pvMsg').textContent = msg;
  };
  box.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { CAP_MODE = b.dataset.mode; localStorage.setItem('wh_capmode', CAP_MODE); setTimeout(run, 10); });
  const hold = box.querySelector('#hold');
  const showRaw = on => pg.drawImage(on ? raw : out, 0, 0);
  [pv, hold].forEach(el => {
    el.onpointerdown = e => { e.preventDefault(); showRaw(true); };
    el.onpointerup = el.onpointerleave = el.onpointercancel = () => showRaw(false);
  });
  box.querySelector('#back').onclick = () => { m.onkey = null; cornerEditor(m, src); };
  const go = () => { m.onkey = null; m.onkeyup = null; judge(m, out); };
  box.querySelector('#judge').onclick = go;
  m.onkey = e => {
    if (e.code === 'Space') { e.preventDefault(); showRaw(true); }
    else if (e.key === 'Enter') { e.preventDefault(); go(); }
    else if (e.key === '1' || e.key === '2') { CAP_MODE = e.key === '1' ? 'drawing' : 'photo'; localStorage.setItem('wh_capmode', CAP_MODE); run(); }
  };
  m.onkeyup = e => { if (e.code === 'Space') showRaw(false); };
  run();
}

const HOLO_TYPES = [['none', '없음'], ['foil', '포일'], ['rainbow', '레인보우'], ['sparkle', '반짝이'], ['cosmos', '코스모스'], ['gold', '골드'],
  ['silver', '실버'], ['rosegold', '로즈골드'], ['prism', '프리즘'], ['aurora', '오로라'], ['radiant', '방사광'], ['ripple', '파문'],
  ['wave', '물결'], ['scan', '스캔라인'], ['checker', '다이아'], ['hexa', '벌집'], ['shatter', '깨진 유리'], ['starlight', '별빛'],
  ['confetti', '색종이'], ['fire', '불꽃'], ['ice', '얼음'], ['neon', '네온'], ['pearl', '진주'], ['frame', '테두리']];
const holoName = k => (HOLO_TYPES.find(x => x[0] === k) || [, k])[1];
function makePattern(img, invert, fit) {
  const iw = img.naturalWidth, ih = img.naturalHeight;
  let w, h;
  if (fit === 'tile') { const k = Math.min(1, 400 / Math.max(iw, ih)); w = Math.round(iw * k); h = Math.round(ih * k); }
  else { w = 360; h = 504; }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (fit === 'tile') g.drawImage(img, 0, 0, w, h);
  else { const k = Math.max(w / iw, h / ih); g.drawImage(img, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k); } // 카드 비율로 꽉 채워 자르기
  const id = g.getImageData(0, 0, w, h), d = id.data, n = w * h;
  let transp = 0; for (let i = 0; i < n; i++) if (d[i * 4 + 3] < 250) transp++;
  const useAlpha = transp > n * .05; // 투명 PNG면 그려진 부분을 그대로 모양으로
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = useAlpha ? d[i * 4 + 3] : .3 * d[i * 4] + .59 * d[i * 4 + 1] + .11 * d[i * 4 + 2];
  const sorted = Float32Array.from(L).sort(), lo = sorted[Math.floor(n * .01)], hi = Math.max(lo + 1, sorted[Math.floor(n * .99)]);
  for (let i = 0; i < n; i++) {
    let a = (L[i] - lo) / (hi - lo); a = a < 0 ? 0 : a > 1 ? 1 : a;
    if (invert) a = 1 - a;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; d[i * 4 + 3] = Math.round(a * 255);
  }
  g.putImageData(id, 0, 0);
  return c.toDataURL('image/png');
}
async function judge(m, cv) {
  const box = m.querySelector('#cs2');
  const dataUrl = cv.toDataURL('image/jpeg', 0.9);
  box.innerHTML = `<div class="bigart" style="max-width:220px"><div class="tcard"><div class="art"><img src="${dataUrl}"></div></div></div><div class="result">판정 중...</div>`;
  let r;
  try { r = await api('/api/scan', { image: dataUrl }); } catch (e) { box.querySelector('.result').textContent = e.message; return; }
  const score = r.score ? `<p class="muted">닮음 ${r.score.corr} (기준 ${r.score.gate}) · 차이 ${r.score.peak} (일치 기준 ${r.score.match} 이하)</p>` : '';
  const again = `<button id="again" style="width:100%;margin-top:8px">다시 찍기</button>`;
  const res = box.querySelector('.result');
  if (r.result === 'reject') { res.className = 'result bad'; res.textContent = r.reason; box.insertAdjacentHTML('beforeend', again); }
  else if (r.result === 'forgery') {
    res.className = 'result bad';
    res.innerHTML = `위조 판정 — 등록된 「${esc(r.card.name)}」과(와) 닮았지만 다른 부분이 있습니다. 이 그림은 그 카드로도, 새 카드로도 등록할 수 없습니다.`;
    box.insertAdjacentHTML('beforeend', `${score}<p class="muted">진짜 카드인데 이렇게 나왔다면 모서리를 더 정확히 맞추거나 밝은 곳에서 다시 찍어 보세요.</p>${again}`);
  } else if (r.result === 'match') {
    res.className = 'result ok';
    res.innerHTML = `「${esc(r.card.name)}」로 인식했습니다 (${r.card.rarity} · 현존 ${r.card.alive}/${r.card.supply})`;
    box.insertAdjacentHTML('beforeend', `${score}${r.claimable ? `${r.needSeal ? '<label>카드 뒷면의 봉인 코드</label><input id="seal" maxlength="6" style="text-transform:uppercase">' : ''}
      <button class="gold" id="claim" style="width:100%;margin-top:10px">발굴하기 (남은 ${r.card.supply - r.card.minted}장 중 1장)</button>` : `<div class="panel">${esc(r.why)}</div>`}
      <button id="see" style="width:100%;margin-top:8px">카드 정보 보기</button>`);
    box.querySelector('#see').onclick = () => openCard(r.card.id);
    const cl = box.querySelector('#claim');
    if (cl) cl.onclick = guard(async () => {
      const j = await api('/api/claim', { scanId: r.scanId, code: (box.querySelector('#seal') || {}).value });
      toast(`「${j.copy.card.name}」 #${j.copy.serial} 발굴!`); closeModal(m); go('mine');
    });
  } else {
    res.className = 'result new';
    res.innerHTML = '처음 보는 그림입니다. 새 카드로 등록할 수 있습니다.';
    box.insertAdjacentHTML('beforeend', `${score}
      <label>카드 이름</label><input id="cn" maxlength="24">
      <label>설명</label><textarea id="cd" maxlength="200"></textarea>
      <label>태그 (쉼표로 구분)</label><input id="ct" placeholder="고양이, 판타지">
      <label>존재 가능 수량 (1~999)</label><input id="cq2" type="number" inputmode="numeric" value="10" min="1" max="999">
      <label>발행 방식</label><select id="cm"><option value="creator">창작자 보유 — 전량을 내가 받아 팔거나 나눠 줌</option><option value="field">현장 발굴 — 나는 #1만, 실물을 찍은 사람이 1장씩 받음</option></select>
      <div id="fieldOpts" class="hidden"><div class="chk"><input type="checkbox" id="cseal"><span>봉인 코드 사용 (실물 뒷면 코드까지 맞아야 발굴, 복제 방지)</span></div>
      <label>실물 위치 힌트 (선택)</label><input id="ch" maxlength="120" placeholder="예: 시청역 근처 카페 책장 어딘가"></div>
      <h2>홀로 효과 <span class="muted" style="font-weight:400">최대 2개 겹치기</span></h2>
      <div class="seg" id="layerSeg"><button data-layer="0" class="on">홀로 1 <small id="ln0">없음</small></button><button data-layer="1">홀로 2 <small id="ln1">없음</small></button></div>
      <div class="holopick">${HOLO_TYPES.map(([k, n]) => `<button data-holo="${k}" class="${k === 'none' ? 'on' : ''}"><i class="sw-${k}"></i>${n}</button>`).join('')}</div>
      <label>이 홀로의 세기 <b id="hiv">80</b>%</label><input type="range" id="hi" min="20" max="100" value="80">
      <div id="holoOpts" class="hidden">
        <label>홀로 모양 (선택)</label>
        <p class="muted" style="margin:0">흑백 그림을 올리면 <b>밝은 부분에만</b> 홀로가 생겨요. 별·무늬·글자·로고 무엇이든 됩니다. 배경이 투명한 PNG는 그려진 부분에 생겨요.</p>
        <div class="patbox"><img id="patImg" class="hidden" alt=""><button id="patUp">모양 이미지 올리기</button><button id="patDel" class="hidden">빼기</button></div>
        <input type="file" accept="image/*" id="patFile" class="hidden">
        <div id="patOpts" class="hidden">
          <div class="chk"><input type="checkbox" id="patInv"><span>반전 (어두운 부분에 홀로)</span></div>
          <label>모양을 입힐 홀로</label><div class="seg" id="patToSeg"><button data-pt="0" class="on">홀로 1</button><button data-pt="1">홀로 2</button><button data-pt="2">둘 다</button></div>
          <div class="seg"><button data-fit="stretch" class="on">카드에 맞춰 늘이기</button><button data-fit="tile">무늬처럼 반복</button></div>
          <div id="tileOpt" class="hidden"><label>무늬 크기 <b id="tsv">30</b>%</label><input type="range" id="ts" min="8" max="100" value="30"></div>
        </div>
      </div>
      <h2>미리보기</h2><div id="holoPrev"></div><div class="c3-tools"><button class="sm" data-act="flip">↻ 뒤집기</button><button class="sm" data-act="spin">⟳ 한 바퀴</button></div>
      <p class="muted" style="text-align:center">${IS_TOUCH ? '끌어서 돌려 보세요' : '끌거나 마우스를 올려 보세요'}</p>
      <p class="muted">등록 후에는 수량·발행 방식·홀로를 바꿀 수 없고, 이 그림과 비슷한 그림은 누구도 새로 등록할 수 없습니다.</p>
      <button class="gold" id="create" style="width:100%">원화 등록하기</button>${again}`);
    const H = { layers: [{ type: 'none', i: 0.8 }, { type: 'none', i: 0.8 }], cur: 0, patTo: 0, fit: 'stretch', tile: 30, src: null, inv: false, pat: null };
    let prev = null;
    const supplyNow = () => Math.max(1, Number(box.querySelector('#cq2').value) || 1);
    const rarityOf = n => n === 1 ? '유일' : n <= 10 ? '전설' : n <= 100 ? '희귀' : '일반';
    // 고른 층만 남기고, 모양 적용 대상을 남은 층 번호로 맞춘다
    const holoSpec = () => {
      const keep = [0, 1].filter(k => H.layers[k].type !== 'none');
      const layers = keep.map(k => ({ ...H.layers[k] }));
      let patTo = H.patTo === 2 ? 2 : Math.max(0, keep.indexOf(H.patTo));
      if (layers.length < 2 && patTo === 2) patTo = 0;
      return { layers, patTo, fit: H.fit, tile: H.tile };
    };
    const showPrev = () => {
      if (prev) prev.destroy();
      const spec = holoSpec();
      const card = { id: 'preview', name: box.querySelector('#cn').value || '이름 없는 원화', supply: supplyNow(), rarity: rarityOf(supplyNow()),
        holo: { ...spec, pat: !!H.pat } };
      prev = new Holo.Card3D(box.querySelector('#holoPrev'), { card, art: dataUrl, patUrl: H.pat, auto: true, size: 230 });
      bindC3Tools(box.querySelector('#holoPrev').nextElementSibling, prev, card, null);
    };
    const oldClose = m.onclose; m.onclose = () => { if (prev) prev.destroy(); if (oldClose) oldClose(); };
    const remakePat = () => { H.pat = H.src ? makePattern(H.src, H.inv, H.fit) : null; showPrev(); };
    const syncPick = () => {
      const L = H.layers[H.cur];
      box.querySelectorAll('[data-layer]').forEach(b => b.classList.toggle('on', +b.dataset.layer === H.cur));
      box.querySelectorAll('[data-holo]').forEach(x => x.classList.toggle('on', x.dataset.holo === L.type));
      box.querySelector('#ln0').textContent = holoName(H.layers[0].type); box.querySelector('#ln1').textContent = holoName(H.layers[1].type);
      box.querySelector('#hi').value = Math.round(L.i * 100); box.querySelector('#hiv').textContent = Math.round(L.i * 100);
      box.querySelector('#holoOpts').classList.toggle('hidden', !H.layers.some(l => l.type !== 'none'));
    };
    box.querySelectorAll('[data-layer]').forEach(b => b.onclick = () => { H.cur = +b.dataset.layer; syncPick(); });
    box.querySelectorAll('[data-holo]').forEach(b => b.onclick = () => {
      const other = H.layers[1 - H.cur].type;
      if (b.dataset.holo !== 'none' && b.dataset.holo === other) return toast('다른 층에 이미 같은 홀로가 있어요');
      H.layers[H.cur].type = b.dataset.holo;
      syncPick(); showPrev();
    });
    box.querySelector('#hi').oninput = e => { H.layers[H.cur].i = e.target.value / 100; box.querySelector('#hiv').textContent = e.target.value; };
    box.querySelector('#hi').onchange = () => showPrev();
    box.querySelectorAll('[data-pt]').forEach(b => b.onclick = () => {
      H.patTo = +b.dataset.pt; box.querySelectorAll('[data-pt]').forEach(x => x.classList.toggle('on', x === b)); showPrev();
    });
    box.querySelector('#patUp').onclick = () => box.querySelector('#patFile').click();
    box.querySelector('#patFile').onchange = e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const img = new Image();
      img.onload = () => {
        H.src = img; box.querySelector('#patImg').src = img.src;
        ['#patImg', '#patDel', '#patOpts'].forEach(q => box.querySelector(q).classList.remove('hidden'));
        box.querySelector('#patUp').textContent = '다른 이미지';
        remakePat();
      };
      img.onerror = () => toast('이미지를 열 수 없습니다');
      img.src = URL.createObjectURL(f);
    };
    box.querySelector('#patDel').onclick = () => {
      H.src = null; ['#patImg', '#patDel', '#patOpts'].forEach(q => box.querySelector(q).classList.add('hidden'));
      box.querySelector('#patUp').textContent = '모양 이미지 올리기'; remakePat();
    };
    box.querySelector('#patInv').onchange = e => { H.inv = e.target.checked; remakePat(); };
    box.querySelectorAll('[data-fit]').forEach(b => b.onclick = () => {
      H.fit = b.dataset.fit; box.querySelectorAll('[data-fit]').forEach(x => x.classList.toggle('on', x === b));
      box.querySelector('#tileOpt').classList.toggle('hidden', H.fit !== 'tile'); remakePat();
    });
    box.querySelector('#ts').oninput = e => { H.tile = +e.target.value; box.querySelector('#tsv').textContent = e.target.value; };
    box.querySelector('#ts').onchange = () => showPrev();
    box.querySelector('#cn').onchange = showPrev; box.querySelector('#cq2').onchange = showPrev;
    showPrev();
    box.querySelector('#cm').onchange = e => box.querySelector('#fieldOpts').classList.toggle('hidden', e.target.value !== 'field');
    box.querySelector('#create').onclick = guard(async () => {
      const j = await api('/api/create', {
        scanId: r.scanId, name: box.querySelector('#cn').value, desc: box.querySelector('#cd').value, tags: box.querySelector('#ct').value,
        supply: Number(box.querySelector('#cq2').value), mode: box.querySelector('#cm').value, useSeal: box.querySelector("#cseal").checked, hint: box.querySelector('#ch').value,
        holo: holoSpec(), holoPattern: holoSpec().layers.length ? H.pat : null,
      });
      if (prev) { prev.destroy(); prev = null; }
      box.innerHTML = `<div class="result ok">「${esc(j.card.name)}」 등록 완료! ${j.card.rarity} · ${j.card.supply}장</div>
        <div class="c3host"></div>
        ${j.codes.length ? `<h2>봉인 코드 ${j.codes.length}개</h2><p class="muted">실물 카드마다 뒷면에 하나씩 적어 주세요. 카드 정보 화면에서 언제든 다시 볼 수 있습니다.</p><div class="codes">${j.codes.map(c => `<span>${c}</span>`).join('')}</div><button id="copyCodes">코드 모두 복사</button>` : ''}
        <button class="gold" id="done" style="width:100%;margin-top:10px">확인</button>`;
      const done3 = new Holo.Card3D(box.querySelector('.c3host'), { card: j.card, size: 220, auto: true }); done3.spin();
      const oc = m.onclose; m.onclose = () => { done3.destroy(); if (oc) oc(); };
      const cc = box.querySelector('#copyCodes'); if (cc) cc.onclick = () => navigator.clipboard.writeText(j.codes.join('\n')).then(() => toast('복사했습니다'));
      box.querySelector('#done').onclick = () => { closeModal(m); go('mine'); };
    });
  }
  const ag = box.querySelector('#again'); if (ag) ag.onclick = () => showStep1(m);
}
function selectTab(v) { document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x.dataset.v === v)); }

// ───────── 실시간 ─────────
const socket = io();
let rt = null;
socket.on('refresh', () => { if (!ME) return; clearTimeout(rt); rt = setTimeout(render, 400); });
socket.on('news', n => { if (ME && ['record', 'discover', 'last', 'extinct', 'new'].includes(n.type)) toast(n.text); });
socket.on('offer', o => { if (ME && o.to === ME.name) toast(`${o.from} 님이 교환을 제안했습니다`); });

socket.on('reload', () => location.reload());

// ───────── 키보드 (PC) ─────────
const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
document.addEventListener('keydown', e => {
  const top = MODALS[MODALS.length - 1];
  if (e.key === 'Escape' && top) { e.preventDefault(); closeModal(top); return; }
  if (top && top.onkey && !typing()) { top.onkey(e); return; }
  if (top || typing() || e.ctrlKey || e.metaKey || e.altKey || $('#app').classList.contains('hidden')) return;
  const tabs = { '1': 'market', '2': 'cards', '3': 'mine', '4': 'news' };
  if (tabs[e.key]) go(tabs[e.key]);
  else if (e.key === 'c' || e.key === 'C') openCapture();
  else if (e.key === '/') { e.preventDefault(); if (VIEW !== 'cards') { go('cards'); setTimeout(() => $('#cq')?.focus(), 400); } else $('#cq')?.focus(); }
  else if (e.key === '?') showKeys();
});
document.addEventListener('keyup', e => { const top = MODALS[MODALS.length - 1]; if (top && top.onkeyup) top.onkeyup(e); });
function showKeys() {
  modal(`<h3>단축키</h3><div class="keylist">
    <div><kbd>1</kbd>~<kbd>4</kbd><span>거래소 · 도감 · 내 카드 · 소식</span></div>
    <div><kbd>C</kbd><span>원화 촬영 / 이미지 열기</span></div>
    <div><kbd>Ctrl</kbd>+<kbd>V</kbd><span>복사한 그림 바로 등록 (화면 캡처 등)</span></div>
    <div><kbd>/</kbd><span>카드 검색</span></div>
    <div><kbd>Esc</kbd><span>창 닫기</span></div>
    <div><kbd>←↑→↓</kbd><span>모서리 1px 이동 (<kbd>Shift</kbd> 10px)</span></div>
    <div><kbd>Tab</kbd><span>다음 모서리</span></div>
    <div><kbd>Space</kbd><span>미리보기에서 원본 비교</span></div>
    <div><kbd>Enter</kbd><span>다음 단계 / 판정</span></div></div>`);
}
$('#keysBtn').onclick = showKeys;

// ───────── 이미지 끌어놓기 · 붙여넣기 ─────────
function captureFile(file) {
  if (!ME) return;
  const top = MODALS[MODALS.length - 1];
  if (top && top.querySelector('#cs1') && !top.querySelector('#cs1').classList.contains('hidden')) loadPhoto(top, file);
  else { closeAll(); setTimeout(() => openCapture(file), 50); }
}
window.addEventListener('paste', e => {
  if (typing()) return;
  const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (item) { e.preventDefault(); captureFile(item.getAsFile()); }
});
let dragN = 0;
window.addEventListener('dragenter', e => { if ([...e.dataTransfer.types].includes('Files')) { dragN++; document.body.classList.add('dragging'); } });
window.addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault(); dragN = 0; document.body.classList.remove('dragging');
  const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
  if (f) captureFile(f);
});

boot();
