// Pixel similarity between a rendered page screenshot and the WPS reference rasterization.
// Usage: node scripts/metrics.mjs shots/page-v10.png [reference/wps-png/page-0001.png]
import mupdf from 'mupdf';
import fs from 'node:fs';

const testPath = process.argv[2];
const refPath = process.argv[3] || 'reference/wps-png/page-0001.png';

function loadGray(path) {
  const img = new mupdf.Image(fs.readFileSync(path));
  const w = img.getWidth(), h = img.getHeight();
  const pix = img.toPixmap();
  const n = pix.getNumberOfComponents();
  const samples = pix.getPixels();
  const gray = new Float32Array(w * h);
  let ink = [0, 0, 0];
  for (let i = 0, p = 0; i < w * h; i++, p += n) {
    const r = samples[p], g = n >= 3 ? samples[p + 1] : r, b = n >= 3 ? samples[p + 2] : r;
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    if (w === 1191 && i < 20) { ink[0] += r; ink[1] += g; ink[2] += b; }
  }
  return { w, h, gray };
}

const A = loadGray(testPath), B = loadGray(refPath);
console.log('size test', A.w, A.h, 'ref', B.w, B.h);
if (A.w !== B.w || A.h !== B.h) {
  console.error('dimension mismatch');
  process.exit(1);
}
const W = A.w, H = A.h, N = W * H;

function ncc(a, b) {
  let sa = 0, sb = 0;
  for (let i = 0; i < N; i++) { sa += a[i]; sb += b[i]; }
  const ma = sa / N, mb = sb / N;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < N; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return num / Math.sqrt(da * db + 1e-9);
}
function boxBlur(src, r) {
  if (r <= 0) return src;
  const tmp = new Float32Array(N), out = new Float32Array(N);
  for (let y = 0; y < H; y++) {
    let sum = 0; const row = y * W;
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      tmp[row + x] = sum / (2 * r + 1);
      sum += src[row + Math.min(W - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = sum / (2 * r + 1);
      sum += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}
const res = {};
res.rawNCC = +ncc(A.gray, B.gray).toFixed(4);
for (const r of [1, 2, 4, 8]) res['blur' + r + 'NCC'] = +ncc(boxBlur(A.gray, r), boxBlur(B.gray, r)).toFixed(4);

// ink mask: darkness relative to local blur (so light-gray scan noise is ignored)
function inkMask(gray) {
  const bg = boxBlur(gray, 12);
  const m = new Uint8Array(N);
  for (let i = 0; i < N; i++) m[i] = (bg[i] - gray[i]) > 40 ? 1 : 0;
  return m;
}
const Ma = inkMask(A.gray), Mb = inkMask(B.gray);
// ignore seal region (rotated image differs only by rendering pipeline; keep optional)
function f1(tol, ya = 0, yb = H, xa = 0, xb = W) {
  // dilate ref by tol (square) then recall; dilate test for precision
  function countDilated(src, dst) {
    let c = 0;
    for (let i = 0; i < N; i++) if (src[i]) c++;
    return c;
  }
  const totA = countDilated(Ma), totB = countDilated(Mb);
  // prefix sums for ref and test for fast box query
  const ps = new Uint32Array((W + 1) * (H + 1));
  function build(m) {
    const p = new Uint32Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x < W; x++) { run += m[y * W + x]; p[(y + 1) * (W + 1) + (x + 1)] = p[y * (W + 1) + (x + 1)] + run; }
    }
    return p;
  }
  const PA = build(Ma), PB = build(Mb);
  function boxSum(P, x, y, tol) {
    const x0 = Math.max(0, x - tol), x1 = Math.min(W - 1, x + tol), y0 = Math.max(0, y - tol), y1 = Math.min(H - 1, y + tol);
    return P[(y1 + 1) * (W + 1) + (x1 + 1)] - P[y0 * (W + 1) + (x1 + 1)] - P[(y1 + 1) * (W + 1) + x0] + P[y0 * (W + 1) + x0];
  }
  let hitA = 0, hitB = 0, nA = 0, nB = 0;
  for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) {
    const i = y * W + x;
    if (Ma[i]) { nA++; if (boxSum(PB, x, y, tol)) hitA++; }
    if (Mb[i]) { nB++; if (boxSum(PA, x, y, tol)) hitB++; }
  }
  const prec = hitA / (nA || 1), rec = hitB / (nB || 1);
  return +(2 * prec * rec / (prec + rec || 1)).toFixed(4);
}
for (const tol of [1, 2, 3, 5]) res['inkF1_tol' + tol] = f1(tol);
// F1 excluding seal area (x 300..560pt*2, y 480..680pt*2) to separate image-rendering noise
const sx0 = 600, sx1 = 1110, sy0 = 950, sy1 = 1370;
function f1ExcludingSeal(tol) {
  // approximate: zero out seal region in both masks then f1
  const sa = Ma.slice(), sb = Mb.slice();
  for (let y = sy0; y < Math.min(sy1, H); y++) for (let x = sx0; x < Math.min(sx1, W); x++) { sa[y * W + x] = 0; sb[y * W + x] = 0; }
  // reuse f1 logic inline
  const P = (m) => { const p = new Uint32Array((W + 1) * (H + 1)); for (let y = 0; y < H; y++) { let run = 0; for (let x = 0; x < W; x++) { run += m[y * W + x]; p[(y + 1) * (W + 1) + (x + 1)] = p[y * (W + 1) + (x + 1)] + run; } } return p; };
  const PA = P(sa), PB = P(sb);
  const bs = (P, x, y, tol) => { const x0 = Math.max(0, x - tol), x1 = Math.min(W - 1, x + tol), y0 = Math.max(0, y - tol), y1 = Math.min(H - 1, y + tol); return P[(y1 + 1) * (W + 1) + (x1 + 1)] - P[y0 * (W + 1) + (x1 + 1)] - P[(y1 + 1) * (W + 1) + x0] + P[y0 * (W + 1) + x0]; };
  let hitA = 0, hitB = 0, nA = 0, nB = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (sa[i]) { nA++; if (bs(PB, x, y, tol)) hitA++; } if (sb[i]) { nB++; if (bs(PA, x, y, tol)) hitB++; } }
  const prec = hitA / (nA || 1), rec = hitB / (nB || 1);
  return { f1: +(2 * prec * rec / (prec + rec || 1)).toFixed(4), prec: +prec.toFixed(4), rec: +rec.toFixed(4) };
}
res.inkF1_tol3_noSeal = f1ExcludingSeal(3);

