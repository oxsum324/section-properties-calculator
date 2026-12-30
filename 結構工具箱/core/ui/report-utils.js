/* 計算書純工具的單一來源；factory 可內嵌於下載 HTML，無需 opener 或網路。 */
(function (root, createReportUtils) {
  if (typeof module === 'object' && module.exports) {
    module.exports = { createReportUtils };
  } else {
    root.StructReportUtilsFactory = createReportUtils;
    root.StructReportUtils = createReportUtils(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function createReportUtils(runtime) {
  function escapeHtml(value, quotes = 'all') {
    let text = String(value ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (quotes !== 'none') text = text.replace(/"/g, '&quot;');
    if (quotes === 'all') text = text.replace(/'/g, '&#39;');
    return text;
  }

  function formatTimestamp(value) {
    const date = value instanceof Date ? value : new Date(value);
    const pad = n => String(n).padStart(2, '0');
    const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())];
    return day.join('/') + ' ' + [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':');
  }

  function normalizeFingerprintValue(value) {
    if (value == null) return null;
    if (Array.isArray(value)) return value.map(normalizeFingerprintValue);
    if (typeof value === 'object') {
      const normalized = {};
      Object.keys(value).sort().forEach((key) => {
        if (key === 'dataURL' || key === 'html') return;
        normalized[key] = normalizeFingerprintValue(value[key]);
      });
      return normalized;
    }
    return String(value);
  }

  function fingerprintHash(text, seed) {
    let hash = seed >>> 0;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }

  function cleanText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function containsTexFormula(value) {
    const text = String(value ?? '')
      .replace(/<[s]cript\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<[s]tyle\b[^>]*>[\s\S]*?<\/style>/gi, '');
    return text.includes('\\(') || text.includes('\\[');
  }

  function readTexCommand(text, index) {
    const name = /^[A-Za-z]+|^[\s\S]/.exec(text.slice(index + 1))?.[0] || '';
    return { name, next: index + 1 + name.length };
  }

  function readTexGroup(text, index) {
    let cursor = index;
    while (/\s/.test(text[cursor] || '')) cursor += 1;
    if (text[cursor] !== '{') {
      if (text[cursor] === '\\') {
        const command = readTexCommand(text, cursor);
        return { value: text.slice(cursor, command.next), next: command.next };
      }
      return { value: text[cursor] || '', next: Math.min(cursor + 1, text.length) };
    }
    const start = cursor + 1;
    let depth = 1;
    cursor = start;
    while (cursor < text.length && depth > 0) {
      if (text[cursor] === '\\') cursor += 1;
      else if (text[cursor] === '{') depth += 1;
      else if (text[cursor] === '}') depth -= 1;
      cursor += 1;
    }
    return { value: text.slice(start, depth === 0 ? cursor - 1 : cursor), next: cursor };
  }

  function formatTexFallback(value) {
    const symbols = {
      alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ',
      nu: 'ν', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
      Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
      times: '×', cdot: '·', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠',
      approx: '≈', equiv: '≡', infty: '∞', sum: 'Σ', prod: 'Π', int: '∫', to: '→', rightarrow: '→',
      leftarrow: '←', degree: '°', percent: '%',
    };

    function convert(text) {
      let output = '', index = 0;
      function argument() {
        const group = readTexGroup(text, index);
        index = group.next;
        return convert(group.value);
      }
      while (index < text.length) {
        const char = text[index++];
        if (char === '{' || char === '}') continue;
        if (char === '_' || char === '^') {
          output += char + '(' + argument() + ')';
        } else if (char !== '\\') {
          output += char;
        } else {
          const { name, next } = readTexCommand(text, index - 1);
          index = next;
          if (['(', ')', '[', ']', 'left', 'right', 'displaystyle', 'textstyle', 'limits'].includes(name)) continue;
          if (name === 'frac') output += '(' + argument() + ') / (' + argument() + ')';
          else if (name === 'sqrt') output += '√(' + argument() + ')';
          else if (['text', 'mathrm', 'mathbf', 'mathit', 'operatorname'].includes(name)) output += argument();
          else if ([',', ';', ':', '!', 'quad', 'qquad', 'enspace', 'thinspace', '\\'].includes(name)) output += ' ';
          else output += symbols[name] || name;
        }
      }
      return output;
    }

    return cleanText(convert(String(value ?? '')));
  }

  function mathState(documentRef, ready) {
    const doc = documentRef || runtime.document;
    const classes = doc?.documentElement?.classList;
    if (!classes) return false;
    if (!ready) markAlternativeEquationFallbacks(doc);
    classes.remove(ready ? 'mathjax-fallback' : 'mathjax-ready');
    classes.add(ready ? 'mathjax-ready' : 'mathjax-fallback');
    return true;
  }
  const setMathJaxFallbackState = doc => mathState(doc, false);
  const setMathJaxReadyState = doc => mathState(doc, true);

  function markAlternativeEquationFallbacks(documentRef) {
    const doc = documentRef || runtime.document;
    if (!doc || typeof doc.querySelectorAll !== 'function') return 0;
    let count = 0;
    doc.querySelectorAll('.equation-math-wrap').forEach(function (wrap) {
      if (wrap.querySelector('.mono--fallback, .equation-list--fallback')) {
        wrap.classList.add('mathjax-use-text-fallback');
        count += 1;
      }
    });
    return count;
  }

  function prepareMathFallbackMarkup(value, documentRef) {
    const html = String(value ?? '');
    const doc = documentRef || runtime.document;
    if (!containsTexFormula(html) || !doc || typeof doc.createElement !== 'function' || typeof doc.createTreeWalker !== 'function') return html;
    const template = doc.createElement('template');
    template.innerHTML = html;
    const root = template.content || template;
    function span(kind, text) {
      const el = doc.createElement('span');
      el.className = kind;
      el.textContent = text;
      return el;
    }
    const walker = doc.createTreeWalker(root, doc.defaultView?.NodeFilter?.SHOW_TEXT || 4);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    const expression = /\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g;
    nodes.forEach(function (textNode) {
      const parent = textNode.parentElement;
      if (!parent || parent.closest('script, style, noscript, textarea, .mathjax-source, .mathjax-readable-fallback')) return;
      const wrap = parent.closest('.equation-math')?.closest('.equation-math-wrap');
      if (wrap && wrap.querySelector('.mono--fallback, .equation-list--fallback')) {
        wrap.classList.add('mathjax-use-text-fallback');
        return;
      }
      const source = textNode.nodeValue || '';
      if (!containsTexFormula(source)) return;
      expression.lastIndex = 0;
      let match, cursor = 0;
      const fragment = doc.createDocumentFragment();
      while ((match = expression.exec(source))) {
        if (match.index > cursor) fragment.appendChild(doc.createTextNode(source.slice(cursor, match.index)));
        fragment.appendChild(span('mathjax-source', match[0]));
        fragment.appendChild(span('mathjax-readable-fallback', formatTexFallback(match[0])));
        cursor = match.index + match[0].length;
      }
      if (cursor === 0) return;
      if (cursor < source.length) fragment.appendChild(doc.createTextNode(source.slice(cursor)));
      textNode.parentNode.replaceChild(fragment, textNode);
    });
    markAlternativeEquationFallbacks(root);
    return template.innerHTML;
  }

  function applyMathJaxFallback(documentRef) {
    const doc = documentRef || runtime.document;
    if (!doc) return 0;
    setMathJaxFallbackState(doc);
    return doc.querySelectorAll ? doc.querySelectorAll('.mathjax-readable-fallback, .mathjax-use-text-fallback').length : 0;
  }

  function openReportDocument(html, windowRef, features, onLoad) {
    const win = windowRef || runtime;
    if (typeof win?.open !== 'function' || typeof win.Blob !== 'function' || typeof win.URL?.createObjectURL !== 'function') return null;
    const blob = new win.Blob([String(html ?? '')], { type: 'text/html;charset=utf-8' });
    const reportUrl = win.URL.createObjectURL(blob);
    let popup, closePoll, released = false, loaded = false;
    function release() {
      if (released) return;
      released = true;
      if (closePoll != null && typeof win.clearInterval === 'function') win.clearInterval(closePoll);
      win.URL.revokeObjectURL(reportUrl);
    }
    try {
      const mobile = win.matchMedia?.('(max-width: 720px)').matches;
      popup = win.open('about:blank', '_blank', mobile ? '' : (features || ''));
    } catch (error) {
      release();
      throw error;
    }
    if (!popup) {
      release();
      return null;
    }
    function handleLoad() {
      if (loaded) return;
      try { if (popup.location.href !== reportUrl) return; } catch (_) { return; }
      loaded = true;
      release();
      if (typeof onLoad === 'function') onLoad(popup);
    }
    if (typeof popup.addEventListener === 'function') popup.addEventListener('load', handleLoad);
    if (typeof win.setInterval === 'function') {
      closePoll = win.setInterval(() => { if (popup.closed) release(); }, 250);
    }
    try {
      popup.location.replace(reportUrl);
    } catch (error) {
      release();
      try { popup.close(); } catch (_) {}
      throw error;
    }
    return popup;
  }

  function loadMathJaxOrFallback(windowRef, documentRef, options) {
    const win = windowRef || runtime;
    const doc = documentRef || win?.document || runtime.document;
    const timeoutMs = Number.isFinite(options?.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 12000;
    if (!win || !doc || !doc.head || doc.documentElement?.classList?.contains('mathjax-fallback')
      || !containsTexFormula(doc.body?.innerHTML || '')) return Promise.resolve(false);

    const typeset = () => typeof win.MathJax?.typesetPromise === 'function'
      ? Promise.resolve(win.MathJax.typesetPromise([doc.body]))
      : Promise.reject(new Error('MathJax 未就緒'));
    function complete(ready) {
      if (ready) setMathJaxReadyState(doc);
      else applyMathJaxFallback(doc);
      return ready;
    }
    if (typeof win.MathJax?.typesetPromise === 'function') {
      return typeset().then(() => complete(true), () => complete(false));
    }

    win.MathJax = {
      tex: { inlineMath: [['\\(', '\\)']], displayMath: [['\\[', '\\]']] },
      svg: { fontCache: 'global' },
      startup: { typeset: false },
    };
    setMathJaxFallbackState(doc);
    const script = doc.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js';
    script.async = true;
    script.setAttribute('data-report-mathjax-runtime', 'true');
    return new Promise(resolve => {
      let timer, settled = false;
      function finish(ready) {
        if (settled) return;
        settled = true;
        win.clearTimeout(timer);
        if (!ready) script.parentNode?.removeChild(script);
        resolve(complete(ready));
      }
      const fail = () => finish(false);
      timer = win.setTimeout(fail, timeoutMs);
      script.onload = () => typeset().then(() => finish(true), fail);
      script.onerror = fail;
      doc.head.appendChild(script);
    });
  }

  function artifactBaseName(reportTitle, documentLabel, fingerprint) {
    return [reportTitle, documentLabel, fingerprint].filter(Boolean).join('_')
      .replace(/[<>:"/|?*]/g, '-').split(String.fromCharCode(92)).join('-').trim();
  }

  // 保留既有 UTF-8 轉換：無 TextEncoder 時孤立 surrogate 仍拋出 URIError。
  function sha256Text(value) {
    const bytes = typeof runtime.TextEncoder === 'function'
      ? Array.from(new runtime.TextEncoder().encode(String(value || '')))
      : Array.from(unescape(encodeURIComponent(String(value || '')))).map(function (char) { return char.charCodeAt(0); });
    const bitLength = bytes.length * 8;
    bytes.push(128);
    while (bytes.length % 64 !== 56) bytes.push(0);
    const high = Math.floor(bitLength / 4294967296);
    const low = bitLength >>> 0;
    [high, low].forEach(function (word) {
      bytes.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
    });
    let h = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225];
    const k = [1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298];
    function rotr(word, amount) { return (word >>> amount) | (word << (32 - amount)); }
    for (let offset = 0; offset < bytes.length; offset += 64) {
      const w = new Array(64);
      for (let index = 0; index < 16; index += 1) {
        const pos = offset + index * 4;
        w[index] = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0;
      }
      for (let wi = 16; wi < 64; wi += 1) {
        const s0 = rotr(w[wi - 15], 7) ^ rotr(w[wi - 15], 18) ^ (w[wi - 15] >>> 3);
        const s1 = rotr(w[wi - 2], 17) ^ rotr(w[wi - 2], 19) ^ (w[wi - 2] >>> 10);
        w[wi] = (w[wi - 16] + s0 + w[wi - 7] + s1) >>> 0;
      }
      let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (let round = 0; round < 64; round += 1) {
        const sum1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const choice = (e & f) ^ ((~e) & g);
        const temp1 = (hh + sum1 + choice + k[round] + w[round]) >>> 0;
        const sum0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const majority = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (sum0 + majority) >>> 0;
        hh = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h = [(h[0] + a) >>> 0, (h[1] + b) >>> 0, (h[2] + c) >>> 0, (h[3] + d) >>> 0,
        (h[4] + e) >>> 0, (h[5] + f) >>> 0, (h[6] + g) >>> 0, (h[7] + hh) >>> 0];
    }
    return h.map(function (word) { return word.toString(16).padStart(8, '0'); }).join('');
  }

  // 下載是效果邊界；保持原先同步 click 與 1000 ms 後 revoke 的次序。
  function downloadBlob(blob, fileName) {
    const url = runtime.URL.createObjectURL(blob);
    const link = runtime.document.createElement('a');
    link.href = url;
    link.download = fileName;
    runtime.document.body.appendChild(link);
    link.click();
    link.remove();
    runtime.setTimeout(function () { runtime.URL.revokeObjectURL(url); }, 1000);
  }

  const mobilePdfPrintHelpHtml = `
<details id="reportPdfHelp" style="flex:1 1 100%;margin:4px 0 0;text-align:left;font-size:14px;line-height:1.5">
  <summary style="min-height:44px;padding:10px 4px;box-sizing:border-box;cursor:pointer">A4、全部頁面與 PDF 存檔說明</summary>
  <p style="margin:0 0 6px">系統列印請選「A4」和「全部頁面」。</p>
  <p style="margin:0 0 6px"><strong>iPhone</strong> 開啟列印預覽的 PDF。<br>點「分享」，再選「儲存到檔案」。</p>
  <p style="margin:0 0 4px"><strong>Android</strong> 在列印目的地選「另存為 PDF」。</p>
</details>`;

  const mobilePreviewCss = `
@media screen and (max-width: 720px) {
  body.report-preview { margin:0; padding:12px; }
  .report-preview :is(.rep-paper,.paper) {
    min-width:0; max-width:100%; margin:0 auto; padding:16px; overflow-wrap:anywhere;
  }
  .report-preview :is(.rep-toolbar,.toolbar) {
    position:static; display:flex; flex-wrap:wrap; align-items:stretch;
    justify-content:flex-start; gap:8px; margin:0 0 12px; padding:0; text-align:left;
  }
  .report-preview :is(.rep-toolbar,.toolbar) button {
    flex:1 1 136px; min-width:0; min-height:44px; margin:0; padding:8px 10px;
    box-sizing:border-box; font-size:14px; line-height:1.35; white-space:normal;
  }
  .report-preview :is(.rep-window-status,.rep-content-integrity-status,
    .rep-approval-control,.rep-approval-meta-control) {
    flex:1 1 100%; min-width:0; margin:0; overflow-wrap:anywhere;
  }
  .report-preview .rep-approval-meta-control label { max-width:100%; flex-wrap:wrap; }
  .report-preview .rep-approval-meta-control input { max-width:100%; }
  .report-preview :is(.rep-meta,.rep-meta--traceable) { grid-template-columns:minmax(0,1fr); }
  .report-preview :is(img,svg,figure) { max-width:100%; }
  .report-preview table { overflow-wrap:anywhere; }
  .report-preview table:has(tr > :nth-child(5)) { display:block; max-width:100%; overflow-x:auto; }
  .report-preview .rep-table-wrap { overflow-x:auto; }
  .report-preview .rep-footer { position:static; margin:12px 0 0; }
}
`;

  return Object.freeze({ mobilePdfPrintHelpHtml, mobilePreviewCss, escapeHtml, formatTimestamp, normalizeFingerprintValue, fingerprintHash,
    cleanText, artifactBaseName, sha256Text, downloadBlob, containsTexFormula, formatTexFallback, prepareMathFallbackMarkup,
    setMathJaxFallbackState, setMathJaxReadyState, applyMathJaxFallback, openReportDocument, loadMathJaxOrFallback });
});
