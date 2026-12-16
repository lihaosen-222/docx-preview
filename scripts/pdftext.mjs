import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const data = new Uint8Array(fs.readFileSync('reference/contract-wps.pdf'));
const pdf = await pdfjs.getDocument({ data, useSystemFonts: false }).promise;
const page = await pdf.getPage(1);
const vp = page.getViewport({ scale: 1 });
const tc = await page.getTextContent();
const items = tc.items.filter((it) => it.str !== '').map((it) => ({
  str: it.str,
  x: +it.transform[4].toFixed(2),
  y: +(vp.height - it.transform[5]).toFixed(2),
  w: +it.width.toFixed(2),
  size: +Math.hypot(it.transform[2], it.transform[3]).toFixed(2),
  font: it.fontName,
}));
// group by baseline y (tolerance 1)
items.sort((a, b) => a.y - b.y || a.x - b.x);
const lines = [];
for (const it of items) {
  let line = lines.find((l) => Math.abs(l.y - it.y) < 1.2);
  if (!line) { line = { y: it.y, items: [] }; lines.push(line); }
  line.items.push(it);
}
for (const l of lines) {
  l.items.sort((a, b) => a.x - b.x);
  const x0 = Math.min(...l.items.map((i) => i.x));
  const x1 = Math.max(...l.items.map((i) => i.x + i.w));
  console.log(`\nLINE y=${l.y} x0=${x0.toFixed(2)} x1=${x1.toFixed(2)} w=${(x1 - x0).toFixed(2)} text=${JSON.stringify(l.items.map((i) => i.str).join('').slice(0, 44))}`);
  for (const it of l.items) console.log(`   x=${it.x} w=${it.w} end=${(it.x + it.w).toFixed(2)} sz=${it.size} font=${it.font} ${JSON.stringify(it.str)}`);
}
