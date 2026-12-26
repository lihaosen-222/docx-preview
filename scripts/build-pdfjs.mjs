// Builds the offline pdf.js vendor files from node_modules/pdfjs-dist.
// pdfjs-dist 4.x only ships ES modules, which browsers refuse to load from file://,
// so the legacy build is bundled as classic scripts (IIFE). CMap and standard-font
// assets are wrapped as base64 so they also load from file:// without fetch().
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'node_modules', 'pdfjs-dist');
const VENDOR = path.join(ROOT, 'vendor');
const VERSION = JSON.parse(fs.readFileSync(path.join(DIST, 'package.json'), 'utf8')).version;
const BANNER = `/*! pdfjs-dist ${VERSION} (legacy build) | Mozilla | Apache-2.0 */`;

const common = {
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  legalComments: 'none',
  banner: { js: BANNER },
  logLevel: 'info'
};

await build({
  ...common,
  entryPoints: [path.join(DIST, 'legacy', 'build', 'pdf.mjs')],
  globalName: 'pdfjsLib',
  outfile: path.join(VENDOR, 'pdf.min.js')
});

await build({
  ...common,
  entryPoints: [path.join(DIST, 'legacy', 'build', 'pdf.worker.mjs')],
  globalName: 'pdfjsWorker',
  outfile: path.join(VENDOR, 'pdf.worker.min.js')
});

function encodeDir(dir, filter, keyOf = (n) => n) {
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    if (!filter(name)) continue;
    out[keyOf(name)] = fs.readFileSync(path.join(dir, name)).toString('base64');
  }
  return out;
}

// pdf.js asks for CMaps by bare name ("UniGB-UCS2-H") and standard fonts by file name.
const cmaps = encodeDir(path.join(DIST, 'cmaps'), (n) => n.endsWith('.bcmap'), (n) => n.replace(/\.bcmap$/, ''));
const fonts = encodeDir(path.join(DIST, 'standard_fonts'), (n) => /\.(pfb|ttf)$/.test(n));
fs.writeFileSync(
  path.join(VENDOR, 'pdf-offline-assets.js'),
  `${BANNER}\nwindow.__pdfjsOfflineAssets=${JSON.stringify({ cmaps, fonts })};\n`
);
console.log('vendor assets:', Object.keys(cmaps).length, 'cmaps,', Object.keys(fonts).length, 'fonts');
