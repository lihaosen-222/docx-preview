// Crop a PNG region and upscale 2x for visual inspection: node scripts/crop.mjs in.png out.png x y w h [scale]
import mupdf from 'mupdf';
import fs from 'node:fs';
const [inp, out, x, y, w, h, sc] = process.argv.slice(2);
const X = +x, Y = +y, W = +w, H = +h, S = +(sc || 2);
const img = new mupdf.Image(fs.readFileSync(inp));
const pix = img.toPixmap();
const n = pix.getNumberOfComponents(), sw = pix.getWidth(), sh = pix.getHeight(), src = pix.getPixels();
const ow = W * S, oh = H * S;
const dst = new Uint8Array(ow * oh * 3);
for (let yy = 0; yy < oh; yy++) for (let xx = 0; xx < ow; xx++) {
  const sx = Math.min(sw - 1, X + Math.floor(xx / S)), sy = Math.min(sh - 1, Y + Math.floor(yy / S));
  const p = (sy * sw + sx) * n, o = (yy * ow + xx) * 3;
  dst[o] = src[p]; dst[o + 1] = src[p + (n >= 3 ? 1 : 0)]; dst[o + 2] = src[p + (n >= 3 ? 2 : 0)];
}
const op = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, ow, oh], false);
op.getPixels().set(dst);
fs.writeFileSync(out, Buffer.from(op.asPNG()));
console.log('wrote', out, ow, oh);
