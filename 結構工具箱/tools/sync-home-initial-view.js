#!/usr/bin/env node
'use strict';
// 首屏分類由 home.js 產生靜態佔位內容，避免腳本抵達後才推動整個工具區。
// 不另建工具清冊；JavaScript 載入後仍使用同一份資料重新繫結互動。
// 分類卡（#categoryOverview）是唯一可見的分類篩選，第一張為「全部」；
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
const scriptPath = path.join(root, 'assets/home/src/home.source.js');
const htmlPath = path.join(root, 'index.html');
const contractReports = [...require('./formal-tools.manifest.json').tools, ...require('./local-quick-tools.manifest.json').tools];
const escape = value => String(value).replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));

function reportFormats(tools, previewTools) {
  const textAndWord = [
    ...contractReports.filter(tool => tool.textExport).map(tool => tool.route),
    '/beam-analysis', '/frame-analysis',
    '/rc-beam', '/rc-deep-beam-stm', '/rc-column', '/rc-slab', '/rc-wall',
    '/rc-shear-wall', '/rc-foundation', '/rc-foundation-deep-beam-stm',
    '/rc-pile-cap-3d-stm', '/rc-pile', '/rc-retrofit-section',
    '/steel-formal', '/steel-beam-formal', '/steel-column-formal', '/steel-plate', '/anchor',
  ];
  const pdfOnly = [
    '/condition-survey', '/section', '/composite-section', '/src-beam', '/src-column',
    '/steel-beam', '/steel-column', '/wind-kzt', '/wind-special', ...previewTools.map(tool => tool.href),
  ];
  // 首頁篩選器只列由公開頁面輸出的檔案；本機腳本與本機服務維持工具卡既有說明。
  const formats = [
    ...textAndWord.map(route => [route, ['docx', 'txt', 'pdf']]),
    ['/stone-fixing', ['docx', 'pdf']],
    ['/decking', ['pdf']],
    ...pdfOnly.map(route => [route, ['pdf']]),
  ];
  const routes = new Set([...tools, ...previewTools].map(tool => tool.href));
  if (new Set(formats.map(([route]) => route)).size !== formats.length || formats.some(([route]) => !routes.has(route))) {
    throw new Error('首頁匯出格式清冊含重複或未知工具路由。');
  }
  return Object.fromEntries(formats);
}

function generatedFragments(source) {
  const end = source.indexOf('  const state = {');
  if (end < 0) throw new Error('找不到首頁資料與互動的分界。');
  const { categories, categoryIcons, categoryAllIcon, tools, previewTools } = vm.runInNewContext(source.slice(0, end) + '\nreturn { categories, categoryIcons, categoryAllIcon, tools, previewTools }; })();', {}, { timeout: 1000 });
  const count = category => category.id === 'all' ? tools.length : tools.filter(tool => tool.categories.includes(category.id)).length;
  const overview = categories.map(category => {
    const isAll = category.id === 'all';
    const icon = isAll
      ? `<span class="category-card__all-icon" aria-hidden="true">${categoryAllIcon}</span>`
      : `<span class="category-icon category-icon--${escape(category.icon)}" aria-hidden="true">${categoryIcons[category.icon] || ''}<span class="icon-mark">${escape(category.mark)}</span></span>`;
    return `<button type="button" class="category-card${isAll ? ' category-card--all is-active' : ''}" data-category-id="${escape(category.id)}" aria-label="篩選 ${escape(category.label)}" aria-pressed="${isAll}" disabled>${icon}<div class="category-card__body"><strong>${escape(category.label)}<span>${count(category)}</span></strong><p>${escape(category.summary)}</p></div></button>`;
  }).join('');
  const groups = new Map();
  for (const preview of previewTools) {
    if (!groups.has(preview.component)) groups.set(preview.component, []);
    groups.get(preview.component).push(preview);
  }
  const previews = Array.from(groups, ([component, entries]) => {
    const links = entries.map(item => `<li><a href="${escape(item.file)}" data-preview-route="${escape(item.href)}" data-member="${escape(item.family)}">${escape(item.title)}</a></li>`).join('');
    return `<div><strong>${escape(component)}</strong><ul>${links}</ul></div>`;
  }).join('');
  return { overview, previews, formats: reportFormats(tools, previewTools) };
}
function update(source, html) {
  const fragments = generatedFragments(source);
  const sections = [
    ['categoryOverview', `<div id="categoryOverview" class="category-grid">${fragments.overview}</div>`],
    ['toolPreviewList', `<div id="toolPreviewList" class="tool-preview__list">${fragments.previews}</div>`],
    ['toolFormats', `<script id="toolFormats" type="application/json">${JSON.stringify(fragments.formats)}</script>`],
  ];
  for (const [id, fragment] of sections) {
    const marker = `<!-- home-initial:${id}:start -->`;
    const endMarker = `<!-- home-initial:${id}:end -->`;
    const start = html.indexOf(marker), end = html.indexOf(endMarker);
    if (start < 0 || end <= start) throw new Error('首頁初始內容標記不完整：' + id);
    html = html.slice(0, start) + marker + fragment + endMarker + html.slice(end + endMarker.length);
  }
  return html;
}
if (require.main === module) {
  const current = fs.readFileSync(htmlPath, 'utf8');
  const next = update(fs.readFileSync(scriptPath, 'utf8'), current);
  if (process.argv.includes('--check')) {
    if (next !== current) { console.error('首頁初始分類與 home.js 不一致；請執行 sync-home-initial-view.js。'); process.exitCode = 1; }
    else console.log('Homepage initial categories are in sync.');
  } else if (next !== current) { fs.writeFileSync(htmlPath, next); console.log('Updated homepage initial categories.'); }
  else console.log('Homepage initial categories are in sync.');
}
module.exports = { generatedFragments, update };
