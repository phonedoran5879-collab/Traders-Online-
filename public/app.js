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
  return `<div class="tcard ${RC[card.rarity]} ${extra}" data-card="${card.id}" ${copy ? `data-copy="${copy.id}"` : ''}>
    <div class="art"><img loading="lazy" src="/img/${card.id}" alt=""></div>
    <div class="meta"><b>${esc(card.name)}</b><span>${copy ? `#${copy.serial}/${card.supply}` : `${card.alive}/${card.supply}`}</span></div>
    ${badge ? `<div class="badge">${badge}</div>` : ''}${lock ? `<div class="lock">${lock}</div>` : ''}</div>`;
}
function modal(html) {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="sheet"><button class="x">×</button>${html}</div>`;
  m.addEventListener('click', e => { if (e.target === m || e.target.classList.contains('x')) m.remove(); });
  $('#modals').append(m);
  return m;
}
function closeAll() { $('#modals').innerHTML = ''; }

// ───────── 로그인 ─────────
function logout() { TOKEN = null; localStorage.removeItem('wh_token'); $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); }
async function enter(path) {
  const j = await api(path, { name: $('#lname').value, pass: $('#lpass').value });
  TOKEN = j.token; localStorage.setItem('wh_token', TOKEN);
  await boot();
}
$('#btnLogin').onclick = guard(() => enter('/api/login'));
$('#btnReg').onclick = guard(() => enter('/api/register'));

async function boot() {
  if (!TOKEN) return logout();
  try { await refreshMe(); } catch { return; }
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  render();
}
async function refreshMe() {
  ME = await api('/api/me');
  $('#wInk').textContent = num(ME.ink); $('#wAsh').textContent = num(ME.ash);
}

