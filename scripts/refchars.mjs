import fs from 'node:fs';
import mupdf from 'mupdf';
const d = mupdf.Document.openDocument(fs.readFileSync('reference/contract-wps.pdf'), 'application/pdf');
const st = d.loadPage(0).toStructuredText();
const chars = [];
st.walk({
  onChar: (c, origin, font, size, quad) => {
    chars.push({ c, x: +origin[0].toFixed(2), y: +origin[1].toFixed(2), adv: +(quad[2] - quad[0]).toFixed(2), x2: +quad[2].toFixed(2), sz: +size.toFixed(2) });
  }
});
fs.writeFileSync('reference/chars.json', JSON.stringify(chars));
// group by baseline y
const lines = [];
for (const ch of chars) {
  let l = lines.find(l => Math.abs(l.y - ch.y) < 0.6);
  if (!l) { l = { y: ch.y, items: [] }; lines.push(l); }
  l.items.push(ch);
}
lines.sort((a, b) => a.y - b.y);
for (const l of lines) l.items.sort((a, b) => a.x - b.x);
for (const l of lines) {
  console.log('y=' + l.y.toFixed(2), l.items.map(c => `${c.c}@${c.x.toFixed(1)}`).join(' '));
}
