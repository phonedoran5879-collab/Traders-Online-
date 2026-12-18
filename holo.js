// 홀로 효과 + 3D 카드 보기 (스프링 물리로 부드럽게 회전, 관성, 뒤집기, 확대, 자이로)
(function () {
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  // ── 홀로 텍스처 (반짝이·코스모스)를 한 번 만들어 CSS 변수로 등록 ──
  function makeTextures() {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const sp = document.createElement('canvas'); sp.width = sp.height = 256;
    const g = sp.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 520; i++) {
      const x = rnd() * 256, y = rnd() * 256, r = rnd() < 0.85 ? 0.6 + rnd() * 0.9 : 1.6 + rnd() * 1.4, a = 0.35 + rnd() * 0.65;
      const gr = g.createRadialGradient(x, y, 0, x, y, r * 2.2);
      gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r * 2.2, 0, 7); g.fill();
      if (r > 2) { g.strokeStyle = `rgba(255,255,255,${a * .7})`; g.lineWidth = .7; g.beginPath(); g.moveTo(x - r * 3, y); g.lineTo(x + r * 3, y); g.moveTo(x, y - r * 3); g.lineTo(x, y + r * 3); g.stroke(); }
    }
    const cs = document.createElement('canvas'); cs.width = cs.height = 512;
    const c = cs.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, 512, 512);
    c.globalCompositeOperation = 'lighter';
    const hues = [200, 260, 300, 180, 330, 220];
    for (let i = 0; i < 26; i++) {
      const x = rnd() * 512, y = rnd() * 512, r = 60 + rnd() * 170, h = hues[i % hues.length];
      const gr = c.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `hsla(${h},90%,60%,${0.18 + rnd() * 0.22})`); gr.addColorStop(1, `hsla(${h},90%,40%,0)`);
      c.fillStyle = gr; c.fillRect(0, 0, 512, 512);
    }
    for (let i = 0; i < 900; i++) {
      const x = rnd() * 512, y = rnd() * 512, a = rnd();
      c.fillStyle = `rgba(255,255,255,${a * a})`; c.fillRect(x, y, rnd() < .9 ? 1 : 2, rnd() < .9 ? 1 : 2);
    }
    const root = document.documentElement.style;
    root.setProperty('--tex-sparkle', `url(${sp.toDataURL()})`);
    root.setProperty('--tex-cosmos', `url(${cs.toDataURL('image/jpeg', .85)})`);
  }

  // 카드의 홀로 설정 → class 와 style 문자열
  function holoAttrs(card, patUrlOverride) {
    const h = card.holo || { type: 'none' };
    if (!h.type || h.type === 'none') return { cls: '', style: '', type: 'none' };
    let style = `--hi:${h.i ?? .8};`;
    const pat = patUrlOverride || (h.pat ? `/holo/${card.id}` : '');
    if (pat) {
      style += `--pat:url('${pat}');`;
      style += h.fit === 'tile' ? `--patsz:${h.tile || 30}% auto;--patrep:repeat;` : '--patsz:100% 100%;--patrep:no-repeat;';
    }
    return { cls: `holo h-${h.type}`, style, type: h.type };
  }
  // 카드 안쪽 홀로 층 (테두리 홀로는 카드 바탕, 나머지는 그림 위)
  const layers = type => type === 'none' ? '' : '<div class="hl"></div><div class="hl2"></div><div class="glare"></div>';

  // 각도(도) → 홀로 위치 변수
  function setVars(el, ax, ay, extra = 0) {
    const mx = clamp(50 + ay / 60 * 50, 0, 100), my = clamp(50 - ax / 60 * 50, 0, 100);
    el.style.setProperty('--mx', mx + '%');
    el.style.setProperty('--my', my + '%');
    el.style.setProperty('--bgx', clamp(50 + ay * 0.9, 0, 100) + '%');
    el.style.setProperty('--bgy', clamp(50 + ax * 0.9, 0, 100) + '%');
    el.style.setProperty('--ho', clamp(0.3 + (Math.abs(ax) + Math.abs(ay)) / 40 + extra, 0.3, 1).toFixed(3));
  }

  // ── PC 목록에서 마우스를 올리면 카드가 살짝 기울고 홀로가 움직임 ──
  function hoverTilt() {
    if (!matchMedia('(hover:hover)').matches) return;
    document.addEventListener('pointermove', e => {
      const t = e.target.closest && e.target.closest('.tcard:not(.c3-front)');
      if (!t) return;
      const r = t.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      const ay = (px - .5) * 24, ax = -(py - .5) * 24;
      t.style.transform = `perspective(700px) rotateX(${ax}deg) rotateY(${ay}deg) translateY(-3px)`;
      setVars(t, ax * 1.6, ay * 1.6, .1);
      t.dataset.tilt = '1';
    });
    document.addEventListener('pointerout', e => {
      const t = e.target.closest && e.target.closest('.tcard[data-tilt]');
      if (t && !t.contains(e.relatedTarget)) { t.style.transform = ''; t.removeAttribute('data-tilt'); ['--mx', '--my', '--bgx', '--bgy', '--ho'].forEach(k => t.style.removeProperty(k)); }
    });
  }

  // ── 3D 카드 ──
  class Card3D {
    constructor(host, { card, copy, art, patUrl, auto = false, size }) {
      this.host = host; this.auto = auto;
      const ha = holoAttrs(card, patUrl);
      const rc = { '유일': 'r-u', '전설': 'r-l', '희귀': 'r-r', '일반': 'r-c' }[card.rarity] || 'r-c';
      const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const serial = copy ? `#${copy.serial}/${card.supply}` : `${card.supply}장 한정`;
      host.innerHTML = `<div class="c3-stage" style="${size ? `--cw:${size}px` : ''}"><div class="c3-shadow"></div><div class="c3-card">
        <div class="c3-face tcard c3-front ${rc} ${ha.cls}" style="${ha.style}">
          ${ha.type === 'frame' ? layers('frame') : ''}
          <div class="art"><img src="${art || `/img/${card.id}`}" alt="" draggable="false">${ha.type !== 'frame' ? layers(ha.type) : ''}</div>
          <div class="meta"><b>${esc(card.name)}</b><span>${serial}</span></div>
        </div>
        <div class="c3-face c3-back"><div class="cb-ring"><div class="cb-logo">원화</div><div class="cb-sub">WONHWA EXCHANGE</div></div>
          <div class="cb-foot">${esc(card.name)} · ${serial}</div></div>
      </div></div>`;
      this.stage = host.querySelector('.c3-stage'); this.el = host.querySelector('.c3-card');
      this.front = host.querySelector('.c3-front'); this.shadow = host.querySelector('.c3-shadow');
      this.rx = 0; this.ry = auto ? -14 : 0; this.vx = 0; this.vy = 0; this.scale = 1; this.ts = 1;
      this.tx = 0; this.ty = 0; // 기울임 목표 (마우스·자이로)
      this.pointers = new Map(); this.t0 = performance.now(); this.idle = 0;
      this.bind(); this.loop = this.loop.bind(this); this.raf = requestAnimationFrame(this.loop);
    }
    bind() {
      const el = this.stage;
      el.addEventListener('pointerdown', this.onDown = e => {
        el.setPointerCapture(e.pointerId);
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size === 2) { const [a, b] = [...this.pointers.values()]; this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: this.ts }; }
        this.drag = { x: e.clientX, y: e.clientY, t: performance.now() }; this.vx = this.vy = 0; this.idle = 0; this.flipTo = null;
        const now = performance.now();
        if (this.lastTap && now - this.lastTap < 280 && this.pointers.size === 1) this.flip();
        this.lastTap = now;
      });
      el.addEventListener('pointermove', this.onMove = e => {
        if (this.pointers.has(e.pointerId)) {
          this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (this.pointers.size >= 2 && this.pinch) {
            const [a, b] = [...this.pointers.values()];
            this.ts = clamp(this.pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.d, 1, 2.6); return;
          }
          if (!this.drag) return;
          const now = performance.now(), dt = Math.max(1, now - this.drag.t);
          const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
          this.ry += dx * 0.5; this.rx = clamp(this.rx - dy * 0.5, -75, 75);
          // 놓았을 때 이어질 관성 속도 (프레임당 각도)
          this.vy = this.vy * .5 + dx * 0.5 / dt * 16 * .5; this.vx = this.vx * .5 - dy * 0.5 / dt * 16 * .5;
          this.drag = { x: e.clientX, y: e.clientY, t: now };
        } else if (e.pointerType === 'mouse') {
          const r = this.el.getBoundingClientRect();
          this.tx = clamp(-((e.clientY - r.top) / r.height - .5) * 26, -16, 16);
          this.ty = clamp(((e.clientX - r.left) / r.width - .5) * 32, -20, 20);
          this.idle = 0;
        }
      });
      const up = e => {
        this.pointers.delete(e.pointerId);
        if (this.pointers.size < 2) this.pinch = null;
        if (!this.pointers.size) { if (this.drag && performance.now() - this.drag.t > 80) this.vx = this.vy = 0; this.drag = null; }
      };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', this.onLeave = e => { if (e.pointerType === 'mouse' && !this.pointers.size) { this.tx = this.ty = 0; } });
      el.addEventListener('wheel', this.onWheel = e => { e.preventDefault(); this.ts = clamp(this.ts * (e.deltaY < 0 ? 1.08 : 0.93), 1, 2.6); }, { passive: false });
      el.addEventListener('dblclick', e => e.preventDefault());
    }
    flip() { this.flipTo = Math.round(this.ry / 180) * 180 + 180; }
    spinTo(deg) { this.flipTo = Math.round(this.ry / 180) * 180 + deg; }
    spin() { this.spinTo(360); }
    resetZoom() { this.ts = 1; }
    async gyro() {
      try {
        if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
          if (await DeviceOrientationEvent.requestPermission() !== 'granted') return false;
        }
      } catch { return false; }
      let base = null;
      this.onOri = e => {
        if (e.beta == null) return;
        if (!base) base = { b: e.beta, g: e.gamma };
        this.tx = clamp(-(e.beta - base.b) * 0.9, -24, 24);
        this.ty = clamp((e.gamma - base.g) * 1.1, -28, 28);
        this.idle = 0;
      };
      window.addEventListener('deviceorientation', this.onOri);
      return true;
    }
    loop(now) {
      const dt = 1; // 프레임 단위 물리
      if (!this.drag) {
        this.idle++;
        if (this.auto && this.idle > 90) { // 미리보기: 가만히 두면 천천히 흔들림
          const t = (now - this.t0) / 1000;
          this.tx = Math.sin(t * 1.1) * 14; this.ty = Math.cos(t * 0.8) * 22;
        }
        let restY = Math.round((this.ry - this.ty) / 180) * 180 + this.ty;
        if (this.flipTo != null) { restY = this.flipTo + this.ty; if (Math.abs(this.flipTo - this.ry) < 30) this.flipTo = null; }
        this.vy += (restY - this.ry) * 0.045 * dt; this.vx += (this.tx - this.rx) * 0.06 * dt;
        this.vy *= 0.88; this.vx *= 0.84;
        this.ry += this.vy * dt; this.rx += this.vx * dt;
      }
      this.scale += (this.ts - this.scale) * 0.2;
      this.el.style.transform = `scale(${this.scale.toFixed(4)}) rotateX(${this.rx.toFixed(3)}deg) rotateY(${this.ry.toFixed(3)}deg)`;
      // 앞면 기준 각도로 홀로·반사광 위치 계산
      let ay = ((this.ry % 360) + 540) % 360 - 180; // -180..180 (0 = 앞면)
      const facing = Math.abs(ay) < 90;
      if (!facing) ay = ay > 0 ? ay - 180 : ay + 180;
      setVars(this.front, this.rx, ay, Math.min(.3, Math.abs(this.vy) / 40));
      this.shadow.style.transform = `translate(${(-ay * 0.6).toFixed(1)}px, ${(20 + this.rx * 0.4).toFixed(1)}px) scale(${(this.scale * (0.92 - Math.abs(ay) / 400)).toFixed(3)})`;
      this.raf = requestAnimationFrame(this.loop);
    }
    destroy() {
      cancelAnimationFrame(this.raf);
      if (this.onOri) window.removeEventListener('deviceorientation', this.onOri);
    }
  }

  window.Holo = { makeTextures, holoAttrs, layers, Card3D, hoverTilt, setVars };
  makeTextures(); hoverTilt();
})();