document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  if (b.dataset.v === 'capture') return openCapture();
  VIEW = b.dataset.v;
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  window.scrollTo(0, 0);
  render();
});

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
    <button class="sm" id="logout" style="margin-top:16px">로그아웃</button>`;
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
const openCard = guard(async id => {
  const d = await api('/api/card/' + id);
  const c = d.card;
  const m = modal(`<h3>${esc(c.name)} <span class="rar ${c.rarity}">${c.rarity}</span></h3>
    <div class="bigart">${cardHTML(c)}</div>
    ${c.desc ? `<p>${esc(c.desc)}</p>` : ''}${c.tags.length ? `<p class="muted">${c.tags.map(t => '#' + esc(t)).join(' ')}</p>` : ''}
    <div class="stats"><div><b>${c.supply}</b><span>발행 한도</span></div><div><b>${c.minted}</b><span>발행됨</span></div><div><b>${c.alive}</b><span>현존</span></div><div><b>${num(c.lastPrice)}</b><span>최근가</span></div></div>
    <p class="muted">창작자 <a class="u" data-user="${esc(c.creator)}">${esc(c.creator)}</a> · ${c.mode === 'field' ? '현장 발굴' : '창작자 보유'}${c.useSeal ? ' · 봉인 코드' : ''}${c.discoverer ? ` · 발견자 ${esc(c.discoverer)}` : ''}</p>
    ${c.mode === 'field' && c.minted < c.supply ? `<div class="panel">실물을 찾아 촬영하면 남은 ${c.supply - c.minted}장 중 1장을 받을 수 있습니다.${c.hint ? `<br><b>힌트:</b> ${esc(c.hint)}` : ''}</div>` : ''}
    <h2>시세</h2>${spark(d.sales)}
    ${d.listings.length ? `<h2>판매 중</h2>${d.listings.map(l => `<div class="row" style="margin:6px 0"><span>#${l.copy.serial} · ${esc(l.seller)}</span><span class="price">${num(l.price)}</span>${l.seller === ME.name ? '<span></span>' : `<button class="sm gold" data-buy2="${l.id}" data-p="${l.price}">구매</button>`}</div>`).join('')}` : ''}
    ${d.auctions.length ? `<h2>경매 중</h2>${d.auctions.map(a => `<div class="muted">#${a.copy.serial} · 현재 ${num(a.topBid || a.start)} · <span data-end="${a.end}">${left(a.end)}</span> 남음 (거래소 탭에서 입찰)</div>`).join('')}` : ''}
    ${d.seals ? `<h2>봉인 코드 (창작자만 보임)</h2><p class="muted">실물 카드 뒷면에 하나씩 적어 주세요. 촬영 + 코드가 맞아야 발굴됩니다.</p><div class="codes">${d.seals.map(s => `<span class="${s.usedBy ? 'used' : ''}" title="${esc(s.usedBy || '')}">${s.code}</span>`).join('')}</div>` : ''}
    <h2>사본 ${d.copies.length}장</h2>
    ${d.copies.map(x => `<div class="row" style="margin:5px 0;font-size:14px"><span style="flex:.4">#${x.serial}</span><span>${x.burned ? '<span class="muted">소각됨</span>' : `<a class="u" data-user="${esc(x.owner)}">${esc(x.owner)}</a>`}</span><span class="muted">${x.last ? '최후의 1장' : x.tag}</span><button class="sm" data-hist="${x.id}">이력</button></div>`).join('')}`);
  m.querySelectorAll('[data-user]').forEach(a => a.onclick = () => openUser(a.dataset.user));
  m.querySelectorAll('[data-hist]').forEach(b => b.onclick = () => openHistory(b.dataset.hist));
  m.querySelectorAll('[data-buy2]').forEach(b => b.onclick = guard(async () => {
    if (!confirm(`${num(b.dataset.p)} 잉크에 구매할까요?`)) return;
    await api('/api/buy', { listingId: b.dataset.buy2 }); toast('구매했습니다'); m.remove(); render();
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
  const ot = m.querySelector('#offerTo'); if (ot) ot.onclick = () => { m.remove(); openOffer(d.name); };
});

// ───────── 내 사본 행동 ─────────
function openMyCopy(copyId) {
  const c = ME.copies.find(x => x.id === copyId);
  if (!c) return;
  const card = c.card;
  const lockMsg = c.locked ? `<div class="result bad">지금 ${{ L: '판매 중', A: '경매 중', O: '교환 제안에 묶여' }[c.locked]}입니다. 먼저 해제해야 다른 행동을 할 수 있습니다.</div>` : '';
  const m = modal(`<h3>${esc(card.name)} #${c.serial}/${card.supply}</h3>
    <div class="bigart" style="max-width:200px">${cardHTML(card, c)}</div>
    <div class="row"><button id="info">카드 정보</button><button id="hist">소유 계보</button></div>
    ${lockMsg}${c.locked ? '' : `
    <h2>판매 등록</h2><div class="row"><input id="sp" type="number" inputmode="numeric" placeholder="가격 (잉크)" value="${card.lastPrice || ''}"><button class="gold" id="sell" style="flex:.5">등록</button></div>
    <h2>경매 출품</h2><div class="row"><input id="as" type="number" inputmode="numeric" placeholder="시작가"><input id="ab" type="number" inputmode="numeric" placeholder="즉시가(선택)"></div>
    <div class="row" style="margin-top:6px"><select id="am"><option value="10">10분</option><option value="60" selected>1시간</option><option value="360">6시간</option><option value="1440">24시간</option></select><button class="gold" id="auc">출품</button></div>
    <h2>소각</h2><p class="muted">이 사본은 영원히 사라지고 「${esc(card.name)}」의 현존 수가 줄어듭니다. 재 ${{ '유일': 100, '전설': 30, '희귀': 10, '일반': 3 }[card.rarity]}개를 얻습니다.</p>
    <button class="red" id="burn">소각하기</button>`}`);
  m.querySelector('#info').onclick = () => openCard(card.id);
  m.querySelector('#hist').onclick = () => openHistory(c.id);
  if (c.locked) return;
  m.querySelector('#sell').onclick = guard(async () => { await api('/api/list', { copyId, price: Number(m.querySelector('#sp').value) }); toast('판매 등록했습니다'); m.remove(); render(); });
  m.querySelector('#auc').onclick = guard(async () => {
    await api('/api/auction', { copyId, start: Number(m.querySelector('#as').value), buyout: Number(m.querySelector('#ab').value) || 0, minutes: Number(m.querySelector('#am').value) });
    toast('경매를 시작했습니다'); m.remove(); render();
  });
  m.querySelector('#burn').onclick = guard(async () => {
    if (!confirm(`「${card.name}」 #${c.serial}을(를) 영원히 소각할까요? 되돌릴 수 없습니다.`)) return;
    const r = await api('/api/burn', { copyId }); toast(`소각 완료 · 재 +${r.gain}`); m.remove(); render();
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
      toast('교환 제안을 보냈습니다'); m.remove(); render();
    });
  });
  m.querySelector('#og').onclick = load;
  if (target) load();
});

