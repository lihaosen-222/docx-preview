// End-to-end check of index.html opened straight from disk (file://):
// load a docx through the real <input type=file>, then exercise zoom controls and drop handler.
import path from 'node:path';
import fs from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const DOCX = path.join(ROOT, 'source', 'contract.docx');
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const PORT = 9338, CDP = `http://127.0.0.1:${PORT}`;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--disable-extensions', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(ROOT, '.edge-profile-verify')}`, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore', windowsHide: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let code = 0;
try {
  let up = false;
  for (let i = 0; i < 80; i++) { await sleep(250); try { if ((await fetch(`${CDP}/json/version`)).ok) { up = true; break; } } catch {} }
  if (!up) throw new Error('Edge CDP not ready');
  const targets = await (await fetch(`${CDP}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  const waiters = new Map(); let id = 0; const errors = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || 'exception');
    if (m.method === 'Log.entryAdded' && m.params?.entry?.level === 'error') errors.push(m.params.entry.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; waiters.set(n, (m) => m.error ? reject(new Error(method + ': ' + JSON.stringify(m.error))) : resolve(m)); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed'); return r.result?.result?.value; };
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  await send('Runtime.enable'); await send('Log.enable'); await send('DOM.enable'); await send('CSS.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: PAGE_URL });
  for (let i = 0; i < 50; i++) { await sleep(200); try { if (await evaluate('document.readyState === "complete"')) break; } catch {} }

  const initial = await evaluate(`({
    protocol: location.protocol,
    emptyVisible: !document.getElementById('emptyState').classList.contains('hidden'),
    zoomDisabled: document.getElementById('zoomIn').disabled && document.getElementById('zoomOut').disabled && document.getElementById('zoomFit').disabled,
    jszip: typeof window.JSZip, docxPreview: typeof (window.docx && window.docx.renderAsync),
    status: document.getElementById('status').textContent
  })`);
  console.log('INITIAL', JSON.stringify(initial));

  // Real file-input selection
  const { root } = (await send('DOM.getDocument', { depth: -1 })).result;
  const inputNodeId = (await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' })).result.nodeId;
  await send('DOM.setFileInputFiles', { nodeId: inputNodeId, files: [DOCX] });
  let ready = false;
  for (let i = 0; i < 80; i++) { await sleep(200); try { ready = await evaluate('document.documentElement.dataset.rendered === "true"'); } catch {} if (ready) break; }
  if (!ready) throw new Error('render after file input did not finish: ' + await evaluate('document.documentElement.dataset.rendered + " / " + document.getElementById("status").textContent'));

  const afterLoad = await evaluate(`({
    rendered: document.documentElement.dataset.rendered, pages: document.documentElement.dataset.pages,
    status: document.getElementById('status').textContent, fileName: document.getElementById('fileName').textContent,
    emptyHidden: document.getElementById('emptyState').classList.contains('hidden'),
    zoomLabel: document.getElementById('zoomLabel').textContent,
    controlsEnabled: !document.getElementById('zoomIn').disabled && !document.getElementById('zoomOut').disabled && !document.getElementById('zoomFit').disabled,
    title: document.querySelector('#container section.docx article p span').textContent,
    paragraphs: document.querySelectorAll('#container section.docx article > p').length,
    tables: document.querySelectorAll('#container section.docx table').length,
    sealImageLoaded: (() => { const im = document.querySelector('#container img'); return !!im && im.complete && im.naturalWidth > 0; })(),
    scrollWidth: document.getElementById('stage').scrollWidth, stageWidth: document.getElementById('stage').clientWidth
  })`);
  console.log('AFTER_LOAD', JSON.stringify(afterLoad));

  // Platform fonts actually used for title and body
  const fontTargets = { title: '#container section.docx article > p:first-child span', body: '#container section.docx article > p:nth-of-type(2) span' };
  for (const [name, sel] of Object.entries(fontTargets)) {
    const node = (await send('DOM.querySelector', { nodeId: root.nodeId, selector: sel })).result.nodeId;
    if (!node) { console.log('FONT', name, 'node not found'); continue; }
    const fonts = (await send('CSS.getPlatformFontsForNode', { nodeId: node })).result.fonts;
    console.log('FONT', name, JSON.stringify(fonts.map(f => ({ family: f.familyName, glyphs: f.glyphCount }))));
  }

  // Zoom controls
  const z = async (sel, times = 1) => { for (let i = 0; i < times; i++) await evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`); await sleep(80); return evaluate(`({ label: document.getElementById('zoomLabel').textContent, cssZoom: document.getElementById('container').style.getPropertyValue('--zoom'), pageHeight: document.querySelector('#container section.docx').getBoundingClientRect().height })`); };
  console.log('ZOOM_IN_x2', JSON.stringify(await z('#zoomIn', 2)));
  console.log('ZOOM_OUT_x1', JSON.stringify(await z('#zoomOut', 1)));
  console.log('ZOOM_FIT', JSON.stringify(await z('#zoomFit', 1)));

  // Drop handler with a File built from bytes (file:// cannot XHR local files, so inline the bytes)
  const b64 = fs.readFileSync(DOCX).toString('base64');
  const dropped = await evaluate(`(async () => {
    await new Promise(r => setTimeout(r, 0));
    for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 100)); if (document.documentElement.dataset.rendered === 'true') break; }
    const raw = atob(${JSON.stringify(b64)}); const bytes = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const file = new File([bytes], '拖放测试.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const dt = new DataTransfer(); dt.items.add(file);
    document.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    const duringDrag = document.body.classList.contains('dragging');
    document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 100)); if (document.getElementById('fileName').textContent === '拖放测试.docx' && document.documentElement.dataset.rendered === 'true') break; }
    return { duringDrag, fileName: document.getElementById('fileName').textContent, status: document.getElementById('status').textContent, pages: document.documentElement.dataset.pages, zoom: document.getElementById('zoomLabel').textContent, dragging: document.body.classList.contains('dragging') };
  })()`);
  console.log('DROP', JSON.stringify(dropped));

  // Empty submission should not throw
  const noop = await evaluate(`(() => { try { const i = document.getElementById('fileInput'); Object.defineProperty(i, 'files', { value: [], configurable: true }); i.dispatchEvent(new Event('change')); return 'ok'; } catch (e) { return String(e); } })()`);
  console.log('EMPTY_CHANGE', noop);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(ROOT, 'shots', 'verify-app.png'), Buffer.from(shot.result.data, 'base64'));
  console.log('CONSOLE_ERRORS', JSON.stringify(errors.filter(t => !/favicon/i.test(String(t)))));
  ws.close();
} catch (e) { console.error('VERIFY FAILED', e); code = 1; } finally { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(edge.pid)], { stdio: 'ignore' }); } catch {} }
process.exit(code);
