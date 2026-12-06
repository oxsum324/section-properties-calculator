#!/usr/bin/env node
'use strict';

// Repeatable homepage quality checks. Dependencies are preinstalled in ignored output/.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { pathToFileURL, fileURLToPath } = require('node:url');

const repo = __dirname;
const deps = path.join(repo, 'output', 'playwright', 'phase2-quality-deps');
const outputRoot = path.join(repo, 'output', 'playwright', 'homepage-quality');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const expected = { lighthouse: '13.5.0', playwright: '1.63.0', '@axe-core/playwright': '4.13.0' };
const sourceFiles = ['結構工具箱/assets/home/src/home.source.js', '結構工具箱/index.html', '結構工具箱/platform-status.html', '結構工具箱/assets/home/home.js', '結構工具箱/assets/home/home.css', '結構工具箱/assets/home/hero-art.jpg', '結構工具箱/assets/home/hero-art.webp', '結構工具箱/assets/home/hero-art-mobile.webp'];
const interactionsOnly = process.argv.includes('--interactions-only');

function pkgVersion(name) {
  return JSON.parse(fs.readFileSync(path.join(deps, 'node_modules', name, 'package.json'), 'utf8')).version;
}
function assertRuntime() {
  if (!fs.existsSync(edge)) throw new Error(`Edge executable not found: ${edge}`);
  for (const [name, version] of Object.entries(expected)) {
    const actual = pkgVersion(name);
    if (actual !== version) throw new Error(`${name} version mismatch: expected ${version}, found ${actual}`);
  }
  if (!fs.existsSync(path.join(repo, 'serve-local.js'))) throw new Error('serve-local.js is missing');
}
function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, file))).digest('hex').toUpperCase(); }
function writeJson(file, value) { fs.writeFileSync(file, JSON.stringify(value, null, 2)); }
function waitForServer(proc, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for serve-local URL. Output: ${buffer}`)), timeoutMs);
    const onData = chunk => {
      buffer += chunk.toString('utf8');
      const match = buffer.match(/https?:\/\/127\.0\.0\.1:\d+\//);
      if (match) { clearTimeout(timeout); proc.stdout.off('data', onData); resolve({ url: match[0], output: buffer }); }
    };
    proc.stdout.on('data', onData);
    proc.once('error', error => { clearTimeout(timeout); reject(error); });
    proc.once('exit', (code, signal) => { clearTimeout(timeout); reject(new Error(`serve-local exited before ready (code=${code}, signal=${signal}). Output: ${buffer}`)); });
  });
}
async function closeServer(proc) {
  if (!proc || proc.exitCode !== null) return;
  proc.kill('SIGTERM');
  await Promise.race([new Promise(resolve => proc.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
}
function recordErrorListeners(page) {
  const errors = { consoleErrors: [], pageErrors: [], httpErrors: [], requestFailures: [] };
  page.on('console', msg => { if (msg.type() === 'error') errors.consoleErrors.push(msg.text()); });
  page.on('pageerror', error => errors.pageErrors.push(error.stack || error.message));
  page.on('response', response => { if (response.status() >= 400) errors.httpErrors.push({ url: response.url(), status: response.status() }); });
  page.on('requestfailed', request => errors.requestFailures.push({ url: request.url(), failure: request.failure()?.errorText || null }));
  return errors;
}
function check(checks, id, ok, details = {}) {
  checks.push({ id, ok: Boolean(ok), ...details });
  console.log(JSON.stringify({ check: id, ok: Boolean(ok), ...details }));
}
function mime(file) {
  return ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2' })[path.extname(file).toLowerCase()] || 'application/octet-stream';
}
async function startPagesFixture() {
  const prefix = '/my-classroom-tools/';
  const requests = [];
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { res.writeHead(400).end(); requests.push({ path: pathname, status: 400 }); return; }
    if (!decoded.startsWith(prefix)) { res.writeHead(404).end(); requests.push({ path: decoded, status: 404 }); return; }
    let relative = decoded.slice(prefix.length).replace(/\\/g, '/');
    if (!relative) relative = '結構工具箱/index.html';
    let target = path.resolve(repo, relative);
    if (target !== repo && !target.startsWith(repo + path.sep)) { res.writeHead(403).end(); requests.push({ path: decoded, status: 403 }); return; }
    try {
      if (fs.statSync(target).isDirectory()) target = path.join(target, 'index.html');
      const stat = fs.statSync(target);
      if (!stat.isFile()) throw new Error('Not a file');
      res.writeHead(200, { 'Content-Type': mime(target), 'Cache-Control': 'no-store', 'Content-Length': stat.size });
      if (req.method === 'HEAD') res.end(); else fs.createReadStream(target).pipe(res);
      requests.push({ method: req.method, path: decoded, status: 200, file: path.relative(repo, target) });
    } catch { res.writeHead(404).end('Not found'); requests.push({ method: req.method, path: decoded, status: 404 }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, requests, url: `http://127.0.0.1:${server.address().port}${prefix}結構工具箱/` };
}
async function runLighthouse(baseUrl, out, summary) {
  const cli = path.join(deps, 'node_modules', 'lighthouse', 'cli', 'index.js');
  const dir = path.join(out, 'lighthouse'); fs.mkdirSync(dir, { recursive: true });
  summary.lighthouse = { attempts: [], medians: {} };
  for (let run = 1; run <= 3; run++) {
    const stem = path.join(dir, `mobile-run-${run}`);
    const port = await freePort();
    const args = [cli, baseUrl, '--form-factor=mobile', '--only-categories=performance,accessibility', '--output=json,html', `--output-path=${stem}`, '--chrome-flags=--headless=new --no-first-run --no-default-browser-check', '--max-wait-for-load=45000', `--port=${port}`];
    const command = `node ${JSON.stringify(cli)} ${JSON.stringify(baseUrl)} --form-factor=mobile --only-categories=performance,accessibility --output=json,html --output-path=${JSON.stringify(stem)} --chrome-flags="--headless=new --no-first-run --no-default-browser-check" --max-wait-for-load=45000 --port=${port}`;
    const startedAt = new Date().toISOString(), start = Date.now();
    const child = spawn(process.execPath, args, { cwd: deps, env: { ...process.env, CHROME_PATH: edge }, windowsHide: true });
    const stdout = [], stderr = [];
    child.stdout.on('data', chunk => stdout.push(chunk)); child.stderr.on('data', chunk => stderr.push(chunk));
    const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    const durationMs = Date.now() - start;
    const stdoutText = Buffer.concat(stdout).toString('utf8'), stderrText = Buffer.concat(stderr).toString('utf8');
    fs.writeFileSync(path.join(dir, `mobile-run-${run}.stdout.log`), stdoutText);
    fs.writeFileSync(path.join(dir, `mobile-run-${run}.stderr.log`), stderrText);
    let metrics = null, reportError = null;
    try {
      const report = JSON.parse(fs.readFileSync(`${stem}.report.json`, 'utf8'));
      const audit = id => report.audits?.[id] || {};
      metrics = {
        performance: report.categories?.performance?.score == null ? null : Math.round(report.categories.performance.score * 100),
        accessibility: report.categories?.accessibility?.score == null ? null : Math.round(report.categories.accessibility.score * 100),
        fcp: audit('first-contentful-paint').numericValue ?? null, lcp: audit('largest-contentful-paint').numericValue ?? null,
        tbt: audit('total-blocking-time').numericValue ?? null, cls: audit('cumulative-layout-shift').numericValue ?? null,
        lcpElement: audit('largest-contentful-paint-element').details || null,
        mainThreadWorkBreakdown: audit('mainthread-work-breakdown').details || null,
        longTasks: audit('long-tasks').details || null,
        networkRequests: audit('network-requests').details || null
      };
    } catch (error) { reportError = String(error); }
    const attempt = { run, command, startedAt, durationMs, exitCode, stdoutLog: `lighthouse/mobile-run-${run}.stdout.log`, stderrLog: `lighthouse/mobile-run-${run}.stderr.log`, json: `lighthouse/mobile-run-${run}.report.json`, html: `lighthouse/mobile-run-${run}.report.html`, metrics, reportError };
    summary.lighthouse.attempts.push(attempt); writeJson(path.join(out, 'summary.json'), summary);
    console.log(JSON.stringify({ run, exitCode, durationMs, metrics: metrics && { performance: metrics.performance, accessibility: metrics.accessibility, fcp: metrics.fcp, lcp: metrics.lcp, tbt: metrics.tbt, cls: metrics.cls }, reportError }));
    await closeCdpBrowser(port);
  }
  for (const key of ['performance', 'accessibility', 'fcp', 'lcp', 'tbt', 'cls']) summary.lighthouse.medians[key] = median(summary.lighthouse.attempts.map(attempt => attempt.metrics?.[key]).filter(Number.isFinite));
  summary.lighthouse.acceptance = {
    performanceMedianAtLeast90: summary.lighthouse.attempts.length === 3 && summary.lighthouse.medians.performance >= 90,
    lcpMedianAtMost2500: summary.lighthouse.attempts.length === 3 && summary.lighthouse.medians.lcp <= 2500,
    tbtMedianAtMost100: summary.lighthouse.attempts.length === 3 && summary.lighthouse.medians.tbt <= 100,
    everyAccessibilityAtLeast95: summary.lighthouse.attempts.length === 3 && summary.lighthouse.attempts.every(attempt => Number.isFinite(attempt.metrics?.accessibility) && attempt.metrics.accessibility >= 95),
  };
  if (!Object.values(summary.lighthouse.acceptance).every(Boolean)) summary.failed = true;
}
function freePort() {
  return new Promise((resolve, reject) => { const server = net.createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(error => error ? reject(error) : resolve(port)); }); });
}
async function closeCdpBrowser(port) {
  const versionUrl = `http://127.0.0.1:${port}/json/version`;
  try {
    const data = await fetch(versionUrl, { signal: AbortSignal.timeout(1000) }).then(response => response.json());
    if (!data.webSocketDebuggerUrl) return;
    const socket = new WebSocket(data.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); setTimeout(() => reject(new Error('CDP close timeout')), 1500); });
    socket.send(JSON.stringify({ id: 77, method: 'Browser.close' }));
    await new Promise(resolve => { socket.addEventListener('close', resolve, { once: true }); setTimeout(resolve, 2000); });
    socket.close();
  } catch { /* Lighthouse may already have closed its own browser. */ }
}
function median(values) { const sorted = values.slice().sort((a, b) => a - b); if (!sorted.length) return null; const mid = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2; }
async function runAxe(baseUrl, out, summary) {
  const { chromium } = require(path.join(deps, 'node_modules', 'playwright'));
  const { AxeBuilder } = require(path.join(deps, 'node_modules', '@axe-core', 'playwright'));
  const browser = await chromium.launch({ headless: true, executablePath: edge, args: ['--no-first-run', '--no-default-browser-check'] });
  const result = { viewports: [] }; let failed = false;
  try {
    for (const viewport of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'mobile', width: 375, height: 844 }]) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1, isMobile: viewport.name === 'mobile', hasTouch: viewport.name === 'mobile' });
      const page = await context.newPage(), errors = recordErrorListeners(page), started = Date.now();
      try {
        const requestedUrl = new URL('toolbox-home', baseUrl).toString();
        const response = await page.goto(requestedUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForFunction(() => document.querySelector('#resultCount')?.textContent.includes('項工具'), null, { timeout: 30000 });
        await page.waitForTimeout(700);
        const axe = await new AxeBuilder({ page }).analyze();
        const seriousCritical = axe.violations.filter(item => item.impact === 'serious' || item.impact === 'critical');
        const run = { viewport, durationMs: Date.now() - started, goto: { requestedUrl, status: response?.status(), finalUrl: page.url(), title: await page.title() }, violationCount: axe.violations.length, seriousCount: axe.violations.filter(item => item.impact === 'serious').length, criticalCount: axe.violations.filter(item => item.impact === 'critical').length, seriousCritical: seriousCritical.map(v => ({ id: v.id, impact: v.impact, help: v.help, description: v.description, helpUrl: v.helpUrl, nodes: v.nodes.map(n => ({ target: n.target, html: n.html, failureSummary: n.failureSummary })) })), violations: axe.violations, incomplete: axe.incomplete, passes: axe.passes.length, inapplicable: axe.inapplicable.length, errors, screenshot: `axe-${viewport.name}.png` };
        await page.screenshot({ path: path.join(out, run.screenshot), fullPage: false }); result.viewports.push(run);
        if (!response || response.status() >= 400 || errors.pageErrors.length || errors.httpErrors.length || seriousCritical.length > 0) failed = true;
      } catch (error) { failed = true; result.viewports.push({ viewport, durationMs: Date.now() - started, error: error.stack || String(error), errors }); }
      finally { await context.close(); }
    }
  } finally { await browser.close(); }
  summary.axe = result; writeJson(path.join(out, 'axe-summary.json'), result);
  if (failed) summary.failed = true;
}
async function checkMobileSearchNavigation(browser, baseUrl, out, checks) {
  for (const viewport of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
    try {
      const page = await context.newPage();
      const errors = recordErrorListeners(page);
      const name = viewport.width;
      const count = page.locator('#resultCount');
      const search = page.locator('#toolSearch');
      const format = page.getByLabel('網頁匯出格式');
      const category = id => page.locator('#categoryOverview [data-category-id="' + id + '"]');
      const result = route => page.locator('#toolGrid [data-route-href="' + route + '"]');
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('#resultCount').textContent.startsWith('53 /'));
      await search.fill('RC 梁');
      await page.waitForFunction(() => document.querySelector('#previewSearchResults a'));
      const fold = await page.evaluate(() => {
        const routes = ['[data-route-href="/rc-beam"]', '[data-preview-route="/rc-beam-pro"]', '[data-preview-route="/rc-beam-simple"]'];
        const searchBottom = document.querySelector('.tool-search').getBoundingClientRect().bottom;
        const items = routes.map(route => {
          const link = document.querySelector('#toolGrid ' + route);
          const label = link.querySelector('h3') || link;
          const box = label.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return { route, top: box.top, bottom: box.bottom, reachable: link.contains(hit) };
        });
        return { viewport: innerHeight, searchBottom, scrollY, items };
      });
      check(checks, 'mobile-' + name + '-all-beam-versions-on-first-screen',
        fold.scrollY === 0 && fold.items.every(item => item.top >= fold.searchBottom && item.bottom <= fold.viewport && item.reachable)
          && fold.items[0].bottom <= fold.items[1].top, fold);
      await page.screenshot({ path: path.join(out, 'mobile-unified-results-' + name + '.png') });
      await page.locator('#clearToolSearch').tap();

      await category('wind').tap();
      await page.waitForFunction(() => {
        const searchArea = document.querySelector('.tool-search').getBoundingClientRect();
        const title = document.querySelector('#toolGrid [data-route-href="/wind-overview"] h3')?.getBoundingClientRect();
        const counter = document.querySelector('#resultCount').getBoundingClientRect();
        return title && scrollY > 500 && searchArea.top < 2 && counter.top >= searchArea.bottom && title.top >= searchArea.bottom;
      });
      const afterCategory = await result('/wind-overview').locator('h3').evaluate(title => {
        const box = title.getBoundingClientRect();
        const searchBottom = document.querySelector('.tool-search').getBoundingClientRect().bottom;
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { top: box.top, searchBottom, count: document.getElementById('resultCount').textContent, reachable: title.contains(hit) };
      });
      check(checks, 'mobile-' + name + '-category-scroll-clears-sticky-search',
        afterCategory.reachable && afterCategory.top >= afterCategory.searchBottom && afterCategory.count.startsWith('13 /'), afterCategory);

      await search.fill('地耐力');
      const broaden = page.getByRole('button', { name: '改搜全部分類' });
      check(checks, 'mobile-' + name + '-empty-search-explains-active-category',
        await page.getByRole('button', { name: '解除篩選：風力規範外力' }).isVisible() && await broaden.isVisible());
      await broaden.tap();
      check(checks, 'mobile-' + name + '-broaden-category-preserves-query',
        await result('/foundation-local').isVisible() && await search.inputValue() === '地耐力'
          && await category('all').getAttribute('aria-pressed') === 'true');
      await search.fill('RC 梁試做版');
      await format.selectOption('docx');
      const clearFormat = page.getByRole('button', { name: '清除匯出格式' });
      const formatHint = page.getByRole('button', { name: '解除篩選：Word（DOCX）' });
      check(checks, 'mobile-' + name + '-empty-search-explains-active-format',
        await clearFormat.isVisible() && await formatHint.isVisible());
      await clearFormat.tap();
      check(checks, 'mobile-' + name + '-clear-format-recovers-preview',
        await page.locator('#toolGrid [data-preview-route="/rc-beam-pro"]').isVisible()
          && await format.inputValue() === '' && await search.inputValue() === 'RC 梁試做版');

      await search.fill('風');
      await page.getByRole('button', { name: '選擇分類' }).tap();
      await category('wind').tap();
      await page.waitForFunction(() => document.querySelector('#categoryOverview [data-category-id="wind"]').getAttribute('aria-pressed') === 'true');
      await format.selectOption('docx');
      const selected = result('/wind-force').locator('h3');
      await selected.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => {
        const title = document.querySelector('#toolGrid [data-route-href="/wind-force"] h3');
        const box = title.getBoundingClientRect();
        return scrollY > 150 && title.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      });
      const previous = { scroll: await page.evaluate(() => scrollY), count: await count.textContent() };
      await Promise.all([page.waitForURL(/wind-force\.html/), selected.tap()]);
      await page.goBack({ waitUntil: 'load' });
      await page.waitForFunction(y => Math.abs(scrollY - y) <= 4, previous.scroll);
      const restored = {
        query: await search.inputValue(), format: await format.inputValue(), active: await category('wind').getAttribute('aria-pressed'),
        count: await count.textContent(), scroll: await page.evaluate(() => scrollY),
        routeVisible: await selected.isVisible(), pageErrors: errors.pageErrors
      };
      check(checks, 'mobile-' + name + '-back-restores-search-criteria-and-position',
        restored.query === '風' && restored.format === 'docx' && restored.active === 'true' && restored.count === previous.count
          && Math.abs(restored.scroll - previous.scroll) <= 4 && restored.routeVisible && errors.pageErrors.length === 0,
        { previous, restored });
    } finally { await context.close(); }
  }
}