// ───────── 촬영 · 보정 · 판정 · 등록 ─────────
const OW = 360, OH = 504;
function openCapture() {
  const m = modal(`<h3>원화 촬영</h3><div id="cs1">
    <p>카드나 화면 속 그림을 정면에서, 밝은 곳에서, 그림이 꽉 차게 찍어 주세요.</p>
    <div class="row"><button class="gold" id="cam">카메라로 찍기</button><button id="gal">사진 고르기</button></div>
    <input type="file" accept="image/*" capture="environment" id="fcam" class="hidden"><input type="file" accept="image/*" id="fgal" class="hidden">
    <p class="muted">같은 그림이 이미 등록돼 있으면 그 카드로 인식되고, 조금이라도 다르면 위조로 판정되어 등록되지 않습니다.</p></div>
    <div id="cs2"></div>`);
  m.querySelector('#cam').onclick = () => m.querySelector('#fcam').click();
  m.querySelector('#gal').onclick = () => m.querySelector('#fgal').click();
  const onFile = e => { const f = e.target.files[0]; if (f) loadPhoto(m, f); };
  m.querySelector('#fcam').onchange = onFile; m.querySelector('#fgal').onchange = onFile;
}

function loadPhoto(m, file) {
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const src = document.createElement('canvas');
    src.width = Math.round(img.width * k); src.height = Math.round(img.height * k);
    src.getContext('2d').drawImage(img, 0, 0, src.width, src.height);
    URL.revokeObjectURL(img.src);
    cornerEditor(m, src);
  };
  img.onerror = () => toast('사진을 열 수 없습니다');
  img.src = URL.createObjectURL(file);
}

// 테두리 색과 다른 영역의 경계로 첫 모서리를 잡는다 (사용자가 다듬음)
function guessCorners(src) {
  const s = Math.min(1, 200 / Math.max(src.width, src.height));
  const w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const lum = i => d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11;
  const border = [];
  for (let x = 0; x < w; x++) { border.push(lum(x * 4), lum(((h - 1) * w + x) * 4)); }
  for (let y = 0; y < h; y++) { border.push(lum(y * w * 4), lum((y * w + w - 1) * 4)); }
  border.sort((a, b) => a - b);
  const bg = border[border.length >> 1];
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = Math.abs(lum(i * 4) - bg) > 40 ? 1 : 0;
  // 기울어진 카드도 잡도록 x+y, x-y 극값으로 네 꼭짓점을 찾는다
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
  if (!ok) quad = [[w * .08, h * .08], [w * .92, h * .08], [w * .92, h * .92], [w * .08, h * .92]];
  // 가로로 긴 사각형이면 카드가 옆으로 누운 것으로 보고 위쪽을 긴 변의 왼쪽으로 돌린다
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (ok && dist(quad[0], quad[1]) > dist(quad[1], quad[2]) * 1.15) quad = [quad[3], quad[0], quad[1], quad[2]];
  return quad.map(([x, y]) => [x / s, y / s]);
}

