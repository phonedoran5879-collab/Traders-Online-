// 2D 변환: 그림 모드(그림자·빛 반사 제거)와 실사 모드
// 브라우저와 Node 테스트 양쪽에서 쓸 수 있도록 ImageData 비슷한 {width,height,data}만 다룬다.
(function (root) {
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  function boxBlurGrid(a, w, h, times) {
    let cur = a;
    for (let t = 0; t < times; t++) {
      const o = new Float32Array(cur.length);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; s += cur[yy * w + xx]; c++; } }
        o[y * w + x] = s / c;
      }
      cur = o;
    }
    return cur;
  }

  // 구멍(mask) 메우기: 피라미드로 줄여 주변색을 모은 뒤 다시 키우며 부드럽게 이어 붙인다
  function inpaint(ch, mask, w, h) {
    const levels = [{ w, h, c: ch, m: mask }];
    while (true) {
      const L = levels[levels.length - 1];
      let holes = 0; for (let i = 0; i < L.m.length; i++) holes += L.m[i];
      if (!holes || L.w <= 2 || L.h <= 2) break;
      const nw = Math.ceil(L.w / 2), nh = Math.ceil(L.h / 2);
      const nc = ch.map(() => new Float32Array(nw * nh)), nm = new Uint8Array(nw * nh), cnt = new Float32Array(nw * nh);
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
        const i = y * L.w + x; if (L.m[i]) continue;
        const j = (y >> 1) * nw + (x >> 1);
        for (let k = 0; k < nc.length; k++) nc[k][j] += L.c[k][i];
        cnt[j]++;
      }
      for (let j = 0; j < nw * nh; j++) {
        if (cnt[j]) for (let k = 0; k < nc.length; k++) nc[k][j] /= cnt[j]; else nm[j] = 1;
      }
      levels.push({ w: nw, h: nh, c: nc, m: nm });
    }
    for (let li = levels.length - 2; li >= 0; li--) {
      const L = levels[li], C = levels[li + 1];
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
        const i = y * L.w + x; if (!L.m[i]) continue;
        const j = Math.min(C.h - 1, y >> 1) * C.w + Math.min(C.w - 1, x >> 1);
        for (let k = 0; k < L.c.length; k++) L.c[k][i] = C.c[k][j];
      }
      for (let it = 0; it < 6; it++) { // 구멍 안쪽만 이웃 평균으로 다듬기
        for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
          const i = y * L.w + x; if (!L.m[i]) continue;
          for (let k = 0; k < L.c.length; k++) {
            const a = L.c[k];
            let s = 0, c = 0;
            if (x > 0) { s += a[i - 1]; c++; } if (x < L.w - 1) { s += a[i + 1]; c++; }
            if (y > 0) { s += a[i - L.w]; c++; } if (y < L.h - 1) { s += a[i + L.w]; c++; }
            a[i] = s / c;
          }
        }
      }
    }
  }

  // 그림 모드: 종이 위 조명(그림자 포함)을 추정해 나누고, 반사광 자리를 주변 색으로 메운다
  function cleanDrawing(img) {
    const { width: w, height: h, data: d } = img, n = w * h;
    const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n), L = new Float32Array(n);
    for (let i = 0; i < n; i++) { R[i] = d[i * 4]; G[i] = d[i * 4 + 1]; B[i] = d[i * 4 + 2]; L[i] = .3 * R[i] + .59 * G[i] + .11 * B[i]; }

    // 1) 칸마다 밝은 픽셀(상위 25%)의 평균색 = 그 자리의 종이색 후보
    const BS = Math.max(6, Math.round(w / 60));
    const gw = Math.ceil(w / BS), gh = Math.ceil(h / BS), gn = gw * gh;
    const pr = new Float32Array(gn), pg = new Float32Array(gn), pb = new Float32Array(gn), pl = new Float32Array(gn), sat = new Float32Array(gn);
    const tmp = [];
    for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
      tmp.length = 0;
      for (let y = by * BS; y < Math.min(h, by * BS + BS); y++) for (let x = bx * BS; x < Math.min(w, bx * BS + BS); x++) tmp.push(L[y * w + x]);
      const s = tmp.slice().sort((a, b) => a - b), thr = s[Math.floor(s.length * .75)];
      let r = 0, g = 0, b = 0, c = 0;
      for (let y = by * BS; y < Math.min(h, by * BS + BS); y++) for (let x = bx * BS; x < Math.min(w, bx * BS + BS); x++) {
        const i = y * w + x; if (L[i] >= thr && L[i] <= s[Math.floor(s.length * .97)]) { r += R[i]; g += G[i]; b += B[i]; c++; }
      }
      const j = by * gw + bx; c = c || 1;
      pr[j] = r / c; pg[j] = g / c; pb[j] = b / c; pl[j] = .3 * pr[j] + .59 * pg[j] + .11 * pb[j];
      const mx = Math.max(pr[j], pg[j], pb[j]), mn = Math.min(pr[j], pg[j], pb[j]);
      sat[j] = mx > 1 ? (mx - mn) / mx : 0;
    }
    // 1-2) 종이로 보이는 칸 중, 테두리 쪽 종이와 이어지지 않고 색 영역에 갇힌 밝은 칸은
    //      반사광(또는 흰 디테일)이므로 조명 추정에서 뺀다
    const sortedP = Array.from(pl).sort((a, b) => a - b), topP = sortedP[Math.floor(gn * .9)] || 255;
    const paperLike = new Uint8Array(gn);
    for (let j = 0; j < gn; j++) paperLike[j] = sat[j] < .22 && pl[j] > topP * .35 ? 1 : 0;
    const comp = new Int32Array(gn).fill(-1), compInfo = [];
    for (let j0 = 0; j0 < gn; j0++) {
      if (!paperLike[j0] || comp[j0] >= 0) continue;
      const id = compInfo.length, q = [j0]; comp[j0] = id;
      let size = 0, border = false;
      while (q.length) {
        const j = q.pop(); size++;
        const x = j % gw, y = (j / gw) | 0;
        if (x === 0 || y === 0 || x === gw - 1 || y === gh - 1) border = true;
        for (const nj of [x > 0 ? j - 1 : -1, x < gw - 1 ? j + 1 : -1, y > 0 ? j - gw : -1, y < gh - 1 ? j + gw : -1])
          if (nj >= 0 && paperLike[nj] && comp[nj] < 0) { comp[nj] = id; q.push(nj); }
      }
      compInfo.push({ size, border });
    }
    let anyBorder = compInfo.some(c => c.border);
    let biggest = -1; compInfo.forEach((c, i) => { if (biggest < 0 || c.size > compInfo[biggest].size) biggest = i; });
    const isPaper = j => comp[j] >= 0 && (anyBorder ? compInfo[comp[j]].border || compInfo[comp[j]].size > gn * .2 : comp[j] === biggest);
    const useL = new Float32Array(gn);
    for (let j = 0; j < gn; j++) useL[j] = isPaper(j) ? pl[j] : -1;

    // 2) 종이 칸은 자기 값 그대로(그림자 경계를 날카롭게 따라감), 종이가 아닌 칸은 비워 두었다가 이어 받는다
    const dr = new Float32Array(gn), dg = new Float32Array(gn), db = new Float32Array(gn);
    const bad = new Uint8Array(gn);
    let goodCount = 0;
    for (let j = 0; j < gn; j++) {
      if (useL[j] < 0) { bad[j] = 1; continue; }
      dr[j] = pr[j]; dg[j] = pg[j]; db[j] = pb[j]; goodCount++;
    }
    if (goodCount < gn * .15) return { ok: false, reason: '종이 배경을 찾지 못해 그림자 제거를 건너뛰었습니다' };
    // 3) 종이가 없는 칸은 주변 종이 칸에서 이어 받고 부드럽게
    inpaint([dr, dg, db], bad, gw, gh);
    const ir = boxBlurGrid(dr, gw, gh, 1), ig = boxBlurGrid(dg, gw, gh, 1), ib = boxBlurGrid(db, gw, gh, 1);

    // 4) 픽셀마다 조명값(이중선형 보간)으로 나눠 그림자·조명 얼룩을 없앤다
    const sample = (a, x, y) => {
      const fx = clamp((x + .5) / BS - .5, 0, gw - 1), fy = clamp((y + .5) / BS - .5, 0, gh - 1);
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
      return a[y0 * gw + x0] * (1 - tx) * (1 - ty) + a[y0 * gw + x1] * tx * (1 - ty) + a[y1 * gw + x0] * (1 - tx) * ty + a[y1 * gw + x1] * tx * ty;
    };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const lr = Math.max(20, sample(ir, x, y)), lg = Math.max(20, sample(ig, x, y)), lb = Math.max(20, sample(ib, x, y));
      R[i] *= clamp(250 / lr, 0.85, 2.4); G[i] *= clamp(250 / lg, 0.85, 2.4); B[i] *= clamp(250 / lb, 0.85, 2.4);
      L[i] = .3 * R[i] + .59 * G[i] + .11 * B[i];
    }

    // 5) 빛 반사: 색 영역 안에 갇힌 하얀 덩어리 중 경계가 흐릿한 것(번진 빛)을 찾는다.
    //    또렷한 선으로 둘러싸인 흰 부분(눈의 흰자 등 일부러 그린 흰색)은 남긴다.
    const white = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const mx = Math.max(R[i], G[i], B[i]), mn = Math.min(R[i], G[i], B[i]);
      white[i] = L[i] > 215 && mn > mx * .82 ? 1 : 0;
    }
    const lab = new Int32Array(n).fill(-1), glareMask = new Uint8Array(n), radius = new Float32Array(n);
    const comps = [];
    const stack = new Int32Array(n);
    for (let i0 = 0; i0 < n; i0++) {
      if (!white[i0] || lab[i0] >= 0) continue;
      const id = comps.length; let sp = 0; stack[sp++] = i0; lab[i0] = id;
      let size = 0, border = false, gsum = 0, gcnt = 0; const px = [];
      while (sp) {
        const i = stack[--sp]; size++; px.push(i);
        const x = i % w, y = (i / w) | 0;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { border = true; continue; }
        for (const ni of [i - 1, i + 1, i - w, i + w]) {
          if (white[ni]) { if (lab[ni] < 0) { lab[ni] = id; stack[sp++] = ni; } }
          else { gsum += Math.abs(L[i] - L[ni]); gcnt++; } // 경계에서의 밝기 차이
        }
      }
      comps.push({ size, border, soft: gcnt ? gsum / gcnt : 99, px });
    }
    let glareN = 0;
    for (const c of comps) {
      if (c.border || c.size > n * .2 || c.size < 12) continue;   // 종이 본체·잡티는 제외
      if (c.soft > 22) continue;                                  // 경계가 또렷하면 일부러 그린 흰색
      const r = clamp(0.85 * Math.sqrt(c.size / Math.PI), 3, 60);   // 번진 테두리까지 덮을 반경
      for (const i of c.px) { glareMask[i] = 1; radius[i] = r; }
      glareN += c.size;
    }
    let removedGlare = 0;
    if (glareN) {
      // 반사광 덩어리마다 자기 크기에 맞는 반경만큼 넓힌 뒤 주변 색으로 메운다
      const grown = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (!glareMask[i]) continue;
        const x = i % w, y = (i / w) | 0;
        const onEdge = !glareMask[i - 1] || !glareMask[i + 1] || !glareMask[i - w] || !glareMask[i + w];
        grown[i] = 1;
        if (!onEdge) continue;
        const r = radius[i] | 0, r2 = radius[i] * radius[i];
        for (let dy = -r; dy <= r; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -r; dx <= r; dx++) { const xx = x + dx; if (xx < 0 || xx >= w || dx * dx + dy * dy > r2) continue; grown[yy * w + xx] = 1; } }
      }
      inpaint([R, G, B], grown, w, h);
      removedGlare = glareN;
    }
    // 6) 종이는 완전한 흰색으로, 색은 살짝 또렷하게
    for (let i = 0; i < n; i++) {
      let r = R[i], g = G[i], b = B[i];
      const l = .3 * r + .59 * g + .11 * b;
      r = l + (r - l) * 1.12; g = l + (g - l) * 1.12; b = l + (b - l) * 1.12;
      if (r > 232 && g > 232 && b > 232) r = g = b = 255;
      d[i * 4] = clamp(r, 0, 255); d[i * 4 + 1] = clamp(g, 0, 255); d[i * 4 + 2] = clamp(b, 0, 255);
    }
    return { ok: true, glare: removedGlare };
  }

  // 실사 모드: 색 왜곡 없이 화이트밸런스와 대비만
  function cleanPhoto(img) {
    const { width: w, height: h, data: d } = img, n = w * h;
    const L = new Float32Array(n);
    for (let i = 0; i < n; i++) L[i] = .3 * d[i * 4] + .59 * d[i * 4 + 1] + .11 * d[i * 4 + 2];
    const s = Float32Array.from(L).sort(), lo = s[Math.floor(n * .005)], hiL = s[Math.floor(n * .995)];
    const ref = [0, 0, 0]; let c = 0;
    const t = s[Math.floor(n * .9)];
    for (let i = 0; i < n; i++) if (L[i] >= t) { ref[0] += d[i * 4]; ref[1] += d[i * 4 + 1]; ref[2] += d[i * 4 + 2]; c++; }
    const avg = (ref[0] + ref[1] + ref[2]) / 3 / c || 1;
    const wb = ref.map(v => clamp(avg / (v / c || 1), 0.85, 1.18));
    const k = 255 / Math.max(30, hiL - lo);
    for (let i = 0; i < n; i++) for (let ch = 0; ch < 3; ch++) d[i * 4 + ch] = clamp((d[i * 4 + ch] * wb[ch] - lo) * k, 0, 255);
    return { ok: true };
  }

  const api = { cleanDrawing, cleanPhoto };
  if (typeof module !== 'undefined') module.exports = api; else root.Illust = api;
})(this);