async function runInteractions(baseUrl, pagesFixture, out, summary) {
  const { chromium } = require(path.join(deps, 'node_modules', 'playwright'));
  const browser = await chromium.launch({ headless: true, executablePath: edge, args: ['--no-first-run', '--no-default-browser-check'] });
  const checks = [], flow = { startedAt: new Date().toISOString(), baseUrl, pagesSubdirectoryUrl: pagesFixture.url, checks, live: {}, file: {}, pagesSubdirectory: {} };
  try {
  const mobile = await browser.newContext({ viewport: { width: 375, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  try {
    const page = await mobile.newPage(), errors = recordErrorListeners(page), response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => document.querySelector('#resultCount')?.textContent.includes('項工具'), null, { timeout: 30000 });
    await page.waitForTimeout(500);
    check(checks, 'homepage-loaded', response?.status() === 200 && decodeURIComponent(new URL(page.url()).pathname) === '/結構工具箱/', { status: response?.status(), url: page.url(), title: await page.title() });
    // R2：「全部」依家族分段，每段先顯示 6 張；53 張卡全在 DOM 中，收合者以 class 隱藏。
    const families = await page.evaluate(() => {
      const sections = [...document.querySelectorAll('#toolGrid > .tool-family')];
      const visible = node => node.getClientRects().length > 0;
      return {
        ids: sections.map(section => section.dataset.family),
        perSection: sections.map(section => ({ id: section.dataset.family, total: section.querySelectorAll('a.tool-card').length, visible: [...section.querySelectorAll('a.tool-card')].filter(visible).length, more: section.querySelector('.tool-family__more')?.textContent || null, page: section.querySelector('.tool-family__page')?.getAttribute('href') || null })),
        domCards: document.querySelectorAll('#toolGrid a.tool-card').length,
        visibleCards: [...document.querySelectorAll('#toolGrid a.tool-card')].filter(visible).length,
        visibleCategoryLists: ['#categoryOverview', '#categoryFilters'].filter(selector => { const node = document.querySelector(selector); return !!node && visible(node); }),
        activeOverview: [...document.querySelectorAll('#categoryOverview .category-card[aria-pressed="true"]')].map(node => node.innerText.trim()),
        statusLinkVisible: [...document.querySelectorAll('a[href="#platformStatusSection"]')].some(visible)
      };
    });
    const familyOrder = ['rc', 'steel', 'wind', 'seismic', 'local-quick', 'analysis', 'reference', 'attachments'];
    const familiesOk = JSON.stringify(families.ids) === JSON.stringify(familyOrder) && families.domCards === 53
      && families.perSection.every(item => item.visible === Math.min(item.total, 6) && (item.total > 6 ? item.more === `展開全部（${item.total}）` : item.more === null))
      && families.perSection.filter(item => item.page).length === 5 && families.perSection.every(item => !item.page || !/^([a-z]+:|\/)/i.test(item.page))
      && JSON.stringify(families.visibleCategoryLists) === JSON.stringify(['#categoryOverview']) && families.activeOverview.length === 1 && families.activeOverview[0].includes('全部')
      && families.statusLinkVisible;
    check(checks, 'family-grouped-default-view', familiesOk, families);
    const firstScreen = await page.evaluate(() => {
      const search = document.getElementById('toolSearch').getBoundingClientRect();
      return { searchTop: search.top, searchBottom: search.bottom, height: innerHeight };
    });
    check(checks, 'mobile-search-in-first-screen', firstScreen.searchTop >= 0 && firstScreen.searchBottom <= firstScreen.height, firstScreen);
    const fieldShortcut = page.locator('.home-task-links details').filter({ hasText: '現場與案件' });
    const surveyLink = fieldShortcut.getByRole('link', { name: '現況鑑定紀錄' });
    const initiallyClosed = !(await surveyLink.isVisible());
    await fieldShortcut.locator('summary').press('Enter');
    const opened = await surveyLink.isVisible();
    await fieldShortcut.locator('summary').press('Enter');
    check(checks, 'task-shortcuts-expand-by-keyboard', initiallyClosed && opened && !(await surveyLink.isVisible()), { initiallyClosed, opened });
    const beamGroup = page.locator('#toolGrid .tool-component[aria-label="RC 梁相關工具"]');
    const beamRoutes = await beamGroup.locator('a.tool-card').evaluateAll(nodes => nodes.map(node => node.dataset.routeHref));
    check(checks, 'related-beam-tools-share-a-card', JSON.stringify(beamRoutes) === JSON.stringify(['/rc-beam', '/rc-deep-beam-stm']), beamRoutes);
    await page.locator('#toolSearch').fill('ＲＣ梁');
    const firstResult = await page.locator('#toolGrid a.tool-card').first().getAttribute('data-route-href');
    check(checks, 'exact-tool-name-first', firstResult === '/rc-beam', { firstResult });
    const trialTools = page.locator('#previewSearchResults');
    const trialRoutes = await trialTools.locator('[data-preview-route]:visible').evaluateAll(nodes => nodes.map(node => node.dataset.previewRoute));
    check(checks, 'preview-results-listed-separately', await trialTools.isVisible() && !(await page.locator('#toolPreview').isVisible())
      && JSON.stringify(trialRoutes) === JSON.stringify(['/rc-beam-pro', '/rc-beam-simple']), { trialRoutes });
    await page.locator('#toolSearch').fill('RC 梁試做版');
    const trialLink = trialTools.getByRole('link', { name: 'RC 梁試做版' });
    const searchResult = await trialLink.evaluate(link => {
      const rect = link.getBoundingClientRect();
      return { aboveFold: rect.top >= 0 && rect.bottom <= innerHeight, top: rect.top, bottom: rect.bottom, height: innerHeight, scrollY };
    });
    check(checks, 'mobile-preview-result-in-first-screen', searchResult.aboveFold && searchResult.scrollY === 0
      && await trialTools.locator('a').count() === 1, searchResult);
    await Promise.all([page.waitForURL(url => decodeURIComponent(url.pathname).endsWith('/鋼筋混凝土/tools/beam-pro.html')), trialLink.click()]);
    check(checks, 'mobile-preview-link-opens-review-tool', await page.locator('body[data-rc-preview]').count() === 1);
    await page.goto(baseUrl, { waitUntil: 'load' });

    const format = page.getByLabel('網頁匯出格式');
    const resultRoutes = () => page.locator('#toolGrid a.tool-card').evaluateAll(nodes => nodes.map(node => node.dataset.routeHref));
    await page.locator('#toolSearch').fill('地耐力');
    const foundation = await resultRoutes();
    check(checks, 'engineering-alias-finds-foundation', JSON.stringify(foundation) === JSON.stringify(['/foundation-local']), { foundation });
    await page.locator('#toolSearch').fill('Word');
    const word = await resultRoutes();
    check(checks, 'word-search-shows-browser-exports', word.includes('/concrete-strength-ndt') && word.includes('/rc-beam')
      && !word.includes('/decking') && !word.includes('/excavation-support'), { word });

    await page.locator('#toolSearch').fill('RC 梁試做版');
    await format.selectOption('docx');
    const docxExcludesPreview = !(await trialTools.isVisible()) && await page.locator('#emptyState').isVisible();
    await format.selectOption('txt');
    const txtExcludesPreview = !(await trialTools.isVisible()) && await page.locator('#emptyState').isVisible();
    await format.selectOption('pdf');
    const pdfIncludesPreview = await trialLink.isVisible() && !(await page.locator('#emptyState').isVisible());
    check(checks, 'format-filter-respects-preview-capability', docxExcludesPreview && txtExcludesPreview && pdfIncludesPreview,
      { docxExcludesPreview, txtExcludesPreview, pdfIncludesPreview });

    await page.locator('#toolSearch').fill('回彈錘');
    await format.selectOption('docx');
    const filteredNdt = await resultRoutes();
    await format.selectOption('txt');
    const txtNdt = await resultRoutes();
    check(checks, 'engineering-search-combines-with-format', [filteredNdt, txtNdt].every(routes =>
      JSON.stringify(routes) === JSON.stringify(['/concrete-strength-ndt'])), { filteredNdt, txtNdt });
    await format.selectOption('');
    await page.locator('#clearToolSearch').click();
    await page.locator('#toolGrid .tool-family[data-family="rc"] .tool-family__more').click();
    const expanded = await page.evaluate(() => {
      const section = document.querySelector('#toolGrid .tool-family[data-family="rc"]');
      const button = section.querySelector('.tool-family__more');
      return { visible: [...section.querySelectorAll('a.tool-card')].filter(node => node.getClientRects().length > 0).length, total: section.querySelectorAll('a.tool-card').length, expanded: button.getAttribute('aria-expanded'), controls: button.getAttribute('aria-controls') };
    });
    check(checks, 'family-expand-all', expanded.visible === expanded.total && expanded.total > 6 && expanded.expanded === 'true' && expanded.controls === 'tool-family-grid-rc', expanded);
    const compactStatus = await page.evaluate(() => {
      const section = document.getElementById('platformStatusSection');
      const text = id => (document.getElementById(id)?.innerText || '').replace(/\s+/g, ' ').trim();
      return { insideDetails: !!section.closest('details') || !!section.querySelector('details'), display: getComputedStyle(section).display, platform: text('platformStatus'), preflight: text('preflightStatus'), readiness: text('reportReadinessStatus'), fullLink: section.querySelector('a[href="platform-status.html"]')?.textContent.trim() || null, height: Math.round(section.getBoundingClientRect().height) };
    });
    check(checks, 'compact-status-summary', !compactStatus.insideDetails && compactStatus.display !== 'none' && compactStatus.platform.length > 0 && compactStatus.preflight.length > 0 && compactStatus.readiness.includes('報告閱讀狀態總覽') && compactStatus.fullLink === '完整狀態', compactStatus);
    await page.locator('#toolSearch').fill('剪力板');
    await page.waitForFunction(() => [...document.querySelectorAll('#toolGrid a.tool-card')].some(a => a.dataset.routeHref === '/steel-formal'));
    const search = await page.evaluate(() => ({ count: document.querySelectorAll('#toolGrid a.tool-card').length, titles: [...document.querySelectorAll('#toolGrid a.tool-card')].map(a => a.dataset.title) }));
    check(checks, 'search-steel-alias', search.count === 1, search);
    await page.locator('#clearToolSearch').click();
    await page.locator('#categoryOverview .category-card').filter({ hasText: '風力規範外力' }).click();
    await page.waitForFunction(() => document.querySelector('#resultCount')?.textContent.startsWith('13 /'));
    const category = await page.evaluate(() => ({ count: document.querySelectorAll('#toolGrid a.tool-card').length, active: [...document.querySelectorAll('#categoryOverview .category-card[aria-pressed="true"]')].map(x => x.innerText.trim()), mirror: document.querySelectorAll('#categoryFilters, .filter-button').length }));
    check(checks, 'sidebar-category-filter', category.count === 13 && category.active.some(x => x.includes('風力規範外力')) && category.mirror === 0, category);
    await page.locator('.category-card').filter({ hasText: '地震力規範外力' }).click();
    await page.waitForFunction(() => document.querySelector('#resultCount')?.textContent.startsWith('4 /'));
    const overview = await page.evaluate(() => ({ count: document.querySelectorAll('#toolGrid a.tool-card').length, active: [...document.querySelectorAll('#categoryOverview .category-card[aria-pressed="true"]')].map(x => x.innerText.trim()), mirror: document.querySelectorAll('#categoryFilters, .filter-button').length }));
    check(checks, 'overview-card-updates-filter-and-list', overview.count === 4 && overview.active.length === 1 && overview.active[0].includes('地震力規範外力') && overview.mirror === 0, overview);
    const cards = await page.evaluate(() => [...document.querySelectorAll('#platformStatusSection .status-card')].map(card => ({ id: card.id, role: card.getAttribute('role'), live: card.getAttribute('aria-live') })));
    check(checks, 'three-live-status-cards', cards.length === 3 && cards.every(card => card.role === 'status' && card.live === 'polite'), { cards });
    await page.locator('#categoryOverview .category-card--all').click();
    await page.locator('#toolSearch').fill('quality-harness-no-such-entry');
    await page.waitForFunction(() => !document.querySelector('#emptyState')?.hidden);
    const empty = await page.evaluate(() => ({ visible: !document.querySelector('#emptyState').hidden, cards: document.querySelectorAll('#toolGrid a.tool-card').length, text: document.querySelector('#emptyState').innerText }));
    check(checks, 'empty-search-state', empty.visible && empty.cards === 0, empty);
    await page.locator('#clearToolSearch').click();
    await page.locator('#categoryOverview .category-card').filter({ hasText: '構件承載力檢核' }).click();
    await page.waitForFunction(() => !document.querySelector('#memberSystemPanel').hidden);
    const tabs = page.locator('#memberSystemTabs [role="tab"]');
    const firstTab = tabs.first(); await firstTab.focus();
    const tabIds = await tabs.evaluateAll(nodes => nodes.map(node => node.id));
    const expectedIds = [tabIds.at(-1), tabIds[0], tabIds.at(-1), tabIds[0]];
    const keyboard = [];
    for (const key of ['End', 'Home', 'ArrowLeft', 'ArrowRight']) {
      await page.keyboard.press(key);
      keyboard.push({ key, ...await page.evaluate(() => {
        const all = [...document.querySelectorAll('#memberSystemTabs [role="tab"]')];
        const selected = all.find(node => node.getAttribute('aria-selected') === 'true');
        const panel = document.getElementById(selected?.getAttribute('aria-controls'));
        return { selected: selected?.id, focused: document.activeElement?.id,
          tabStops: all.filter(node => node.tabIndex === 0).map(node => node.id),
          allOthersUntabbable: all.filter(node => node !== selected).every(node => node.tabIndex === -1),
          panelRole: panel?.getAttribute('role'), panelLabel: panel?.getAttribute('aria-labelledby') };
      }) });
    }
    const tabOk = keyboard.every((item, index) => item.selected === expectedIds[index] && item.focused === item.selected && item.tabStops.length === 1 && item.tabStops[0] === item.selected && item.allOthersUntabbable && item.panelRole === 'tabpanel' && item.panelLabel === item.selected);
    check(checks, 'material-tabs-keyboard', tabOk, { keyboard });
    await page.locator('#toolSearch').fill('');
    const dimensions = await page.evaluate(() => ({ innerWidth, bodyScrollWidth: document.body.scrollWidth, documentScrollWidth: document.documentElement.scrollWidth, cards: document.querySelectorAll('#toolGrid a.tool-card').length }));
    check(checks, 'mobile-no-horizontal-overflow', Math.max(dimensions.bodyScrollWidth, dimensions.documentScrollWidth) <= dimensions.innerWidth, dimensions);
    flow.live = { errors, overview, statusCards: cards, empty, keyboard, dimensions };
    await page.screenshot({ path: path.join(out, 'interaction-mobile-375.png'), fullPage: true });
  } finally { await mobile.close(); }
  await checkMobileSearchNavigation(browser, baseUrl, out, checks);
  const fileContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await fileContext.newPage(), errors = recordErrorListeners(page);
    const fileUrl = pathToFileURL(path.join(repo, '結構工具箱', 'index.html')).href;
    await page.goto(fileUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => document.querySelector('#resultCount')?.textContent.includes('項工具'), null, { timeout: 20000 });
    const links = await page.locator('#toolGrid a.tool-card[data-route-href]').evaluateAll(nodes => nodes.map(node => ({ href: node.getAttribute('href'), resolved: node.href })));
    const targets = links.map(item => { try { const target = fileURLToPath(item.resolved); return { ...item, exists: fs.existsSync(target), insideRepo: path.resolve(target).startsWith(repo + path.sep) }; } catch (error) { return { ...item, exists: false, error: String(error) }; } });
    const valid = targets.length === 53 && targets.every(item => item.href && !/^[a-z][a-z0-9+.-]*:/i.test(item.href) && !item.href.startsWith('/') && item.exists && item.insideRepo);
    check(checks, 'file-url-relative-links', valid, { count: targets.length, failures: targets.filter(item => !item.exists || !item.insideRepo || !item.href || item.href.startsWith('/')), errors });
    flow.file = { fileUrl, targets, errors };
    await page.screenshot({ path: path.join(out, 'file-mode-desktop.png') });
  } finally { await fileContext.close(); }
  const pagesContext = await browser.newContext({ viewport: { width: 375, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  try {
    const page = await pagesContext.newPage(), errors = recordErrorListeners(page);
    const response = await page.goto(pagesFixture.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => document.querySelector('#resultCount')?.textContent.includes('項工具'), null, { timeout: 30000 });
    await page.waitForTimeout(400);
    const links = await page.locator('#toolGrid a.tool-card[data-route-href]').evaluateAll(nodes => nodes.map(node => ({ title: node.dataset.title, href: node.getAttribute('href') })));
    const routes = await page.evaluate(async hrefs => Promise.all(hrefs.map(async href => { try { const r = await fetch(href, { method: 'HEAD' }); return { href, status: r.status, ok: r.ok }; } catch (error) { return { href, ok: false, error: String(error) }; } })), links.map(item => item.href));
    const badPrefix = links.filter(item => !item.href || /^[a-z][a-z0-9+.-]*:/i.test(item.href) || !new URL(item.href, page.url()).pathname.startsWith('/my-classroom-tools/'));
    const badMetadata = await page.locator('[data-file-href]').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')).filter(href => !href || !new URL(href, location.href).pathname.startsWith('/my-classroom-tools/')));
    const dimensions = await page.evaluate(() => ({ innerWidth, bodyScrollWidth: document.body.scrollWidth, documentScrollWidth: document.documentElement.scrollWidth }));
    const details = { status: response?.status(), url: page.url(), linkCount: links.length, badPrefix, badRoutes: routes.filter(route => !route.ok), routes, badMetadata, dimensions, errors, serverRequests: pagesFixture.requests };
    check(checks, 'pages-prefix-all-links-resolve', response?.status() === 200 && links.length === 53 && !badPrefix.length && routes.length === 53 && routes.every(route => route.ok) && !badMetadata.length, { status: details.status, linkCount: links.length, badPrefix, badRoutes: details.badRoutes, badMetadata, errors });
    check(checks, 'pages-prefix-mobile-no-overflow', Math.max(dimensions.bodyScrollWidth, dimensions.documentScrollWidth) <= dimensions.innerWidth, dimensions);
    flow.pagesSubdirectory = details;
    await page.screenshot({ path: path.join(out, 'pages-prefix-mobile-375.png'), fullPage: true });
    // R2：首頁「完整狀態」連結（相對路徑）開啟 platform-status.html，共用 home.js 狀態渲染且不渲染工具清單。
    const statusHref = await page.locator('#platformStatusSection a[href="platform-status.html"]').getAttribute('href');
    const statusResponse = await page.goto(new URL(statusHref, page.url()).toString(), { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => ['platformStatus', 'preflightStatus'].every(id => !(document.getElementById(id)?.innerText || '').includes('讀取中')) && document.getElementById('reportReadinessStatus')?.dataset.statusSource === 'snapshot', null, { timeout: 30000 });
    const statusPage = await page.evaluate(() => {
      const summaryCards = [...document.querySelectorAll('#platformStatusSection .status-card')];
      const services = summaryCards.filter(card => !card.querySelector('#publicationState'));
      const liveAttributes = status => ({ id: status.id, role: status.getAttribute('role'),
        live: status.getAttribute('aria-live'), atomic: status.getAttribute('aria-atomic') });
      const publication = document.querySelector('.status-card #publicationState');
      return {
        path: decodeURIComponent(location.pathname), hasToolGrid: !!document.getElementById('toolGrid'),
        cards: services.map(liveAttributes), publication: publication && liveAttributes(publication),
        platform: (document.getElementById('platformStatus')?.innerText || '').replace(/\s+/g, ' ').trim(),
        preflight: (document.getElementById('preflightStatus')?.innerText || '').replace(/\s+/g, ' ').trim(),
        details: document.querySelectorAll('#reportReadinessDetails li').length,
        pilot: document.getElementById('pilotStatusTitle')?.textContent,
        releaseSamples: document.getElementById('releaseSamplesStatus')?.textContent,
        innerWidth, scrollWidth: document.documentElement.scrollWidth
      };
    });
    const liveCards = statusPage.cards.length === 3
      && statusPage.cards.map(card => card.id).join(',') === 'platformStatus,preflightStatus,reportReadinessStatus'
      && [...statusPage.cards, statusPage.publication].every(card =>
        card?.role === 'status' && card.live === 'polite' && card.atomic === 'true');
    const sampleCounts = /獨立工程代表算例 \d+\/\d+，成品渲染抽驗 \d+\/\d+。收據 .+，產出 .+。/.test(statusPage.releaseSamples);
    check(checks, 'pages-prefix-platform-status-page', statusResponse?.status() === 200 && statusPage.path === '/my-classroom-tools/結構工具箱/platform-status.html' && !statusPage.hasToolGrid && liveCards && statusPage.platform.includes('runId ') && statusPage.preflight.includes('runId ') && statusPage.details > 0 && statusPage.pilot === '實案試辦' && sampleCounts && statusPage.scrollWidth <= statusPage.innerWidth && !errors.pageErrors.length, { status: statusResponse?.status(), ...statusPage, pageErrors: errors.pageErrors });
  } finally { await pagesContext.close(); }
  flow.serverRequests = pagesFixture.requests; flow.completedAt = new Date().toISOString();
  writeJson(path.join(out, 'interactions.json'), flow);
  summary.interactions = flow;
  if (checks.some(item => !item.ok)) summary.failed = true;
  } finally { await browser.close(); }
}
(async () => {
  const out = path.join(outputRoot, new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(out, { recursive: true });
  const summary = { schemaVersion: 1, startedAt: new Date().toISOString(), interactionsOnly, node: process.version, dependencies: {}, sourceCommit: null, sourceSha256: {}, attemptsPolicy: 'Fixed three Lighthouse attempts; no best-of selection and no retries.' };
  let serverProc, fixture;
  try {
    assertRuntime();
    summary.dependencies = Object.fromEntries(Object.keys(expected).map(name => [name, pkgVersion(name)]));
    summary.sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    for (const file of sourceFiles) summary.sourceSha256[file] = sha(file);
    serverProc = spawn(process.execPath, [path.join(repo, 'serve-local.js'), '--no-open'], { cwd: repo, windowsHide: true });
    const serverReady = await waitForServer(serverProc); summary.baseUrl = serverReady.url;
    fixture = await startPagesFixture(); summary.pagesSubdirectoryUrl = fixture.url;
    if (!interactionsOnly) {
      const homepageUrl = new URL('結構工具箱/', summary.baseUrl).toString();
      summary.homepageUrl = homepageUrl;
      await runLighthouse(homepageUrl, out, summary);
      await runAxe(summary.baseUrl, out, summary);
    }
    await runInteractions(summary.baseUrl, fixture, out, summary);
  } catch (error) {
    summary.fatalError = error.stack || String(error); summary.failed = true; console.error(summary.fatalError);
  } finally {
    if (fixture?.server) await new Promise(resolve => fixture.server.close(resolve));
    await closeServer(serverProc);
    summary.completedAt = new Date().toISOString();
    for (const file of sourceFiles) { try { summary.sourceSha256AtEnd ||= {}; summary.sourceSha256AtEnd[file] = sha(file); } catch {} }
    summary.sourceFilesUnchanged = !summary.sourceSha256AtEnd || sourceFiles.every(file => summary.sourceSha256[file] === summary.sourceSha256AtEnd[file]);
    if (!summary.sourceFilesUnchanged) summary.failed = true;
    writeJson(path.join(out, 'summary.json'), summary);
    fs.writeFileSync(path.join(outputRoot, 'latest-run.txt'), path.basename(out) + '\n');
    console.log(JSON.stringify({ output: out, failed: Boolean(summary.failed), interactionsOnly, completedAt: summary.completedAt }));
  }
  if (summary.failed || (!interactionsOnly && (summary.lighthouse?.attempts?.length !== 3 || summary.lighthouse.attempts.some(attempt => attempt.exitCode !== 0 || attempt.reportError) || summary.axe?.viewports?.some(run => run.goto?.status !== 200 || run.error)))) process.exitCode = 1;
})().catch(error => { console.error(error.stack || String(error)); process.exitCode = 1; });
