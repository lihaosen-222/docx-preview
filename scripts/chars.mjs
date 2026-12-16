// Per-character layout dump for one paragraph: node scripts/chars.mjs [pIndex] [urlSuffix]
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const PIDX = parseInt(process.argv[2] || '1', 10);
const SUFFIX = process.argv[3] || '';
const PORT = 9336;
const CDP = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(import.meta.dirname, '..');
const TARGET = `http://127.0.0.1:8765/?file=source%2Fcontract.docx&chrome=0&metrics=1${SUFFIX}`;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(ROOT, '.edge-profile-chars')}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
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
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1250, deviceScaleFactor: 1.5, mobile: false });
  await send('Page.navigate', { url: TARGET });
  for (let i = 0; i < 100; i++) { await sleep(200); try { if (await evaluate('document.documentElement.dataset.rendered === "true"')) break; } catch {} }
  const expr = `(() => {
    const page = document.querySelector('#container section.docx');
    const pr = page.getBoundingClientRect();
    const ps = page.querySelectorAll('p');
    const p = ps[${PIDX}];
    const out = { text: p.textContent, fs: getComputedStyle(p).fontSize, weight: getComputedStyle(p).fontWeight, chars: [] };
    const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = w.nextNode())) {
      for (let i = 0; i < node.nodeValue.length; i++) {
        const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1);
        const b = r.getBoundingClientRect();
        const cs = getComputedStyle(node.parentElement);
        const x = (b.left - pr.left) * 0.75, x2 = (b.right - pr.left) * 0.75;
        out.chars.push({ c: node.nodeValue[i], x: +x.toFixed(2), x2: +x2.toFixed(2), w: +(x2 - x).toFixed(2), top: +((b.top - pr.top) * 0.75).toFixed(2), cls: node.parentElement.className || node.parentElement.tagName, ls: cs.letterSpacing, ff: cs.fontFamily.slice(0, 22), fs: cs.fontSize, fw: cs.fontWeight });
      }
    }
    return out;
  })()`;
  const res = await evaluate(expr);
  console.log('P' + PIDX, 'fs=' + res.fs, 'weight=' + res.weight, JSON.stringify(res.text).slice(0, 60));
  for (const c of res.chars) console.log(JSON.stringify(c.c), 'x=' + c.x, 'x2=' + c.x2, 'w=' + c.w, 'top=' + c.top, 'ls=' + c.ls, 'fw=' + c.fw, c.cls, c.fs, c.ff);
  ws.close();
} catch (e) { console.error('CHARS FAILED', e); exitCode = 1; } finally { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(edge.pid)], { stdio: 'ignore' }); } catch {} }
process.exit(exitCode);
