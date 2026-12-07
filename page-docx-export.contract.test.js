'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('./螺栓檢討/bolt-review-tool/node_modules/jsdom');
const JSZip = require('./螺栓檢討/bolt-review-tool/node_modules/jszip');
const { runInNewContext } = require('node:vm');
const vendorSource = fs.readFileSync(path.join(__dirname, '石材固定/vendor/package/dist/index.iife.js'), 'utf8');
const docxLib = runInNewContext(vendorSource + '\ndocx;', { Blob, Buffer, TextEncoder, TextDecoder, setTimeout, clearTimeout });
const ReportDocx = require('./結構工具箱/core/ui/report-docx.js');
const PageDocxExport = require('./結構工具箱/core/ui/page-docx-export.js');

const ROOT = __dirname;

const PAGE_DOCX_TOOLS = [
  '鋼筋混凝土/tools/beam-quick.html',
  '鋼筋混凝土/tools/column-quick.html',
  '鋼筋混凝土/tools/slab-simple.html',
  '鋼筋混凝土/tools/wall-simple.html',
  '鋼構工具/steel-beam-simple.html',
  '鋼構工具/steel-column-simple.html',
  '鋼構工具/steel-beam-column-simple.html',
  '鋼構工具/steel-deck-simple.html',
];

function assertScriptPathsAndOrder(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const html = fs.readFileSync(fullPath, 'utf8');
  const dir = path.dirname(fullPath);
  const srcs = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map((m) => m[1].split('?')[0]);

  const docxSrc = srcs.find((s) => s.endsWith('core/ui/report-docx.js'));
  assert.ok(docxSrc, `${relPath} 必須載入 report-docx.js`);
  assert.ok(fs.existsSync(path.resolve(dir, docxSrc)), `${relPath} 的 report-docx.js 路徑無效：${docxSrc}`);

  const helperSrc = srcs.find((s) => s.endsWith('core/ui/page-docx-export.js'));
  assert.ok(helperSrc, `${relPath} 必須載入 page-docx-export.js`);
  assert.ok(fs.existsSync(path.resolve(dir, helperSrc)), `${relPath} 的 page-docx-export.js 路徑無效：${helperSrc}`);
  const helperIdx = html.indexOf(helperSrc);
  const usageIdx = html.indexOf('PageDocxExport');
  assert.ok(usageIdx > helperIdx, `${relPath} 必須先載入 page-docx-export.js 再呼叫 PageDocxExport`);
}

async function testRealDocxBuild() {
  const dom = new JSDOM(`<!doctype html><html lang="zh-TW"><head><meta charset="UTF-8"></head><body>
    <div class="print-header" style="display:none"><h2>RC 梁簡易設計摘要</h2><p class="preview-print-notice">初步估算摘要，僅供方案比較。</p><div id="printProjLine">案件：測試案｜構件：B1</div></div>
    <div class="right-pane">
      <div class="page-only-report-status">不得進入 Word 之狀態列</div>
      <div class="no-print"><button type="button">隱藏按鈕</button></div>
      <div class="form-row"><label>設計彎矩 Mu</label><input type="number" value="24.5"> tf-m</div>
      <div class="form-row"><label>地況</label><select><option value="A">地況 A</option><option value="B" selected>地況 B</option></select></div>
      <table><thead><tr><th>檢核項目</th><th>結果</th></tr></thead><tbody><tr><td>撓曲強度</td><td class="num">OK</td></tr></tbody></table>
    </div>
  </body></html>`);
  const { window } = dom;
  try {
    const originalHtml = window.document.body.innerHTML;
    const targetDoc = new JSDOM('<!doctype html><html><body></body></html>').window.document;
    const paper = PageDocxExport.buildCleanPaperContent(
      [window.document.querySelector('.print-header'), window.document.querySelector('.right-pane')],
      { title: 'RC 梁簡易設計摘要', omitAutoTitle: true },
      targetDoc
    );
    targetDoc.body.appendChild(paper);
    assert.equal(window.document.body.innerHTML, originalHtml, 'PageDocxExport 不得更動來源 DOM');

    const built = await ReportDocx.build(targetDoc, docxLib);
    assert.ok(built.blob && built.blob.size > 0, '必須產出有效 DOCX Blob');
    const buf = Buffer.from(await built.blob.arrayBuffer());
    const zip = await JSZip.loadAsync(buf);
    const xml = await zip.file('word/document.xml').async('string');
    assert.ok(xml.includes('初步估算摘要，僅供方案比較。'), 'Word 須保留用途界線');

    assert.ok(xml.includes('案件：測試案｜構件：B1'), '應保留 print-header 內容');
    assert.ok(xml.includes('24.5'), '應保留輸入框數值');
    assert.ok(xml.includes('地況 B'), '應保留下拉選單選取文字');
    assert.ok(xml.includes('撓曲強度') && xml.includes('OK'), '應保留檢核表格內容');
    assert.ok(!xml.includes('不得進入 Word 之狀態列'), '不得納入 page-only-report-status');
    assert.ok(!xml.includes('隱藏按鈕'), '不得納入 no-print / button');
  } finally {
    window.close();
  }
}

async function main() {
  for (const relPath of PAGE_DOCX_TOOLS) assertScriptPathsAndOrder(relPath);
  await testRealDocxBuild();
  console.log('Page Word export contract passed for ' + PAGE_DOCX_TOOLS.length + ' quick tools.');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
