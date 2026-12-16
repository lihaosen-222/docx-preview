// Evaluate an expression file in the rendered page: node scripts/evalpage.mjs expr.js
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
const EXPR = fs.readFileSync(process.argv[2], 'utf8');
const PORT = 9337, CDP = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(import.meta.dirname, '..');
const TARGET = `http://127.0.0.1:8765/?file=source%2Fcontract.docx&chrome=0&metrics=1`;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(ROOT, '.edge-profile-eval')}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let code = 0;
try {
  let up = false;
  for (let i = 0; i < 80; i++) { await sleep(250); try { if ((await fetch(`${CDP}/json/version`)).ok) { up = true; break; } } catch {} }
  if (!up) throw new Error('Edge CDP not ready');
  const ws = new WebSocket((await (await fetch(`${CDP}/json/list`)).json()).find((t) => t.type === 'page').webSocketDebuggerUrl);
  const waiters = new Map(); let id = 0;
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; waiters.set(n, (m) => m.error ? reject(new Error(method + ': ' + JSON.stringify(m.error))) : resolve(m)); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed'); return r.result?.result?.value; };
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1250, deviceScaleFactor: 1.5, mobile: false });
  await send('Page.navigate', { url: TARGET });
  for (let i = 0; i < 100; i++) { await sleep(200); try { if (await evaluate('document.documentElement.dataset.rendered === "true"')) break; } catch {} }
  const res = await evaluate(EXPR);
  console.log(typeof res === 'string' ? res : JSON.stringify(res, null, 1));
  ws.close();
} catch (e) { console.error('EVAL FAILED', e); code = 1; } finally { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(edge.pid)], { stdio: 'ignore' }); } catch {} }
process.exit(code);
