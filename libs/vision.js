// 이미지 판정 엔진: 정규화된 카드 이미지에서 특징을 뽑고, 등록 카드와 비교해
// '일치 / 위조 구역 / 신규'를 가른다.
const jpeg = require('jpeg-js');

const FW = 90, FH = 126;          // 특징 해상도 (5:7 카드 비율)
const N = FW * FH;
const CELL = 9;                   // 국소 비교 칸 크기 → 10 x 14 칸
const CX = FW / CELL, CY = FH / CELL;
const SHIFT = 3;                  // 위치 오차 탐색 범위(px)
const SCALES = [0.97, 1, 1.03];   // 크기 오차 탐색

function decode(dataUrl) {
  const m = /^data:image\/jpeg;base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('JPEG 이미지가 아닙니다');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 4e6) throw new Error('이미지가 너무 큽니다');
  const img = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 256 });
  if (img.width < 120 || img.height < 160) throw new Error('이미지 해상도가 너무 낮습니다');
  return { buf, img };
}

// 면적 평균으로 FW x FH 로 줄이기
function shrink(img) {
  const { width: w, height: h, data } = img;
  const R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N), C = new Float32Array(N);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(FH - 1, Math.floor(y * FH / h));
    for (let x = 0; x < w; x++) {
      const fx = Math.min(FW - 1, Math.floor(x * FW / w));
      const i = (y * w + x) * 4, j = fy * FW + fx;
      R[j] += data[i]; G[j] += data[i + 1]; B[j] += data[i + 2]; C[j]++;
    }
  }
  for (let j = 0; j < N; j++) { R[j] /= C[j]; G[j] /= C[j]; B[j] /= C[j]; }
  return { R, G, B };
}

function blur(a) {
  const o = new Float32Array(N);
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    let s = 0, c = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= FH) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx; if (xx < 0 || xx >= FW) continue;
        s += a[yy * FW + xx]; c++;
      }
    }
    o[y * FW + x] = s / c;
  }
  return o;
}

function stats(a) {
  let m = 0; for (let i = 0; i < a.length; i++) m += a[i]; m /= a.length;
  let v = 0; for (let i = 0; i < a.length; i++) v += (a[i] - m) ** 2;
  return { m, s: Math.sqrt(v / a.length) };
}

// 밝기·대비·색온도 차이에 둔감하도록 정규화한 특징
function features(img) {
  const { R, G, B } = shrink(img);
  const L = new Float32Array(N), A = new Float32Array(N), Bc = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    L[i] = 0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i];
    A[i] = R[i] - G[i];
    Bc[i] = (R[i] + G[i]) / 2 - B[i];
  }
  const sl = stats(L);
  if (sl.s < 10) throw new Error('그림이 거의 보이지 않습니다. 밝은 곳에서 그림이 꽉 차게 찍어 주세요');
  const sa = stats(A), sb = stats(Bc);
  for (let i = 0; i < N; i++) {
    L[i] = (L[i] - sl.m) / sl.s;
    A[i] = (A[i] - sa.m) / sl.s;
    Bc[i] = (Bc[i] - sb.m) / sl.s;
  }
  return { L: blur(L), A: blur(A), B: blur(Bc) };
}

function rot180(f) {
  return { L: f.L.slice().reverse(), A: f.A.slice().reverse(), B: f.B.slice().reverse() };
}

// 빠른 후보 검색용 거친 벡터 (10 x 14)
function coarse(f) {
  const v = new Float32Array(CX * CY);
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++)
    v[Math.floor(y / CELL) * CX + Math.floor(x / CELL)] += f.L[y * FW + x];
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
function coarseSim(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

// 기준 카드(b)를 중심 기준 s배로 다시 뽑기
function rescale(b, s) {
  if (s === 1) return b;
  const out = { L: new Float32Array(N), A: new Float32Array(N), B: new Float32Array(N) };
  const cx = (FW - 1) / 2, cy = (FH - 1) / 2;
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const sx = Math.min(FW - 1.001, Math.max(0, cx + (x - cx) / s));
    const sy = Math.min(FH - 1.001, Math.max(0, cy + (y - cy) / s));
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    const i00 = y0 * FW + x0, i10 = i00 + 1, i01 = i00 + FW, i11 = i01 + 1, o = y * FW + x;
    for (const k of ['L', 'A', 'B']) {
      const a = b[k];
      out[k][o] = a[i00] * (1 - fx) * (1 - fy) + a[i10] * fx * (1 - fy) + a[i01] * (1 - fx) * fy + a[i11] * fx * fy;
    }
  }
  return out;
}