function cornerEditor(m, src) {
  const box = m.querySelector('#cs2');
  m.querySelector('#cs1').classList.add('hidden');
  box.innerHTML = `<p>네 모서리 점을 <b>그림(카드)의 모서리</b>에 정확히 맞춰 주세요. 위쪽 두 점이 그림의 위쪽입니다.</p>
    <canvas id="ed"></canvas>
    <div class="row" style="margin-top:8px"><button id="rot">↻ 위아래 방향 돌리기</button><button id="redo">다시 찍기</button></div>
    <button class="gold" id="warp" style="width:100%;margin-top:8px">보정하고 판정하기</button>`;
  const cv = box.querySelector('#ed'), g = cv.getContext('2d');
  const maxW = Math.min(box.clientWidth || 340, 520);
  const k = Math.min(maxW / src.width, (window.innerHeight * 0.55) / src.height);
  cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
  let pts = guessCorners(src), drag = -1, finger = null;
  const draw = () => {
    g.drawImage(src, 0, 0, cv.width, cv.height);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, cv.width, cv.height);
    g.save(); g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)); g.closePath(); g.clip();
    g.drawImage(src, 0, 0, cv.width, cv.height); g.restore();
    g.strokeStyle = '#d9a752'; g.lineWidth = 2; g.beginPath();
    pts.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)); g.closePath(); g.stroke();
    pts.forEach(([x, y], i) => {
      g.beginPath(); g.arc(x * k, y * k, 11, 0, 7); g.fillStyle = i < 2 ? 'rgba(217,167,82,.85)' : 'rgba(255,255,255,.75)'; g.fill();
      g.fillStyle = '#1b140c'; g.font = 'bold 11px sans-serif'; g.textAlign = 'center'; g.fillText(['↖', '↗', '↘', '↙'][i], x * k, y * k + 4);
    });
    if (drag >= 0 && finger) { // 확대경
      const [px, py] = pts[drag], L = 120, R = 36 / k;
      const lx = finger[0] < cv.width / 2 ? cv.width - L - 8 : 8;
      g.save(); g.beginPath(); g.rect(lx, 8, L, L); g.clip();
      g.drawImage(src, px - R, py - R, R * 2, R * 2, lx, 8, L, L);
      g.strokeStyle = '#ff5a4a'; g.beginPath(); g.moveTo(lx + L / 2, 8); g.lineTo(lx + L / 2, 8 + L); g.moveTo(lx, 8 + L / 2); g.lineTo(lx + L, 8 + L / 2); g.stroke();
      g.restore(); g.strokeStyle = '#fff'; g.strokeRect(lx, 8, L, L);
    }
  };
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  cv.onpointerdown = e => {
    const [x, y] = pos(e);
    let best = -1, bd = 1e9;
    pts.forEach(([px, py], i) => { const dd = Math.hypot(px * k - x, py * k - y); if (dd < bd) { bd = dd; best = i; } });
    if (bd < 60) { drag = best; finger = [x, y]; cv.setPointerCapture(e.pointerId); draw(); }
  };
  cv.onpointermove = e => {
    if (drag < 0) return;
    const [x, y] = pos(e); finger = [x, y];
    pts[drag] = [Math.max(0, Math.min(src.width, x / k)), Math.max(0, Math.min(src.height, y / k))]; draw();
  };
  cv.onpointerup = cv.onpointercancel = () => { drag = -1; finger = null; draw(); };
  box.querySelector('#rot').onclick = () => { pts = [pts[2], pts[3], pts[0], pts[1]]; draw(); };
  box.querySelector('#redo').onclick = () => { box.innerHTML = ''; m.querySelector('#cs1').classList.remove('hidden'); };
  box.querySelector('#warp').onclick = () => {
    const out = warp(src, pts);
    illustrate(out);
    judge(m, out);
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
// 사진 → 평면 일러스트: 색 범위 펴기(화이트밸런스), 종이 하얗게, 채도 살짝
function illustrate(cv) {
  const g = cv.getContext('2d'), id = g.getImageData(0, 0, OW, OH), d = id.data, n = OW * OH;
  // 종이(가장 밝은 30%의 평균색)를 흰색으로 맞추는 화이트밸런스
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = .3 * d[i * 4] + .59 * d[i * 4 + 1] + .11 * d[i * 4 + 2];
  const sorted = Float32Array.from(L).sort();
  const t70 = sorted[Math.floor(n * .7)], lo = sorted[Math.floor(n * .01)];
  const paper = [0, 0, 0]; let pc = 0;
  for (let i = 0; i < n; i++) if (L[i] >= t70) { paper[0] += d[i * 4]; paper[1] += d[i * 4 + 1]; paper[2] += d[i * 4 + 2]; pc++; }
  const hi = paper.map(v => Math.max(lo + 30, v / pc));
  for (let i = 0; i < n * 4; i += 4) {
    let r = (d[i] - lo) * 250 / (hi[0] - lo), gg = (d[i + 1] - lo) * 250 / (hi[1] - lo), b = (d[i + 2] - lo) * 250 / (hi[2] - lo);
    const l = .3 * r + .59 * gg + .11 * b;
    r = l + (r - l) * 1.15; gg = l + (gg - l) * 1.15; b = l + (b - l) * 1.15;
    if (r > 236 && gg > 236 && b > 236) r = gg = b = 255;
    d[i] = r; d[i + 1] = gg; d[i + 2] = b;
  }
  g.putImageData(id, 0, 0);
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
      toast(`「${j.copy.card.name}」 #${j.copy.serial} 발굴!`); m.remove(); VIEW = 'mine'; selectTab('mine'); render();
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
      <p class="muted">등록 후에는 수량과 발행 방식을 바꿀 수 없고, 이 그림과 비슷한 그림은 누구도 새로 등록할 수 없습니다.</p>
      <button class="gold" id="create" style="width:100%">원화 등록하기</button>${again}`);
    box.querySelector('#cm').onchange = e => box.querySelector('#fieldOpts').classList.toggle('hidden', e.target.value !== 'field');
    box.querySelector('#create').onclick = guard(async () => {
      const j = await api('/api/create', {
        scanId: r.scanId, name: box.querySelector('#cn').value, desc: box.querySelector('#cd').value, tags: box.querySelector('#ct').value,
        supply: Number(box.querySelector('#cq2').value), mode: box.querySelector('#cm').value, useSeal: box.querySelector("#cseal").checked, hint: box.querySelector('#ch').value,
      });
      box.innerHTML = `<div class="result ok">「${esc(j.card.name)}」 등록 완료! ${j.card.rarity} · ${j.card.supply}장</div>
        <div class="bigart" style="max-width:200px">${cardHTML(j.card)}</div>
        ${j.codes.length ? `<h2>봉인 코드 ${j.codes.length}개</h2><p class="muted">실물 카드마다 뒷면에 하나씩 적어 주세요. 카드 정보 화면에서 언제든 다시 볼 수 있습니다.</p><div class="codes">${j.codes.map(c => `<span>${c}</span>`).join('')}</div><button id="copyCodes">코드 모두 복사</button>` : ''}
        <button class="gold" id="done" style="width:100%;margin-top:10px">확인</button>`;
      const cc = box.querySelector('#copyCodes'); if (cc) cc.onclick = () => navigator.clipboard.writeText(j.codes.join('\n')).then(() => toast('복사했습니다'));
      box.querySelector('#done').onclick = () => { m.remove(); VIEW = 'mine'; selectTab('mine'); render(); };
    });
  }
  const ag = box.querySelector('#again'); if (ag) ag.onclick = () => { box.innerHTML = ''; m.querySelector('#cs1').classList.remove('hidden'); };
}
function selectTab(v) { document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x.dataset.v === v)); }

// ───────── 실시간 ─────────
const socket = io();
let rt = null;
socket.on('refresh', () => { if (!ME) return; clearTimeout(rt); rt = setTimeout(render, 400); });
socket.on('news', n => { if (ME && ['record', 'discover', 'last', 'extinct', 'new'].includes(n.type)) toast(n.text); });
socket.on('offer', o => { if (ME && o.to === ME.name) toast(`${o.from} 님이 교환을 제안했습니다`); });

boot();