// diff image: red = reference only, green = test only, dark = overlap (ink distance vis)
const diffPix = new Uint8Array(N * 3);
function near(m, P, x, y, tol) {
  const x0 = Math.max(0, x - tol), x1 = Math.min(W - 1, x + tol), y0 = Math.max(0, y - tol), y1 = Math.min(H - 1, y + tol);
  return P[(y1 + 1) * (W + 1) + (x1 + 1)] - P[y0 * (W + 1) + (x1 + 1)] - P[(y1 + 1) * (W + 1) + x0] + P[y0 * (W + 1) + x0] > 0;
}
{
  const P = (m) => { const p = new Uint32Array((W + 1) * (H + 1)); for (let y = 0; y < H; y++) { let run = 0; for (let x = 0; x < W; x++) { run += m[y * W + x]; p[(y + 1) * (W + 1) + (x + 1)] = p[y * (W + 1) + (x + 1)] + run; } } return p; };
  const PA = P(Ma), PB = P(Mb);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o = i * 3;
    const a = Ma[i], b = Mb[i];
    if (a && b) { diffPix[o] = 60; diffPix[o + 1] = 60; diffPix[o + 2] = 60; }
    else if (a) { const ok = near(Mb, PB, x, y, 3); diffPix[o] = ok ? 190 : 255; diffPix[o + 1] = ok ? 190 : 40; diffPix[o + 2] = ok ? 190 : 40; }
    else if (b) { const ok = near(Ma, PA, x, y, 3); diffPix[o] = ok ? 190 : 40; diffPix[o + 1] = ok ? 190 : 180; diffPix[o + 2] = ok ? 190 : 40; }
    else { diffPix[o] = 255; diffPix[o + 1] = 255; diffPix[o + 2] = 255; }
  }
  // write PNG via mupdf Pixmap
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, W, H], false);
  pix.getPixels().set(diffPix);
  const base = testPath.replace(/^.*[\\/]/, '').replace(/\.png$/, '');
  const target = testPath.includes('shots') ? 'shots/diff-' + base + '-ink.png' : base + '-ink.png';
  fs.writeFileSync(target, Buffer.from(pix.asPNG()));
  res.diff = target;
}
console.log(JSON.stringify(res, null, 1));
