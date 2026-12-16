(function () {
  'use strict';

  var container = document.getElementById('container');
  var emptyState = document.getElementById('emptyState');
  var errorBox = document.getElementById('errorBox');
  var stage = document.getElementById('stage');
  var fileInput = document.getElementById('fileInput');
  var openBtn = document.getElementById('openBtn');
  var fileNameEl = document.getElementById('fileName');
  var statusEl = document.getElementById('status');
  var zoomLabel = document.getElementById('zoomLabel');
  var btnOut = document.getElementById('zoomOut');
  var btnIn = document.getElementById('zoomIn');
  var btnFit = document.getElementById('zoomFit');

  var BASE_PAGE_WIDTH = 794; // A4 width at 96dpi, in CSS px
  var zoom = 1;
  var pageCount = 0;
  var renderToken = 0;

  var RENDER_OPTIONS = {
    className: 'docx',
    inWrapper: true,
    breakPages: true,
    ignoreLastRenderedPageBreak: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    renderComments: false,
    useBase64URL: true,
    experimental: false,
    trimXmlDeclaration: true,
    debug: false
  };

  function setStatus(text) { statusEl.textContent = text || ''; }

  function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
  }

  function clearError() {
    errorBox.textContent = '';
    errorBox.classList.add('hidden');
  }

  function applyZoom(next) {
    zoom = Math.min(2.5, Math.max(0.4, Math.round(next * 100) / 100));
    container.style.setProperty('--zoom', String(zoom));
    zoomLabel.textContent = Math.round(zoom * 100) + '%';
    btnOut.disabled = zoom <= 0.4;
    btnIn.disabled = zoom >= 2.5;
  }

  function fitWidth() {
    if (!pageCount) return;
    var page = container.querySelector('section.docx');
    var pageWidth = page ? page.getBoundingClientRect().width / zoom : BASE_PAGE_WIDTH;
    var available = stage.clientWidth - 48;
    applyZoom(Math.min(1.5, available / pageWidth));
    stage.scrollLeft = 0;
  }

  function updateControls() {
    var hasDoc = pageCount > 0;
    btnOut.disabled = !hasDoc || zoom <= 0.4;
    btnIn.disabled = !hasDoc || zoom >= 2.5;
    btnFit.disabled = !hasDoc;
  }

  async function readDocGrid(blob) {
    try {
      var zip = await window.JSZip.loadAsync(blob);
      var entry = zip.file('word/document.xml');
      if (!entry) return null;
      var xml = await entry.async('string');
      var m = xml.match(/<w:docGrid\b[^>]*\bw:linePitch="(\d+)"/);
      return m ? parseInt(m[1], 10) : null;
    } catch (e) {
      return null;
    }
  }

  // Word lays out "multiple" line spacing against the document grid (docGrid linePitch).
  // docx-preview emits unitless line-height (spacing/240), which is too tight on grid documents.
  function applyDocGrid(root, linePitchTwips) {
    if (!linePitchTwips) return;
    var pitchPt = linePitchTwips / 20;
    root.querySelectorAll('p').forEach(function (p) {
      var lh = (p.style.lineHeight || '').trim();
      if (/^\d*\.?\d+$/.test(lh)) {
        var mult = parseFloat(lh);
        // Word grows the line box for runs larger than the grid pitch (e.g. a 15pt title on a 15.6pt grid).
        var maxFontPx = parseFloat(getComputedStyle(p).fontSize) || 0;
        p.querySelectorAll('span').forEach(function (s) {
          var f = parseFloat(getComputedStyle(s).fontSize) || 0;
          if (f > maxFontPx) maxFontPx = f;
        });
        var basePt = Math.max(pitchPt, maxFontPx * 0.75 * 1.3867);
        var lineHeightPt = mult * basePt;
        p.style.lineHeight = lineHeightPt.toFixed(2) + 'pt';
        // An empty paragraph still occupies one grid line in Word; CSS collapses it to min-height:1em.
        if (!p.textContent.trim()) p.style.minHeight = lineHeightPt.toFixed(2) + 'pt';
        // Mixed font sizes (e.g. a 15pt title on a 10.5pt body strut) make Chromium's line box a
        // couple of points taller than line-height. Pin single-line boxes to the Word grid value.
        var desiredPx = lineHeightPt / 0.75;
        var rectH = p.getBoundingClientRect().height;
        if (rectH > desiredPx + 1 && rectH < desiredPx * 1.5) {
          p.style.height = lineHeightPt.toFixed(2) + 'pt';
        }
      }
    });
  }

  // Runs that only declare a Latin font (e.g. "Times New Roman") would fall back to the
  // browser's default CJK sans-serif. Word uses 宋体 for those glyphs, so add it explicitly.
  function ensureCjkFallback(root) {
    root.querySelectorAll('[style*="font-family"]').forEach(function (el) {
      var ff = el.style.fontFamily;
      if (ff && !/宋体|SimSun/i.test(ff)) {
        el.style.fontFamily = ff + ', "宋体", SimSun, serif';
      }
    });
  }

  // The source marks the title run bold. WPS synthesises the bold face without widening glyph
  // advances (15pt per glyph), while Chromium's synthetic bold adds ~0.29pt per glyph and pushes
  // a 4-glyph title to 61.2pt wide instead of 60.12pt. Cancel that extra advance with tracking.
  function normalizeBoldWeight(root) {
    root.querySelectorAll('p').forEach(function (p) {
      p.querySelectorAll('span').forEach(function (s) {
        if (parseFloat(getComputedStyle(s).fontSize) < 19) return;
        var fw = getComputedStyle(s).fontWeight;
        if (fw === 'bold' || fw === 'bolder' || parseInt(fw, 10) >= 600) {
          s.style.letterSpacing = '-0.2625pt';
        }
      });
    });
  }

  // Word's "automatically adjust spacing between East Asian and Latin text / numbers":
  // about 1/4 em between a CJK ideograph and an ASCII letter/digit. Full-width punctuation
  // (e.g. "：") does NOT take part in this adjustment.
  var CJK_IDEO = /[\u3400-\u9fff]/;
  var LATIN_NUM = /[A-Za-z0-9]/;
  function needsAutospace(a, b) {
    return (CJK_IDEO.test(a) && LATIN_NUM.test(b)) || (LATIN_NUM.test(a) && CJK_IDEO.test(b));
  }
  function applyAutoSpacing(root) {
    root.querySelectorAll('p').forEach(function (p) {
      var walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, null);
      var nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      var prevChar = '';
      nodes.forEach(function (node) {
        var text = node.nodeValue;
        if (!text) return;
        var frag = document.createDocumentFragment();
        var buf = '';
        function flush() { if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; } }
        function spacer() { var s = document.createElement('span'); s.className = 'docx-autospace'; frag.appendChild(s); }
        for (var i = 0; i < text.length; i++) {
          var ch = text[i];
          var prev = i === 0 ? prevChar : text[i - 1];
          if (prevChar !== '' || i > 0) {
            if (needsAutospace(prev, ch)) {
              flush();
              spacer();
            }
          }
          buf += ch;
        }
        flush();
        node.parentNode.replaceChild(frag, node);
        prevChar = text[text.length - 1];
      });
    });
  }

  // Spaces inside runs declared as Times New Roman are measured with 宋体 (0.5em) by WPS,
  // not with the Latin face (0.25em). Wrap them so the CSS class can apply the East Asian font.
  function wrapSpaces(root) {
    root.querySelectorAll('p').forEach(function (p) {
      var walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, null);
      var nodes = [];
      while (walker.nextNode()) {
        var node = walker.currentNode;
        if (node.nodeValue && node.nodeValue.indexOf(' ') >= 0) nodes.push(node);
      }
      nodes.forEach(function (node) {
        var text = node.nodeValue;
        var frag = document.createDocumentFragment();
        var m, re = / +/g, last = 0;
        while ((m = re.exec(text))) {
          if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
          var sp = document.createElement('span');
          sp.className = 'docx-space';
          sp.textContent = m[0];
          frag.appendChild(sp);
          last = m.index + m[0].length;
        }
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        node.parentNode.replaceChild(frag, node);
      });
    });
  }

  // WPS compresses two adjacent full-width punctuation marks: when a closing mark such as "）"
  // is directly followed by another punctuation mark ("）：" in this contract), it is the closing
  // mark that only advances ~0.5em; the following mark still advances a full em.
  var CLOSING_PUNCT = /[\uFF09\u3011\u300B\u201D\u2019\u300D\u300F]/;
  var SQUEEZABLE_PUNCT = /[\uFF1A\uFF0C\u3002\u3001\uFF1B\uFF01\uFF1F\uFF09\u3011\u300B\u201D\u2019]/;
  function squeezeAdjacentPunctuation(root) {
    root.querySelectorAll('p').forEach(function (p) {
      var walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, null);
      var nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(function (node, ni) {
        var text = node.nodeValue;
        if (!text) return;
        function nextChar(i) {
          if (i + 1 < text.length) return text[i + 1];
          for (var k = ni + 1; k < nodes.length; k++) if (nodes[k].nodeValue.length) return nodes[k].nodeValue[0];
          return '';
        }
        var frag = document.createDocumentFragment();
        var buf = '';
        function flush() { if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; } }
        for (var i = 0; i < text.length; i++) {
          var ch = text[i];
          if (CLOSING_PUNCT.test(ch) && SQUEEZABLE_PUNCT.test(nextChar(i))) {
            flush();
            var mark = document.createElement('span');
            mark.className = 'docx-punct-squeeze';
            mark.textContent = ch;
            frag.appendChild(mark);
          } else {
            buf += ch;
          }
        }
        flush();
        node.parentNode.replaceChild(frag, node);
      });
    });
  }

  // A line that overflows the text column by a hair (Word squeezes the punctuation of such
  // near-full lines to keep them on one line, e.g. P1 ends 0.09pt before the right margin)
  // would wrap in Chromium. Tighten tracking by the tiny deficit so it stays a single line.
  function fitNearlyFullLines(root) {
    root.querySelectorAll('p').forEach(function (p) {
      if (p.closest('table')) return;
      var cs = getComputedStyle(p);
      if (cs.textAlign === 'center' || cs.textAlign === 'right' || cs.textAlign === 'end') return;
      var prevLs = p.style.letterSpacing;
      p.classList.add('docx-nowrap-probe');
      var range = document.createRange();
      range.selectNodeContents(p);
      var naturalPt = range.getBoundingClientRect().width * 0.75;
      p.classList.remove('docx-nowrap-probe');
      var availPt = p.getBoundingClientRect().width * 0.75;
      var overflowPt = naturalPt - availPt;
      if (prevLs) p.style.letterSpacing = prevLs;
      if (overflowPt <= 0.02 || overflowPt > 2.5) return;
      var tighten = (overflowPt + 0.3) / Math.max(1, p.textContent.length);
      p.style.letterSpacing = (-tighten).toFixed(3) + 'pt';
    });
  }

  // Word does not underline spaces left hanging at the end of a wrapped line. Chromium keeps
  // them in the line box and paints their underline, so drop the decoration on those spans.
  function trimHangingUnderline(root) {
    root.querySelectorAll('p').forEach(function (p) {
      var pRight = p.getBoundingClientRect().right;
      p.querySelectorAll('.docx-space').forEach(function (sp) {
        var r = sp.getBoundingClientRect();
        if (r.left < pRight - 1.5) return;
        var el = sp.parentElement;
        while (el && el !== p) {
          var cs = getComputedStyle(el);
          if (cs.textDecorationLine.indexOf('underline') >= 0) {
            if (!el.textContent.trim()) el.style.textDecoration = 'none';
            break;
          }
          el = el.parentElement;
        }
      });
    });
  }

  // Floating images (wrapNone) are rendered inside a zero-size inline-block; the image itself stays
  // in flow and inflates the line/row height. Taking it out of flow restores Word's layout.
  function normalizeFloatingImages(root) {
    root.querySelectorAll('img').forEach(function (img) {
      var holder = img.parentElement;
      if (holder && holder.tagName === 'DIV' && holder.style.width === '0px' && holder.style.height === '0px') {
        img.style.position = 'absolute';
        img.style.left = '0px';
        img.style.top = '0px';
        // Word measures the anchor's top offset from the paragraph top, not from the text baseline.
        holder.style.verticalAlign = 'top';
      }
    });
  }

  // docx-preview trusts tcW percentages for table width, while Word/WPS follow tblGrid.
  // Use the grid column widths so borders, wrapping and page overflow match the original.
  function normalizeTables(root) {
    root.querySelectorAll('table').forEach(function (table) {
      var cols = table.querySelectorAll(':scope > colgroup > col');
      var sumPt = 0;
      cols.forEach(function (col) {
        var w = parseFloat(col.style.width);
        if (/pt$/.test(col.style.width) && !isNaN(w)) sumPt += w;
      });
      if (!sumPt) return;
      table.style.width = sumPt + 'pt';
      table.style.tableLayout = 'fixed';
      var parent = table.parentElement;
      var tablePx = sumPt * 96 / 72;
      var parentWidth = parent.clientWidth;
      if (tablePx > parentWidth + 0.5) {
        var offset = (parentWidth - tablePx) / 2;
        table.style.marginLeft = offset + 'px';
        table.style.marginRight = offset + 'px';
      }
    });
  }

  function collectMetrics(root) {
    var page = root.querySelector('section.docx');
    if (!page) return null;
    var pr = page.getBoundingClientRect();
    function rel(el) {
      var r = el.getBoundingClientRect();
      return {
        x: +((r.left - pr.left) * 0.75).toFixed(2),
        y: +((r.top - pr.top) * 0.75).toFixed(2),
        w: +(r.width * 0.75).toFixed(2),
        h: +(r.height * 0.75).toFixed(2)
      };
    }
    var article = page.querySelector(':scope > article') || page.querySelector('article');
    function lineRects(p) {
      var range = document.createRange();
      range.selectNodeContents(p);
      var rects = Array.prototype.map.call(range.getClientRects(), function (r) {
        return { x: +((r.left - pr.left) * 0.75).toFixed(2), y: +((r.top - pr.top) * 0.75).toFixed(2), x2: +((r.right - pr.left) * 0.75).toFixed(2), w: +(r.width * 0.75).toFixed(2) };
      }).filter(function (r) { return r.w > 0.1; });
      var lines = [];
      rects.forEach(function (r) {
        var line = lines.find(function (l) { return Math.abs(l.y - r.y) < 2; });
        if (!line) { line = { y: r.y, x: r.x, x2: r.x2 }; lines.push(line); }
        else { line.x = Math.min(line.x, r.x); line.x2 = Math.max(line.x2, r.x2); }
      });
      lines.sort(function (a, b) { return a.y - b.y; });
      return lines.map(function (l) { return { x: +l.x.toFixed(2), x2: +l.x2.toFixed(2), w: +(l.x2 - l.x).toFixed(2), y: l.y }; });
    }
    var result = { page: rel(page), pagePx: { w: pr.width, h: pr.height }, paras: [], tables: [], imgs: [] };
    Array.prototype.forEach.call(page.querySelectorAll('p'), function (p, idx) {
      var inTable = !!p.closest('table');
      var cs = getComputedStyle(p);
      var runs = [];
      if (!inTable) {
        p.querySelectorAll('span').forEach(function (s) {
          if (!s.textContent) return;
          var scs = getComputedStyle(s);
          runs.push(Object.assign({ text: s.textContent.slice(0, 24), font: scs.fontFamily, size: scs.fontSize }, rel(s)));
        });
      }
      result.paras.push(Object.assign({ idx: idx, inTable: inTable, text: p.textContent.replace(/\s+/g, ' ').trim().slice(0, 48), lh: cs.lineHeight, fs: cs.fontSize, lines: lineRects(p), runs: runs }, rel(p)));
    });

    Array.prototype.forEach.call(article.children, function (el) {
      if (el.tagName === 'TABLE') {
        var rows = el.querySelectorAll(':scope > tr, :scope > tbody > tr');
        var firstRow = rows[0];
        result.tables.push(Object.assign({
          cols: Array.prototype.map.call(el.querySelectorAll(':scope > colgroup > col'), function (c) { return c.style.width; }),
          rows: Array.prototype.map.call(rows, rel),
          cells0: firstRow ? Array.prototype.map.call(firstRow.children, rel) : []
        }, rel(el)));
      }
    });
    Array.prototype.forEach.call(root.querySelectorAll('img'), function (im) {
      result.imgs.push(Object.assign({ alt: im.alt || '' }, rel(im)));
    });
    return result;
  }

  function storeMetrics(root) {
    try {
      var metrics = collectMetrics(root);
      var el = document.getElementById('layout-metrics');
      if (!el) {
        el = document.createElement('script');
        el.type = 'application/json';
        el.id = 'layout-metrics';
        document.body.appendChild(el);
      }
      el.textContent = JSON.stringify(metrics);
    } catch (e) {
      console.error('metrics failed', e);
    }
  }

  async function renderDocx(blob, name) {
    var token = ++renderToken;
    clearError();
    container.innerHTML = '';
    container.style.removeProperty('--zoom');
    emptyState.classList.add('hidden');
    fileNameEl.textContent = name || '未命名文档';
    fileNameEl.title = name || '';
    setStatus('正在解析…');
    zoom = 1;
    pageCount = 0;
    updateControls();

    try {
      var started = performance.now();
      var linePitch = await readDocGrid(blob);
      await window.docx.renderAsync(blob, container, null, RENDER_OPTIONS);
      if (token !== renderToken) return; // superseded by a newer file
      applyDocGrid(container, linePitch);
      ensureCjkFallback(container);
      normalizeBoldWeight(container);
      normalizeFloatingImages(container);
      normalizeTables(container);
      applyAutoSpacing(container);
      wrapSpaces(container);
      squeezeAdjacentPunctuation(container);
      fitNearlyFullLines(container);
      trimHangingUnderline(container);
      if (new URLSearchParams(location.search).get('metrics') === '1') storeMetrics(container);
      var pages = container.querySelectorAll('section.docx');
      pageCount = pages.length;
      if (!pageCount) throw new Error('文档中没有可渲染的页面内容。');
      applyZoom(1);
      updateControls();
      setStatus('已渲染 ' + pageCount + ' 页 · ' + Math.round(performance.now() - started) + ' ms');
      document.documentElement.dataset.rendered = 'true';
      document.documentElement.dataset.pages = String(pageCount);
    } catch (err) {
      if (token !== renderToken) return;
      console.error('DOCX render failed:', err);
      fileNameEl.textContent = name || '未命名文档';
      setStatus('渲染失败');
      document.documentElement.dataset.rendered = 'error';
      showError('无法渲染该文档：' + (err && err.message ? err.message : String(err)));
    }
  }

  async function loadFromUrl(url, name) {
    setStatus('正在加载…');
    try {
      var res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var buf = await res.arrayBuffer();
      await renderDocx(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), name || url.split('/').pop());
    } catch (err) {
      setStatus('加载失败');
      document.documentElement.dataset.rendered = 'error';
      showError('无法加载文档：' + (err && err.message ? err.message : String(err)));
    }
  }

  function handleFile(file) {
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) {
      showError('仅支持 .docx 文件，请先将 .doc 另存为 .docx。');
      return;
    }
    renderDocx(file, file.name);
  }

  openBtn.addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () {
    handleFile(fileInput.files && fileInput.files[0]);
    fileInput.value = '';
  });

  btnOut.addEventListener('click', function () { applyZoom(zoom - 0.1); updateControls(); });
  btnIn.addEventListener('click', function () { applyZoom(zoom + 0.1); updateControls(); });
  btnFit.addEventListener('click', fitWidth);

  window.addEventListener('keydown', function (ev) {
    if (!(ev.ctrlKey || ev.metaKey)) return;
    if (ev.key === '=' || ev.key === '+') { ev.preventDefault(); applyZoom(zoom + 0.1); updateControls(); }
    if (ev.key === '-') { ev.preventDefault(); applyZoom(zoom - 0.1); updateControls(); }
    if (ev.key === '0') { ev.preventDefault(); applyZoom(1); updateControls(); }
  });

  // Drag and drop anywhere on the page
  ['dragenter', 'dragover'].forEach(function (type) {
    document.addEventListener(type, function (ev) {
      ev.preventDefault();
      document.body.classList.add('dragging');
    });
  });
  ['dragleave', 'drop'].forEach(function (type) {
    document.addEventListener(type, function (ev) {
      ev.preventDefault();
      if (type === 'dragleave' && ev.relatedTarget) return;
      document.body.classList.remove('dragging');
    });
  });
  document.addEventListener('drop', function (ev) {
    ev.preventDefault();
    var file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  // Query parameters for automated checks: ?file=source/contract.docx&zoom=1&chrome=0
  var params = new URLSearchParams(location.search);
  var fileParam = params.get('file');
  if (params.get('chrome') === '0') document.querySelector('.toolbar').classList.add('hidden');
  if (params.get('zoom')) applyZoom(parseFloat(params.get('zoom')) || 1);
  updateControls();
  if (fileParam) {
    var name = params.get('name') || decodeURIComponent(fileParam.split('/').pop());
    loadFromUrl(fileParam, name);
  }
})();