// 두 특징 비교: corr = 전체 유사도(-1~1), local = 가장 많이 다른 칸의 차이
function compare(a, b) {
  let best = { corr: -2 };
  for (const s of SCALES) {
    const bb = rescale(b, s);
    for (let dy = -SHIFT; dy <= SHIFT; dy++) for (let dx = -SHIFT; dx <= SHIFT; dx++) {
      let sum = 0, sa = 0, sb = 0, saa = 0, sbb = 0, c = 0;
      const y0 = Math.max(0, dy), y1 = Math.min(FH, FH + dy), x0 = Math.max(0, dx), x1 = Math.min(FW, FW + dx);
      for (let y = y0; y < y1; y++) {
        const ra = y * FW, rb = (y - dy) * FW - dx;
        for (let x = x0; x < x1; x++) {
          const p = a.L[ra + x], q = bb.L[rb + x];
          sum += p * q; sa += p; sb += q; saa += p * p; sbb += q * q; c++;
        }
      }
      const cov = sum / c - (sa / c) * (sb / c);
      const corr = cov / Math.sqrt(Math.max(1e-9, (saa / c - (sa / c) ** 2) * (sbb / c - (sb / c) ** 2)));
      if (corr > best.corr) best = { corr, dx, dy, s, bb };
    }
  }
  // 최적 위치에서 칸별 차이. 칸마다 ±2px 다시 맞춰 보고 가장 작은 차이를 쓴다
  // (사진 기울기·원근 오차는 칸 단위 이동으로 흡수되지만, 더해진 획은 흡수되지 않는다)
  const { dx, dy, bb } = best;
  const vals = [];
  let local = 0, hot = -1;
  for (let cy = 0; cy < CY; cy++) for (let cx = 0; cx < CX; cx++) {
    let bestD = Infinity;
    for (let ey = -2; ey <= 2; ey++) for (let ex = -2; ex <= 2; ex++) {
      // 1차: 칸 안의 밝기 차이(조명 기울기)를 좁은 범위의 이득·오프셋으로 맞춘다
      const I = [], J = [];
      let mp = 0, mq = 0, ma = 0, mb = 0;
      for (let y = cy * CELL; y < cy * CELL + CELL; y++) {
        const yb = y - dy - ey; if (yb < 0 || yb >= FH) continue;
        for (let x = cx * CELL; x < cx * CELL + CELL; x++) {
          const xb = x - dx - ex; if (xb < 0 || xb >= FW) continue;
          const i = y * FW + x, j = yb * FW + xb;
          I.push(i); J.push(j);
          mp += a.L[i]; mq += bb.L[j]; ma += a.A[i] - bb.A[j]; mb += a.B[i] - bb.B[j];
        }
      }
      const c = I.length;
      if (c < CELL * CELL * 0.6) continue;
      mp /= c; mq /= c; ma /= c; mb /= c;
      let cov = 0, vq = 0;
      for (let n = 0; n < c; n++) { const q = bb.L[J[n]] - mq; cov += (a.L[I[n]] - mp) * q; vq += q * q; }
      const g = vq > 1e-6 ? Math.max(0.85, Math.min(1.2, cov / vq)) : 1;
      const o = Math.max(-0.45, Math.min(0.45, mp - g * mq));
      const oa = Math.max(-0.25, Math.min(0.25, ma)), ob = Math.max(-0.25, Math.min(0.25, mb));
      let s = 0;
      for (let n = 0; n < c; n++) {
        const i = I[n], j = J[n];
        s += Math.abs(a.L[i] - g * bb.L[j] - o) + 0.6 * (Math.abs(a.A[i] - bb.A[j] - oa) + Math.abs(a.B[i] - bb.B[j] - ob));
      }
      if (s / c < bestD) bestD = s / c;
    }
    if (bestD === Infinity) continue;
    vals.push(bestD);
    if (bestD > local) { local = bestD; hot = cy * CX + cx; }
  }
  vals.sort((p, q) => p - q);
  const floor = vals[Math.floor(vals.length / 2)] || 0; // 사진 잡음 수준(중앙값)
  return { corr: best.corr, local, peak: local - floor, floor, hot, shift: [dx, dy], scale: best.s };
}

// 저장용 압축 (Int8, 1/24 단위)
function pack(f) {
  const q = new Int8Array(N * 3);
  const put = (a, o) => { for (let i = 0; i < N; i++) q[o + i] = Math.max(-127, Math.min(127, Math.round(a[i] * 24))); };
  put(f.L, 0); put(f.A, N); put(f.B, 2 * N);
  return Buffer.from(q.buffer).toString('base64');
}
function unpack(s) {
  const b = Buffer.from(s, 'base64');
  const q = new Int8Array(b.buffer, b.byteOffset, b.length);
  const get = o => { const a = new Float32Array(N); for (let i = 0; i < N; i++) a[i] = q[o + i] / 24; return a; };
  return { L: get(0), A: get(N), B: get(2 * N) };
}

module.exports = { decode, features, rot180, coarse, coarseSim, compare, pack, unpack, FW, FH, CX, CY };
