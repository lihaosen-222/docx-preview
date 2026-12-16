import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
const data = new Uint8Array(fs.readFileSync('reference/contract-wps.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
console.log('pages', doc.numPages);
const page = await doc.getPage(1);
const tc = await page.getTextContent();
const styles = tc.styles;
for (const k of Object.keys(styles)) console.log(k, JSON.stringify({ fontFamily: styles[k].fontFamily, ascent: styles[k].ascent, descent: styles[k].descent, vertical: styles[k].vertical }));
const ops = await page.getOperatorList();
const seen = new Set();
for (let i = 0; i < ops.fnArray.length; i++) {
  if (ops.fnArray[i] === pdfjs.OPS.setFont) {
    const id = ops.argsArray[i][0];
    if (seen.has(id)) continue; seen.add(id);
    try { const f = page.commonObjs.get(id); console.log('font obj', id, f.name, f.loadedName, f.fallbackName, f.missingFile); } catch (e) { console.log('font obj', id, 'err', e.message); }
  }
}
