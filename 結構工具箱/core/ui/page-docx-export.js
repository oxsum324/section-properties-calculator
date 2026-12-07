/* 共用頁面／獨立計算書 Word (.docx) 匯出輔助模組（委派給 ReportDocx） */
(function (root) {
  'use strict';

  const DEFAULT_EXCLUDE_SELECTOR = [
    'script',
    'style',
    'noscript',
    'button',
    'nav',
    '.no-print',
    '.btn-print',
    '.mode-bar__report',
    '.tool-shell-actions',
    '.actions',
    '.case-actions',
    '.toolbar',
    '.rep-toolbar',
    '.topbar',
    '.rec-section',
    '.tool-chrome-bar',
    '[data-tool-chrome]',
    '.page-only-report-status',
    '.report-readiness',
    '.decking-report-page-only',
    '.formal-direct-print-boundary',
    '[data-page-only="true"]',
    '.input-status',
  ].join(',');

  function sanitizeFileName(name) {
    return String(name || '計算書')
      .replace(/[\\/:*?"<>|\r\n]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '') || '計算書';
  }

  function formatDateStamp(date) {
    const d = date instanceof Date ? date : new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  function resolveDocxLibraryUrl() {
    if (root.ReportDocxLibraryURL) return root.ReportDocxLibraryURL;
    const current = root.document && root.document.currentScript;
    if (current && current.src) {
      return new URL('../../../石材固定/vendor/package/dist/index.iife.js', current.src).href;
    }
    return '';
  }

  const FALLBACK_LIB_URL = resolveDocxLibraryUrl();

  function copyLiveMediaIntoClone(liveRoot, cloneRoot, targetDoc) {
    const liveCanvases = liveRoot.querySelectorAll('canvas');
    const cloneCanvases = cloneRoot.querySelectorAll('canvas');
    liveCanvases.forEach((liveCanvas, idx) => {
      const cloneCanvas = cloneCanvases[idx];
      if (!cloneCanvas) return;
      try {
        const rect = liveCanvas.getBoundingClientRect();
        const width = Math.round(rect.width || liveCanvas.width || 0);
        const height = Math.round(rect.height || liveCanvas.height || 0);
        if (!(width > 0 && height > 0)) {
          cloneCanvas.remove();
          return;
        }
        const img = targetDoc.createElement('img');
        img.src = liveCanvas.toDataURL('image/png');
        img.width = width;
        img.height = height;
        img.alt = liveCanvas.getAttribute('aria-label') || '計算圖表';
        cloneCanvas.replaceWith(img);
      } catch (_) {
        cloneCanvas.remove();
      }
    });

    const liveSvgs = liveRoot.querySelectorAll('svg');
    const cloneSvgs = cloneRoot.querySelectorAll('svg');
    liveSvgs.forEach((liveSvg, idx) => {
      const cloneSvg = cloneSvgs[idx];
      if (!cloneSvg) return;
      const rect = liveSvg.getBoundingClientRect();
      const vb = liveSvg.viewBox && liveSvg.viewBox.baseVal;
      const w = Math.round(rect.width || Number(liveSvg.getAttribute('width')) || (vb && vb.width) || 0);
      const h = Math.round(rect.height || Number(liveSvg.getAttribute('height')) || (vb && vb.height) || 0);
      if (w > 0 && h > 0) {
        if (!cloneSvg.getAttribute('width')) cloneSvg.setAttribute('width', String(w));
        if (!cloneSvg.getAttribute('height')) cloneSvg.setAttribute('height', String(h));
      } else {
        cloneSvg.remove();
      }
    });
  }

  function replaceFormControlsWithText(liveRoot, cloneRoot, targetDoc) {
    const selector = 'input, select, textarea';
    const liveFields = liveRoot.querySelectorAll(selector);
    const cloneFields = cloneRoot.querySelectorAll(selector);
    liveFields.forEach((liveField, idx) => {
      const cloneField = cloneFields[idx];
      if (!cloneField) return;
      const tag = liveField.tagName.toUpperCase();
      const type = String(liveField.type || '').toLowerCase();
      if (tag === 'INPUT' && (type === 'hidden' || type === 'file' || type === 'button' || type === 'submit' || type === 'reset')) {
        cloneField.remove();
        return;
      }
      let text = '';
      if (tag === 'SELECT') {
        const opt = liveField.selectedOptions && liveField.selectedOptions[0];
        text = opt ? opt.textContent.trim() : String(liveField.value || '').trim();
      } else if (tag === 'INPUT' && (type === 'checkbox' || type === 'radio')) {
        text = liveField.checked ? '☑' : '☐';
      } else {
        text = String(liveField.value || '').trim();
      }
      const span = targetDoc.createElement('span');
      span.className = 'docx-field-value';
      span.textContent = text || '—';
      cloneField.replaceWith(span);
    });
  }

  function buildCleanPaperContent(sourceElements, options, targetDoc) {
    const excludeSelector = options.excludeSelector
      ? `${DEFAULT_EXCLUDE_SELECTOR},${options.excludeSelector}`
      : DEFAULT_EXCLUDE_SELECTOR;
    const paper = targetDoc.createElement('div');
    paper.className = 'rep-paper';

    if (options.title && !options.omitAutoTitle) {
      const h1 = targetDoc.createElement('h1');
      h1.textContent = options.title;
      paper.appendChild(h1);
    }

    sourceElements.forEach((liveEl) => {
      if (!liveEl) return;
      const clone = liveEl.cloneNode(true);
      // 先在同構狀態下轉換 canvas / svg 與表單欄位
      copyLiveMediaIntoClone(liveEl, clone, targetDoc);
      replaceFormControlsWithText(liveEl, clone, targetDoc);

      // 強制顯示列印專用標題區塊（例如 .print-header）
      if (clone.matches && clone.matches('.print-header, .print-only')) {
        clone.style.display = 'block';
      }
      clone.querySelectorAll('.print-header, .print-only').forEach((el) => {
        el.style.display = 'block';
      });

      // 移除操作介面與非列印元素
      clone.querySelectorAll(excludeSelector).forEach((el) => el.remove());
      clone.querySelectorAll('[hidden]').forEach((el) => {
        if (!el.matches('.print-header, .print-only')) el.remove();
      });

      paper.appendChild(clone);
    });

    return paper;
  }

  function triggerBlobDownload(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  let hostRuntimePromise = null;

  function ensureHostDocxRuntime(libUrl) {
    if (root.docx && root.docx.Packer) return Promise.resolve(root.docx);
    if (!libUrl) return Promise.reject(new Error('找不到 Word 元件位置，請重新整理頁面後再試。'));
    if (!hostRuntimePromise) {
      hostRuntimePromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.dataset.reportDocxRuntime = 'true';
        const done = (err) => {
          clearTimeout(timer);
          script.remove();
          if (err) {
            hostRuntimePromise = null;
            reject(err);
          } else {
            resolve(root.docx);
          }
        };
        const timer = setTimeout(() => done(new Error('Word 元件載入逾時，請稍後重試。')), 30000);
        script.onload = () => done(root.docx && root.docx.Packer ? null : new Error('Word 元件版本不完整。'));
        script.onerror = () => done(new Error('Word 元件無法載入。'));
        script.src = libUrl;
        document.head.appendChild(script);
      });
    }
    return hostRuntimePromise;
  }

  async function exportToDocx(options = {}) {
    if (!root.ReportDocx || typeof root.ReportDocx.build !== 'function') {
      throw new Error('Word 匯出核心模組 (report-docx.js) 尚未載入。');
    }
    if (typeof options.beforeExport === 'function') {
      await options.beforeExport();
    }

    const rawTargets = typeof options.getElements === 'function'
      ? options.getElements()
      : options.elements
        ? options.elements
        : options.selector
          ? [...document.querySelectorAll(options.selector)]
          : [options.element || document.querySelector('main') || document.body];
    const sourceElements = (Array.isArray(rawTargets) ? rawTargets : [rawTargets]).filter(Boolean);
    if (!sourceElements.length) {
      throw new Error('找不到可匯出的計算內容區域。');
    }

    const libUrl = options.libraryUrl || root.ReportDocxLibraryURL || FALLBACK_LIB_URL;
    const docxLib = await ensureHostDocxRuntime(libUrl);

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;left:-99999px;top:0;width:960px;height:1200px;opacity:0;pointer-events:none;border:0;';
    document.body.appendChild(iframe);

    try {
      const iframeDoc = iframe.contentDocument;
      iframeDoc.open();
      iframeDoc.write('<!doctype html><html lang="zh-TW"><head><meta charset="UTF-8"><style>body{font-family:"Microsoft JhengHei","Segoe UI",sans-serif;color:#111;background:#fff;}table{width:100%;border-collapse:collapse;}th,td{border:1px solid #cbd5e1;padding:4px 6px;}.print-header,.print-only{display:block!important;}</style></head><body></body></html>');
      iframeDoc.close();

      // 同步全域隱藏 SVG defs（供 MathJax / 符號 <use> 使用）
      document.querySelectorAll('body > svg[hidden], body > svg[style*="display: none"], body > svg[style*="display:none"]').forEach((svg) => {
        iframeDoc.body.appendChild(iframeDoc.importNode(svg, true));
      });

      const paper = buildCleanPaperContent(sourceElements, options, iframeDoc);
      iframeDoc.body.appendChild(paper);

      const result = await root.ReportDocx.build(iframeDoc, docxLib, options.docxOptions || {});
      const baseTitle = options.fileName || options.title || document.title || '計算書';
      const finalFileName = `${sanitizeFileName(baseTitle)}_文字備查_${formatDateStamp()}.docx`;
      triggerBlobDownload(result.blob, finalFileName);
      return { ...result, fileName: finalFileName };
    } finally {
      iframe.remove();
    }
  }

  function bindButton(button, options = {}) {
    if (!button) return null;
    const defaultLabel = button.textContent || '⬇ 另存 Word (.docx)';
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = '正在建立 Word…';
      try {
        const res = await exportToDocx(options);
        if (typeof options.onSuccess === 'function') options.onSuccess(res);
      } catch (err) {
        const msg = '無法建立 Word 檔：' + (err && err.message ? err.message : String(err));
        if (typeof options.onError === 'function') options.onError(msg, err);
        else if (typeof root.alert === 'function') root.alert(msg);
      } finally {
        button.disabled = false;
        button.textContent = defaultLabel;
      }
    });
    return button;
  }

  const api = Object.freeze({
    exportToDocx,
    bindButton,
    buildCleanPaperContent,
    sanitizeFileName,
  });

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PageDocxExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
