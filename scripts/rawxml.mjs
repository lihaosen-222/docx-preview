import fs from 'node:fs';
import JSZip from 'jszip';
const zip = await JSZip.loadAsync(fs.readFileSync('source/contract.docx'));
const xml = await zip.file('word/document.xml').async('string');
const paras = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || [];
const idxs = (process.argv[2] || '1,2,16,19').split(',').map(Number);
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
for (const i of idxs) {
  const p = paras[i];
  console.log('=== P' + i + ' pPr:', decode((p.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [''])[0]).slice(0, 600));
  const runs = p.match(/<w:r>[\s\S]*?<\/w:r>|<w:r [\s\S]*?<\/w:r>/g) || [];
  for (const r of runs) {
    const rpr = (r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
    const t = decode((r.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/) || ['', ''])[1]);
    console.log('  RUN', JSON.stringify(t), decode(rpr).replace(/<w:rPr>|<\/w:rPr>/g, ''));
  }
}
