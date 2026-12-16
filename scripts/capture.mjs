import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

// Usage: node scripts/capture.mjs <out.png> [urlSuffix] [dpr]
const OUT = process.argv[2] || 'shots/page.png';
const SUFFIX = process.argv[3] || '';
const DPR = parseFloat(process.argv[4] || '1.5');
const PORT = 9334;
const CDP = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(import.meta.dirname, '..');
const TARGET = `http://127.0.0.1:8765/?file=source%2Fcontract.docx&chrome=0&metrics=1${SUFFIX}`;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--disable-extensions', '--disable-sync',
  '--no-first-run', '--no-default-browser-check', '--no-proxy-server',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(ROOT, '.edge-profile-capture')}`, 'about:blank'
], { stdio: 'ignore', windowsHide: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let exitCode = 0;
try {
  let up = false;
  for (let i = 0; i < 80; i++) { await sleep(250); try { if ((await fetch(`${CDP}/json/version`)).ok) { up = true; break; } } catch {} }
  if (!up) throw new Error('Edge CDP not ready');
  const targets = await (await fetch(`${CDP}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  const waiters = new Map(); let id = 0;
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; waiters.set(n, (m) => m.error ? reject(new Error(method + ': ' + JSON.stringify(m.error))) : resolve(m)); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed');
    return r.result?.result?.value;
  };
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1250, deviceScaleFactor: DPR, mobile: false });
  await send('Page.navigate', { url: TARGET });
  let ready = false;
  for (let i = 0; i < 100; i++) { await sleep(200); try { ready = await evaluate('document.documentElement.dataset.rendered === "true"'); } catch {} if (ready) break; }
  if (!ready) throw new Error('page did not render');
  const info = await evaluate(`(() => {
    const p = document.querySelector('#container section.docx');
    const r = p.getBoundingClientRect();
    const m = document.getElementById('layout-metrics');
    return { rect: { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }, metrics: m ? JSON.parse(m.textContent) : null, status: document.getElementById('status').textContent };
  })()`);
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: info.rect.x, y: info.rect.y, width: info.rect.width, height: info.rect.height, scale: 1 } });
  fs.writeFileSync(path.resolve(ROOT, OUT), Buffer.from(shot.result.data, 'base64'));
  fs.writeFileSync(path.resolve(ROOT, OUT.replace(/\.png$/i, '.json')), JSON.stringify(info.metrics, null, 2));
  console.log('captured', OUT, info.rect, info.status);
  ws.close();
} catch (e) {
  console.error('CAPTURE FAILED', e);
  exitCode = 1;
} finally {
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(edge.pid)], { stdio: 'ignore' }); } catch {}
}
process.exit(exitCode);
