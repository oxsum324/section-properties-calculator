const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');
const assert = require('assert');
const crypto = require('crypto');
const {
  resolveEvidenceDir,
  renderAndValidateReportPdf,
  validatePdfFile,
  writeEvidenceSummary,
} = require('./rendered-delivery-evidence');
const calculationBookContentBoundary = require('./calculation-book-content-boundary.json');
const AttachmentPackageChecker = require('./attachment-package-check');
const { installReportPopupFixture } = require('../../report-popup-fixture.test.js');

const toolsRoot = __dirname;
const toolboxRoot = path.resolve(toolsRoot, '..');
const repoRoot = path.resolve(toolboxRoot, '..');
const REPORT_POPUP_FIXTURE_INSTALL = `(${installReportPopupFixture.toString()})()`;

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

const viewports = [
  { key: 'desktop', width: 1365, height: 900, mobile: false },
  { key: 'mobile', width: 390, height: 844, mobile: true },
];

const pageOnlyReportStatusNeedles = [...new Set(
  Object.values(calculationBookContentBoundary.forbiddenCategories).flat(),
)];

function reportHtmlText(reportHtml) {
  return String(reportHtml || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalizeJson(value) {
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalizeJson(value[key])]));
  }
  return value;
}

function sha256Json(value) {
  return crypto.createHash('sha256').update(JSON.stringify(canonicalizeJson(value)), 'utf8').digest('hex');
}

function countJsonLeafValues(value) {
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + countJsonLeafValues(item), 0);
  if (value && typeof value === 'object') {
    return Object.values(value).reduce((sum, item) => sum + countJsonLeafValues(item), 0);
  }
  return 1;
}

function assertLocalQuickReplayPayload(sourcePayload, replayPayload, tool, label) {
  assert.equal(replayPayload?.tool?.id, sourcePayload?.tool?.id, `${label} ${tool.key} replay tool identity`);
  assert.deepStrictEqual(
    canonicalizeJson(replayPayload?.input),
    canonicalizeJson(sourcePayload?.input),
    `${label} ${tool.key} replay restores every input value`
  );
  assert.deepStrictEqual(
    canonicalizeJson(replayPayload?.result),
    canonicalizeJson(sourcePayload?.result),
    `${label} ${tool.key} replay reproduces every result value`
  );
  const sourceInputSha256 = sha256Json(sourcePayload?.input);
  const replayInputSha256 = sha256Json(replayPayload?.input);
  const sourceResultSha256 = sha256Json(sourcePayload?.result);
  const replayResultSha256 = sha256Json(replayPayload?.result);
  assert.equal(replayInputSha256, sourceInputSha256, `${label} ${tool.key} replay input SHA-256`);
  assert.equal(replayResultSha256, sourceResultSha256, `${label} ${tool.key} replay result SHA-256`);
  return {
    sourceInputSha256,
    replayInputSha256,
    sourceResultSha256,
    replayResultSha256,
    verifiedAssertionCount: countJsonLeafValues(sourcePayload?.input) + countJsonLeafValues(sourcePayload?.result),
  };
}

function calculationFingerprintFromReport(reportHtml, label) {
  const match = reportHtmlText(reportHtml).match(/計算指紋[：:\s]*(CF-[0-9A-F]{16})/i);
  assert.ok(match, `${label} report exposes a calculation fingerprint`);
  return match[1].toUpperCase();
}

async function waitForDownloadedArtifact(filePath, timeoutMs = 10000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0 && !fs.existsSync(`${filePath}.crdownload`)) return;
    await delay(100);
  }
  throw new Error(`timed out waiting for downloaded artifact: ${filePath}`);
}

async function assertFloorSlabPreview(client, sessionId, label) {
  // This target already contains the detailed report. Keep the main tool viewport untouched.
  for (const width of [375, 320, 390]) {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width, height: 844, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    const layout = await evaluate(client, sessionId, `(async () => {
      await document.fonts.ready;
      const table = document.querySelector('.paper .rpt-step .check-table');
      const last = table.rows[0].cells[5];
      table.scrollLeft = table.scrollWidth;
      const edge = last.getBoundingClientRect();
      const box = table.getBoundingClientRect();
      table.scrollLeft = 0;
      return {
        viewport: innerWidth,
        available: document.documentElement.clientWidth,
        page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        lastHeading: last.textContent.trim(),
        reachable: edge.left >= box.left - 1 && edge.right <= box.right + 1 && box.right <= document.documentElement.clientWidth + 1,
      };
    })()`);
    assert.equal(layout.viewport, width, `${label} preview viewport`);
    // A vertical scrollbar can reduce clientWidth without causing horizontal overflow.
    assert.ok(layout.available > 0 && layout.available <= width, `${label} preview content width`);
    assert.equal(layout.page, layout.available, `${label} detailed preview fits ${width}px`);
    assert.equal(layout.lastHeading, '影響係數依據', `${label} retains the sixth column`);
    assert.ok(layout.reachable, `${label} can reveal the last column at ${width}px`);
  }
  await setMedia(client, sessionId, 'print');
  const display = await evaluate(client, sessionId,
    `getComputedStyle(document.querySelector('.paper .rpt-step .check-table')).display`);
  assert.equal(display, 'table', `${label} prints the full load group table`);
}


async function verifyGovernedTextExport(client, options) {
  const outputDir = path.resolve(options.outputDir);
  fs.mkdirSync(outputDir, { recursive: true });
  const created = await client.send('Target.createTarget', { url: 'about:blank' });
  let sessionId;
  try {
    const attached = await client.send('Target.attachToTarget', {
      targetId: created.targetId,
      flatten: true,
    });
    sessionId = attached.sessionId;
    await client.send('Page.enable', {}, sessionId);
    await client.send('Runtime.enable', {}, sessionId);
    await client.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: outputDir,
      eventsEnabled: true,
    }).catch(() => client.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: outputDir,
    }, sessionId));
    const frameTree = await client.send('Page.getFrameTree', {}, sessionId);
    const frameId = frameTree.frameTree.frame.id;
    await client.send('Page.setDocumentContent', { frameId, html: options.html }, sessionId);
    const ready = await client.send('Runtime.evaluate', {
      expression: `(async () => {
        const startedAt = Date.now();
        while (Date.now() - startedAt < 5000) {
          if (document.getElementById('repDownloadCurrentText') && typeof window.buildReportText === 'function') return true;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        return false;
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    assert.equal(ready.result?.value, true, `${options.label} governed TXT control initializes`);
    const preparedResult = await client.send('Runtime.evaluate', {
      expression: `(() => {
        const button = document.getElementById('repDownloadCurrentText');
        let fileName = '';
        const originalAnchorClick = HTMLAnchorElement.prototype.click;
        try {
          HTMLAnchorElement.prototype.click = function captureTextDownloadName() {
            fileName = this.download || '';
          };
          button.click();
        } finally {
          HTMLAnchorElement.prototype.click = originalAnchorClick;
        }
        return {
          text: window.buildReportText(),
          fileName,
          buttonText: button.textContent || '',
        };
      })()`,
      returnByValue: true,
    }, sessionId);
    const prepared = preparedResult.result?.value || {};
    assert.ok(prepared.buttonText.includes('TXT'), `${options.label} governed TXT button label`);
    assert.match(prepared.fileName || '', /文字備查.*CF-[A-F0-9]{16}\.txt$/, `${options.label} traceable TXT filename`);
    const filePath = path.resolve(outputDir, prepared.fileName);
    assert.equal(path.dirname(filePath), outputDir, `${options.label} TXT path remains inside evidence directory`);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    await client.send('Runtime.evaluate', {
      expression: `document.getElementById('repDownloadCurrentText').click()`,
      returnByValue: true,
    }, sessionId);
    await waitForDownloadedArtifact(filePath);
    const buffer = fs.readFileSync(filePath);
    const decoded = buffer.toString('utf8');
    const hasBom = decoded.charCodeAt(0) === 0xFEFF;
    const content = hasBom ? decoded.slice(1) : decoded;
    [
      '文件類別：文字備查',
      '正式附件資格：否',
      '文件用途：文字備查版（不作為正式附件）',
      '產出工具：',
      '工具版本：',
      '計算引擎：',
      '輸出時間：',
      '計算指紋：CF-',
      '文字版限制：不含可列印圖形',
      '文字內容 SHA-256（非數位簽章）：',
      options.tool.reportTitleNeedle,
      ...(options.tool.reportNeedles || []),
      ...(options.requiredNeedles || []),
    ].forEach(needle => assert.ok(content.includes(needle), `${options.label} downloaded TXT includes ${needle}`));
    assert.equal(hasBom, true, `${options.label} downloaded TXT has UTF-8 BOM`);
    assert.equal(content, prepared.text, `${options.label} downloaded TXT matches the in-browser builder`);
    assert.ok(buffer.length > 1024, `${options.label} downloaded TXT is substantial`);
    assert.equal(content.includes('data:image/'), false, `${options.label} TXT excludes embedded images`);
    assert.equal(content.includes('<svg'), false, `${options.label} TXT excludes SVG markup`);
    if (options.tool.key === 'concrete-strength-ndt') {
      ['核可作為正式附件', '建議採用', '應選擇'].forEach(needle => assert.equal(content.includes(needle), false, `${options.label} NDT TXT makes no approval or adoption claim: ${needle}`));
      ['回彈相對差異', '超音波相對差異', '平均 ≥ 設計強度'].forEach(needle => assert.ok(content.includes(needle), `${options.label} NDT TXT preserves numeric comparisons: ${needle}`));
    }
    pageOnlyReportStatusNeedles.forEach(needle => {
      assert.equal(content.includes(needle), false, `${options.label} TXT excludes page-only wording ${needle}`);
    });
    const digestMatch = content.match(/文字內容 SHA-256（非數位簽章）：([0-9a-f]{64})\r?\n$/);
    const baseText = digestMatch ? content.slice(0, digestMatch.index) : '';
    const actualDigest = baseText ? crypto.createHash('sha256').update(baseText, 'utf8').digest('hex') : '';
    assert.ok(digestMatch, `${options.label} TXT carries a content digest`);
    assert.equal(digestMatch[1], actualDigest, `${options.label} TXT content digest recomputes`);
    const record = AttachmentPackageChecker.inspectAttachment(filePath, outputDir);
    const packageReport = AttachmentPackageChecker.analyzePackage([record]);
    const packageIssueCodes = packageReport.issues.map(issue => issue.code);
    assert.equal(packageReport.status, 'blocked', `${options.label} TXT cannot enter a formal attachment package`);
    assert.ok(packageIssueCodes.includes('non-formal-reference-text'), `${options.label} TXT is classified as non-formal reference text`);
    if (options.tool.key === 'floor-slab-westergaard') await assertFloorSlabPreview(client, sessionId, options.label);
    return {
      key: options.tool.key,
      artifact: path.basename(filePath),
      bytes: buffer.length,
      hasBom,
      textLength: content.length,
      contentSha256: actualDigest,
      packageStatus: packageReport.status,
      packageIssueCodes,
    };
  } finally {
    await client.send('Target.closeTarget', { targetId: created.targetId }).catch(() => {});
  }
}

function toolboxFile(relativePath) {
  return path.join(toolboxRoot, ...relativePath.split('/'));
}

function repoFile(relativePath) {
  return path.join(repoRoot, ...relativePath.split('/'));
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(toolboxFile(relativePath), 'utf8'));
}

function readRootJson(relativePath) {
  return JSON.parse(fs.readFileSync(repoFile(relativePath), 'utf8'));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function contentType(filePath) {
  switch (path.extname(filePath).toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8';
    case '.js': return 'text/javascript; charset=utf-8';
    case '.css': return 'text/css; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    case '.svg': return 'image/svg+xml';
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.ico': return 'image/x-icon';
    default: return 'application/octet-stream';
  }
}

function createRouteMaps(vercelConfig) {
  const rewriteMap = new Map();
  const redirectMap = new Map();
  for (const rewrite of vercelConfig.rewrites || []) {
    if (rewrite.source && rewrite.destination) {
      rewriteMap.set(rewrite.source, rewrite.destination);
    }
  }
  for (const redirect of vercelConfig.redirects || []) {
    if (redirect.source && redirect.destination) {
      redirectMap.set(redirect.source, redirect.destination);
    }
  }
  return { rewriteMap, redirectMap };
}

function redirectLocation(destination) {
  const cleanDestination = destination.replace(/\.html$/i, '');
  return cleanDestination.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

function resolveRequestPath(pathname, rewriteMap) {
  const routedPath = rewriteMap.get(pathname) || pathname;
  const relativePath = decodeURIComponent(routedPath).replace(/^\/+/, '') || '結構工具箱/index.html';
  if (relativePath.endsWith('/')) return `${relativePath}index.html`;
  if (path.extname(relativePath)) return relativePath;

  const candidates = [
    `${relativePath}.html`,
    path.join(relativePath, 'index.html'),
    relativePath,
  ];
  return candidates.find(candidate => fs.existsSync(path.resolve(repoRoot, candidate))) || relativePath;
}

function startStaticServer(port, vercelConfig) {
  const { rewriteMap, redirectMap } = createRouteMaps(vercelConfig);
  const server = http.createServer((req, res) => {
    const requestUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (redirectMap.has(requestUrl.pathname)) {
      res.writeHead(308, { Location: redirectLocation(redirectMap.get(requestUrl.pathname)) });
      res.end();
      return;
    }

    const refererUrl = new URL(String(req.headers.referer || '/'), `http://127.0.0.1:${port}`);
    if (
      requestUrl.pathname.endsWith('/assets/status/report-readiness-status.json')
      && refererUrl.searchParams.get('report-readiness-fixture') === 'schema-v27-stm'
    ) {
      const payload = readJson('assets/status/report-readiness-status.json');
      Object.assign(payload, {
        rcStmFormalAttachmentRequired: 3,
        rcStmFormalAttachmentComplete: 3,
        rcStmFormalAttachmentIssueCount: 0,
        rcStmFormalAttachmentPass: true,
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
      return;
    }

    const requestedPath = resolveRequestPath(requestUrl.pathname, rewriteMap);
    const fullPath = path.resolve(repoRoot, requestedPath);
    const rootWithSep = repoRoot.endsWith(path.sep) ? repoRoot : repoRoot + path.sep;

    if (fullPath !== repoRoot && !fullPath.startsWith(rootWithSep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    fs.readFile(fullPath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType(fullPath) });
      res.end(data);
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function waitForProcessExit(child, timeoutMs = 5000) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function removeDirectoryBestEffort(directoryPath) {
  const resolved = path.resolve(directoryPath);
  assert.ok(resolved.startsWith(path.resolve(os.tmpdir())), 'refusing to remove non-temp directory: ' + resolved);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      fs.rmSync(resolved, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
      return;
    } catch (err) {
      if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(err.code)) throw err;
      await delay(Math.min(1000, 250 * (attempt + 1)));
    }
  }
  console.warn(`Warning: could not remove temporary Edge profile: ${resolved}`);
}

async function waitForJson(url, timeoutMs = 10000) {
  const startedAt = Date.now();
  let lastError;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
      lastError = new Error(`HTTP ${response.status}`);
    } catch (err) {
      lastError = err;
    }
    await delay(100);
  }
  throw lastError || new Error(`Timed out waiting for ${url}`);
}

function isTransientEdgeLaunchError(error) {
  if (!error) return false;
  if (['EPERM', 'EACCES', 'EBUSY', 'ECONNREFUSED'].includes(error.code)) return true;
  return /spawn EPERM|WinError 5|access is denied|Permission denied|Timed out waiting|fetch failed|Edge exited before CDP was ready/i.test(error.message || '');
}

async function waitForEdgeVersion(child, versionUrl, timeoutMs = 15000) {
  let exitCode = null;
  const onExit = code => { exitCode = code; };
  child.once('exit', onExit);
  try {
    return await Promise.race([
      waitForJson(versionUrl, timeoutMs),
      new Promise((_, reject) => child.once('error', reject)),
    ]);
  } catch (error) {
    if (exitCode !== null && /Timed out waiting|fetch failed|HTTP \d+/i.test(error.message || '')) {
      throw new Error(`Edge exited before CDP was ready. exitCode=${exitCode}`);
    }
    throw error;
  } finally {
    child.off('exit', onExit);
  }
}

async function launchEdgeCdpWithRetry(edgePath, browserArgs, options, versionUrl, label) {
  const retryDelaysMs = [0, 5000, 15000, 30000, 60000];
  let lastError;
  for (let attempt = 0; attempt < retryDelaysMs.length; attempt += 1) {
    let edge;
    try {
      edge = spawn(edgePath, browserArgs, options);
      const version = await waitForEdgeVersion(edge, versionUrl, 15000);
      return { edge, version };
    } catch (error) {
      lastError = error;
      if (edge && edge.exitCode === null) {
        edge.kill();
        await waitForProcessExit(edge, 5000);
      }
      const canRetry = attempt < retryDelaysMs.length - 1 && isTransientEdgeLaunchError(error);
      if (!canRetry) throw error;
      const delayMs = retryDelaysMs[attempt + 1];
      console.error(`[${label}] transient Edge launch failure on attempt ${attempt + 1}: ${error.message}; retrying in ${delayMs}ms`);
      await delay(delayMs);
    }
  }
  throw lastError;
}

function createCdpClient(webSocketUrl) {
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  const ws = new WebSocket(webSocketUrl);

  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        reject(new Error(`${message.error.message || 'CDP error'} ${message.error.data || ''}`.trim()));
      } else {
        resolve(message.result || {});
      }
      return;
    }
    for (const listener of listeners) listener(message);
  });

  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  return {
    async open() {
      await opened;
    },
    send(method, params = {}, sessionId) {
      const id = nextId++;
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
    },
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      ws.close();
    },
  };
}

function waitForEvent(client, sessionId, method, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`Timed out waiting for ${method}`));
    }, timeoutMs);
    const unsubscribe = client.on(message => {
      if (message.sessionId === sessionId && message.method === method) {
        clearTimeout(timer);
        unsubscribe();
        resolve(message.params || {});
      }
    });
  });
}

function collectPageErrors(client, sessionId) {
  const errors = [];
  const unsubscribe = client.on(message => {
    if (message.sessionId !== sessionId) return;
    if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails || {};
      errors.push([detail.text || 'Runtime exception', detail.url || ''].filter(Boolean).join(' @ '));
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      const args = message.params.args || [];
      errors.push(args.map(arg => arg.value || arg.description || arg.type).join(' '));
    }
    if (message.method === 'Log.entryAdded' && message.params.entry?.level === 'error') {
      const entry = message.params.entry || {};
      if ((entry.url || '').endsWith('/favicon.ico')) return;
      errors.push([entry.text || 'Log error', entry.url || ''].filter(Boolean).join(' @ '));
    }
    if (message.method === 'Page.javascriptDialogOpening') {
      errors.push(`JavaScript dialog opened: ${message.params.message || ''}`.trim());
      client.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {});
    }
  });
  return { errors, unsubscribe };
}

async function evaluate(client, sessionId, expression) {
  const result = await client.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  }, sessionId);

  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    const description = details.exception && details.exception.description;
    const location = Number.isInteger(details.lineNumber)
      ? ` at ${details.lineNumber + 1}:${(details.columnNumber || 0) + 1}`
      : '';
    throw new Error(`${description || details.text || 'Runtime evaluate failed'}${location}`);
  }
  return result.result.value;
}

async function settlePage(client, sessionId, frames = 2) {
  await evaluate(client, sessionId, `(async () => {
    let remaining = ${JSON.stringify(frames)};
    await new Promise(resolve => {
      const step = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    return true;
  })()`);
}

async function setMedia(client, sessionId, media = 'screen') {
  await client.send('Emulation.setEmulatedMedia', { media }, sessionId);
  await settlePage(client, sessionId, 1);
}

async function waitForHomeStatusSettled(client, sessionId, timeoutMs = 8000) {
  const startedAt = Date.now();
  let lastState = null;
  while (Date.now() - startedAt < timeoutMs) {
    const state = await evaluate(client, sessionId, `(() => {
      const compact = node => node?.innerText?.replace(/\\s+/g, ' ').trim() || '';
      const platform = document.getElementById('platformStatus');
      const preflight = document.getElementById('preflightStatus');
      return {
        protocol: window.location.protocol,
        hasStatusCards: Boolean(platform || preflight),
        platformStatusText: compact(platform),
        preflightStatusText: compact(preflight),
        reportReadinessSource: document.getElementById('reportReadinessStatus')?.dataset?.statusSource || ''
      };
    })()`);
    lastState = state;
    if (!state.hasStatusCards || !/^https?:$/i.test(state.protocol)) return state;
    const platformReady = state.platformStatusText && !state.platformStatusText.includes('未讀取');
    const preflightReady = state.preflightStatusText && !state.preflightStatusText.includes('未讀取');
    const reportReadinessReady = state.reportReadinessSource === 'snapshot';
    if (platformReady && preflightReady && reportReadinessReady) return state;
    await delay(100);
  }
  throw new Error(`Timed out waiting for home status cards: ${JSON.stringify(lastState)}`);
}

async function waitForPageReady(client, sessionId, timeoutMs = 15000) {
  const startedAt = Date.now();
  let lastError;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const state = await evaluate(client, sessionId, `(() => ({
        readyState: document.readyState,
        bodyLength: document.body ? document.body.innerText.length : 0
      }))()`);
      if (['interactive', 'complete'].includes(state.readyState) && state.bodyLength > 0) return state;
    } catch (err) {
      lastError = err;
    }
    await delay(100);
  }
  throw new Error(`Timed out waiting for document readiness${lastError ? `: ${lastError.message}` : ''}`);
}

async function navigateAndInspect(client, sessionId, url, viewport, expression) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.mobile,
  }, sessionId);

  const pageErrors = collectPageErrors(client, sessionId);
  const loaded = waitForEvent(client, sessionId, 'Page.loadEventFired', 15000);
  await client.send('Page.navigate', { url }, sessionId);
  await loaded.catch(() => waitForPageReady(client, sessionId, 15000));
  await settlePage(client, sessionId, 2);
  await waitForHomeStatusSettled(client, sessionId);
  const state = await evaluate(client, sessionId, expression);
  pageErrors.unsubscribe();
  return { state, errors: pageErrors.errors };
}

async function assertPageOnlyReadinessHiddenInPrint(client, sessionId, tool, label) {
  await setMedia(client, sessionId, 'print');
  try {
    const printState = await evaluate(client, sessionId, `(() => {
      const nodes = Array.from(document.querySelectorAll('.page-only-report-status'));
      return {
        count: nodes.length,
        nodes: nodes.map(node => {
          const style = window.getComputedStyle(node);
          return {
            display: style.display || '',
            visibility: style.visibility || '',
            text: (node.textContent || '').replace(/\\s+/g, ' ').trim(),
          };
        }),
      };
    })()`);
    assert.ok(printState.count > 0, `${label} ${tool.key} print DOM keeps page-only readiness nodes`);
    assert.ok(
      printState.nodes.every(node => node.display === 'none'),
      `${label} ${tool.key} page-only readiness hidden in print: ${JSON.stringify(printState)}`
    );
  } finally {
    await setMedia(client, sessionId, 'screen');
  }
}

async function assertLocalQuickDirectPrintBlocked(client, sessionId, manifest, tool, label, capturePdf, outputDir) {
  const bodyClass = manifest.shared.directPrintBodyClass;
  const boundaryClass = manifest.shared.directPrintBoundaryClass;
  const boundaryNeedles = manifest.shared.directPrintBoundaryNeedles || [];
  const screenState = await evaluate(client, sessionId, `(() => {
    const boundary = document.querySelector('.${boundaryClass}');
    return {
      bodyClass: document.body.classList.contains('${bodyClass}'),
      boundaryExists: !!boundary,
      boundaryRects: boundary?.getClientRects().length || 0,
      stylesheetLoaded: Array.from(document.styleSheets)
        .some(sheet => String(sheet.href || '').includes('direct-print-boundary.css')),
    };
  })()`);
  assert.equal(screenState.bodyClass, true, `${label} ${tool.key} direct-print body class`);
  assert.equal(screenState.boundaryExists, true, `${label} ${tool.key} direct-print boundary exists`);
  assert.equal(screenState.boundaryRects, 0, `${label} ${tool.key} direct-print boundary hidden on screen`);
  assert.equal(screenState.stylesheetLoaded, true, `${label} ${tool.key} direct-print stylesheet loaded`);

  await setMedia(client, sessionId, 'print');
  try {
    const printState = await evaluate(client, sessionId, `(() => {
      const boundary = document.querySelector('.${boundaryClass}');
      return {
        boundaryRects: boundary?.getClientRects().length || 0,
        boundaryText: (boundary?.textContent || '').replace(/\\s+/g, ' ').trim(),
        visibleOtherChildren: Array.from(document.body.children)
          .filter(node => !node.classList.contains('${boundaryClass}') && node.getClientRects().length > 0)
          .map(node => node.id || node.className || node.tagName),
        beforeContent: getComputedStyle(document.body, '::before').content,
        afterContent: getComputedStyle(document.body, '::after').content,
      };
    })()`);
    assert.ok(printState.boundaryRects > 0, `${label} ${tool.key} direct-print boundary rendered`);
    assert.deepEqual(printState.visibleOtherChildren, [], `${label} ${tool.key} direct print hides complete work page`);
    for (const needle of boundaryNeedles) {
      assert.ok(printState.boundaryText.includes(needle), `${label} ${tool.key} direct-print notice includes ${needle}`);
    }
    assert.equal(
      printState.beforeContent.includes('DRAFT') || printState.afterContent.includes('DRAFT'),
      false,
      `${label} ${tool.key} direct print is not a draft report`
    );

    if (capturePdf) {
      fs.mkdirSync(outputDir, { recursive: true });
      const pdfPath = path.join(outputDir, `${tool.key}.pdf`);
      const printed = await client.send('Page.printToPDF', {
        printBackground: true,
        paperWidth: 8.27,
        paperHeight: 11.69,
        marginTop: 0.55,
        marginRight: 0.45,
        marginBottom: 0.55,
        marginLeft: 0.45,
        preferCSSPageSize: false,
        generateTaggedPDF: true,
      }, sessionId);
      const pdfBuffer = Buffer.from(printed.data || '', 'base64');
      assert.ok(pdfBuffer.length > 1024, `${label} ${tool.key} direct-print block produced PDF`);
      fs.writeFileSync(pdfPath, pdfBuffer);
      const pdf = validatePdfFile(pdfPath, {
        label: `${tool.key} direct-print block`,
        contentBoundaryProfile: 'direct-print-boundary',
        minTextLength: 40,
        requiredNeedles: boundaryNeedles,
        forbiddenNeedles: [tool.label, '計畫名稱', 'DRAFT'],
      });
      assert.equal(pdf.pageCount, 1, `${label} ${tool.key} direct-print block is one page`);
      return {
        key: tool.key,
        artifact: path.basename(pdfPath),
        pageCount: pdf.pageCount,
        textLength: pdf.textLength,
      };
    }
  } finally {
    await setMedia(client, sessionId, 'screen');
  }
  return null;
}

function homeExpression(tools) {
  return `(() => {
    const links = Array.from(document.querySelectorAll('a[href]')).map(a => a.getAttribute('href'));
    const text = document.body.innerText.replace(/\\s+/g, ' ').trim();
    return {
      title: document.title,
      hasCompatibilityHeading: text.includes('舊網址相容入口'),
      hasCanonicalHomeLink: links.includes('./index.html'),
      hasDashboardLink: links.includes('./audit-dashboard.html'),
      hasDirectPrintBoundary: !!document.querySelector('.formal-direct-print-boundary'),
      hasAttachmentBlockCopy: (document.querySelector('.formal-direct-print-boundary')?.textContent || '').includes('本頁不得作為附件'),
      toolCardCount: document.querySelectorAll('.tool-card').length,
      hasVersionClaim: /(?:^|\\s)V?\\d+\\.\\d+(?:\\.\\d+)?(?:\\s|$)/.test(text),
      hasNewClaim: /(?:^|\\s)NEW(?:\\s|$)/.test(text),
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    };
  })()`;
}

function newHomeExpression(tools) {
  return `(() => {
    const links = Array.from(document.querySelectorAll('a[href]')).map(a => a.getAttribute('href'));
    const cards = Array.from(document.querySelectorAll('.tool-card'));
    const cardStates = cards.map(card => ({
      href: card.getAttribute('href'),
      routeHref: card.getAttribute('data-route-href') || ''
    }));
    const statusLinks = Array.from(document.querySelectorAll('[data-file-href]')).map(a => a.getAttribute('href'));
    const platformStatusText = document.getElementById('platformStatus')?.innerText.replace(/\\s+/g, ' ').trim() || '';
    const preflightStatusText = document.getElementById('preflightStatus')?.innerText.replace(/\\s+/g, ' ').trim() || '';
    const reportReadinessStatusText = document.getElementById('reportReadinessStatus')?.innerText.replace(/\\s+/g, ' ').trim() || '';
    const reportReadinessStatusBadge = document.querySelector('#reportReadinessStatus .status-card__badge')?.textContent?.trim() || '';
    const reportReadinessStatusMeta = Array.from(document.querySelectorAll('#reportReadinessStatus .status-card__meta-item')).map(node => node.textContent.trim()).filter(Boolean);
    const reportReadinessStatusSource = document.getElementById('reportReadinessStatus')?.dataset?.statusSource || '';
    const statusRegion = id => {
      const node = document.getElementById(id);
      return {
        role: node?.getAttribute('role') || '',
        ariaLive: node?.getAttribute('aria-live') || '',
        ariaAtomic: node?.getAttribute('aria-atomic') || ''
      };
    };
    const required = ${JSON.stringify(tools.map(tool => tool.indexHref))};
    const text = document.body.innerText;
    const categoryMarks = Array.from(document.querySelectorAll('.category-card .icon-mark')).map(node => node.textContent.trim()).sort();
    const toolMarks = Array.from(document.querySelectorAll('.tool-card__icon .icon-mark')).map(node => node.textContent.trim());
    const categoryIconCount = document.querySelectorAll('.category-icon svg').length;
    const toolIconCount = document.querySelectorAll('.tool-card__icon svg').length;
    const toolUpdatedCount = document.querySelectorAll('.tool-updated').length;
    const toolStateChipCount = document.querySelectorAll('.tool-card .tool-state').length;
    const toolBoundaryCount = document.querySelectorAll('.tool-boundary').length;
    const toolProfileCount = document.querySelectorAll('.tool-profile').length;
    const toolOutputCount = Array.from(document.querySelectorAll('.tool-profile__item span')).filter(node => node.textContent.trim() === '輸出').length;
    const toolReadinessCount = Array.from(document.querySelectorAll('.tool-profile__item span')).filter(node => node.textContent.trim() === '閱讀狀態').length;
    const toolStates = Array.from(document.querySelectorAll('.tool-card')).map(card => card.getAttribute('data-state') || '');
    const duplicateMetaLabels = cards.map(card => {
      const labels = Array.from(card.querySelectorAll('.tool-meta span')).map(node => node.textContent.trim()).filter(Boolean);
      return labels.filter((label, index) => labels.indexOf(label) !== index);
    }).filter(duplicates => duplicates.length > 0);
    const hasToolFinder = text.includes('Tool Finder');
    const hasToolSearch = !!document.getElementById('toolSearch');
    const memberButton = Array.from(document.querySelectorAll('.category-card')).find(card => card.textContent.includes('構件承載力檢核'));
    if (memberButton) memberButton.click();
    const memberPanel = document.getElementById('memberSystemPanel');
    const memberTabs = Array.from(document.querySelectorAll('.member-system-tab strong')).map(node => node.textContent.trim());
    const memberGroups = Array.from(document.querySelectorAll('.tool-group__head h3')).map(node => node.textContent.trim());
    const memberToolSystems = Array.from(document.querySelectorAll('.tool-card .tool-chip--system')).map(node => node.textContent.trim());
    const rcBeamCard = Array.from(document.querySelectorAll('.tool-card')).find(card => (card.querySelector('h3')?.textContent || '').trim() === 'RC 梁');
    const rcBeamMeta = rcBeamCard
      ? Array.from(rcBeamCard.querySelectorAll('.tool-meta span')).map(node => node.textContent.trim()).filter(Boolean)
      : [];
    const rcBeamReadiness = rcBeamCard
      ? (Array.from(rcBeamCard.querySelectorAll('.tool-profile__item')).find(item => item.querySelector('span')?.textContent.trim() === '閱讀狀態')?.querySelector('p')?.textContent.trim() || '')
      : '';
    const legacySteelCard = Array.from(document.querySelectorAll('.tool-card')).find(card => (card.querySelector('h3')?.textContent || '').trim() === '鋼梁舊案延續頁');
    const legacySteelReadiness = legacySteelCard
      ? (Array.from(legacySteelCard.querySelectorAll('.tool-profile__item')).find(item => item.querySelector('span')?.textContent.trim() === '閱讀狀態')?.querySelector('p')?.textContent.trim() || '')
      : '';
    const rcStmToolTitles = Array.from(document.querySelectorAll('.tool-card h3'))
      .map(node => node.textContent.trim())
      .filter(title => ['RC 深梁 STM', 'RC 基礎深梁二維 STM', 'RC 樁帽三維 STM'].includes(title));
    const srcButton = Array.from(document.querySelectorAll('.member-system-tab')).find(button => button.textContent.includes('SRC'));
    if (srcButton) srcButton.click();
    const srcEmptyText = document.getElementById('emptyState')?.innerText || '';
    const srcToolTitles = Array.from(document.querySelectorAll('.tool-card h3')).map(node => node.textContent.trim());
    return {
      title: document.title,
      protocol: window.location.protocol,
      hasHomeApp: !!document.querySelector('[data-home-app]'),
      hasToolGrid: !!document.getElementById('toolGrid'),
      hasCategoryOverview: !!document.getElementById('categoryOverview'),
      hasNextToolsPanel: !!document.getElementById('nextToolsPanel'),
      hasOriginalHomeLink: links.includes('/結構工具箱/index-classic.html') || links.includes('index-classic.html'),
      hasDoNotReplaceCopy: text.includes('不取代原本首頁'),
      hasLocalSection: text.includes('施工臨時設施 / 局部檢核'),
      imageCount: document.querySelectorAll('img').length,
      heroImageCount: document.querySelectorAll('img.home-header__art').length,
      heroImageAlt: document.querySelector('img.home-header__art')?.getAttribute('alt') ?? null,
      heroImageFetchPriority: document.querySelector('img.home-header__art')?.getAttribute('fetchpriority') ?? null,
      heroImageSource: document.querySelector('img.home-header__art')?.currentSrc ?? '',
      viewportWidth: window.innerWidth,
      categoryIconCount,
      toolIconCount,
      toolUpdatedCount,
      toolStateChipCount,
      toolBoundaryCount,
      toolProfileCount,
      toolOutputCount,
      toolReadinessCount,
      toolStates,
      duplicateMetaLabels,
      hasStateFilterPanel: !!document.getElementById('stateFilterPanel'),
      hasToolFinder,
      hasToolSearch,
      categoryMarks,
      toolMarks,
      hasMemberSystemPanel: !!memberPanel && memberPanel.hidden === false,
      memberTabs,
      memberGroups,
      memberToolSystems,
      rcStmToolTitles,
      srcEmptyText,
      srcToolTitles,
      hasCategoryArt: !!document.querySelector('.category-art'),
      cardCount: cards.length,
      requiredLinks: required.map(href => ({
        href,
        exists: cardStates.some(card => card.href === href || card.routeHref === href)
      })),
      absoluteCardLinks: cardStates.filter(card => /^\\//.test(card.href || '')).map(card => card.href),
      absoluteStatusLinks: statusLinks.filter(href => /^\\//.test(href || '')),
      platformStatusText,
      preflightStatusText,
      reportReadinessStatusText,
      reportReadinessStatusBadge,
      reportReadinessStatusMeta,
      reportReadinessStatusSource,
      statusRegions: {
        platformStatus: statusRegion('platformStatus'),
        preflightStatus: statusRegion('preflightStatus'),
        reportReadinessStatus: statusRegion('reportReadinessStatus')
      },
      rcBeamMeta,
      rcBeamReadiness,
      legacySteelReadiness,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    };
  })()`;
}

function toolExpression(tool) {
  return `(() => {
    const text = (id) => document.getElementById(id)?.textContent?.replace(/\\s+/g, ' ').trim() || '';
    const normalizeScriptSrc = src => (src || '').replace(/[?#].*$/, '');
    const scripts = Array.from(document.querySelectorAll('script[src]')).map(s => normalizeScriptSrc(s.getAttribute('src')));
    const readPageOnlyReadinessText = () => (document.querySelector('.page-only-report-status')?.textContent || '').replace(/\\s+/g, ' ').trim();
    const setProjectField = (id, value) => {
      const node = document.getElementById(id);
      if (!node) return;
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setProjectField('projName', '未填');
    setProjectField('projNo', 'LOCAL-VERIFY-001');
    setProjectField('projDesigner', 'Codex QA');
    const placeholderProjectMetaReadinessText = readPageOnlyReadinessText();
    setProjectField('projName', '局部工具驗證案');
    const diagramSelector = ${JSON.stringify(tool.diagramSelector || null)};
    const boxPayload = box => box ? ({
      left: Math.round(box.left * 10) / 10,
      top: Math.round(box.top * 10) / 10,
      right: Math.round(box.right * 10) / 10,
      bottom: Math.round(box.bottom * 10) / 10,
      width: Math.round(box.width * 10) / 10,
      height: Math.round(box.height * 10) / 10
    }) : null;
    const svgClientBox = node => {
      try {
        if (!node.ownerSVGElement || typeof node.getBBox !== 'function' || typeof node.getScreenCTM !== 'function') return null;
        const bbox = node.getBBox();
        const matrix = node.getScreenCTM();
        if (!matrix || (bbox.width <= 0 && bbox.height <= 0)) return null;
        const makePoint = (x, y) => {
          const point = node.ownerSVGElement.createSVGPoint();
          point.x = x;
          point.y = y;
          return point.matrixTransform(matrix);
        };
        const points = [makePoint(bbox.x, bbox.y), makePoint(bbox.x + bbox.width, bbox.y), makePoint(bbox.x, bbox.y + bbox.height), makePoint(bbox.x + bbox.width, bbox.y + bbox.height)];
        let left = Math.min(...points.map(point => point.x));
        let right = Math.max(...points.map(point => point.x));
        let top = Math.min(...points.map(point => point.y));
        let bottom = Math.max(...points.map(point => point.y));
        const strokeWidth = Number.parseFloat(getComputedStyle(node).strokeWidth || '1') || 1;
        if (right - left <= 0.5) { left -= strokeWidth / 2; right += strokeWidth / 2; }
        if (bottom - top <= 0.5) { top -= strokeWidth / 2; bottom += strokeWidth / 2; }
        return { left, top, right, bottom, width: right - left, height: bottom - top };
      } catch (_) {
        return null;
      }
    };
    const diagram = diagramSelector ? document.querySelector(diagramSelector) : null;
    const diagramBox = diagram ? diagram.getBoundingClientRect() : null;
    const roleBoxes = Array.from(document.querySelectorAll('[data-diagram-role]')).map(node => {
      const rect = node.getBoundingClientRect();
      const box = rect.width > 0.5 && rect.height > 0.5 ? rect : svgClientBox(node);
      return { role: node.getAttribute('data-diagram-role') || '', box: boxPayload(box) };
    });
    return {
      title: document.title,
      hasLabel: document.body.innerText.includes(${JSON.stringify(tool.label)}),
      hasCalcButton: !!document.getElementById('btnCalc'),
      hasJsonButton: !!document.getElementById('btnJson'),
      hasMetricGrid: !!document.getElementById('metricGrid'),
      hasWallTypeOutputBody: !!document.getElementById('wallTypeOutputBody'),
      hasDiagramBody: !!document.getElementById('diagramBody'),
      hasCheckList: !!document.getElementById('checkList'),
      hasExportScript: scripts.some(src => src === '../local-quick-export.js' || src.endsWith('/local-quick-export.js')),
      hasPublicMetadataScript: scripts.some(src => src === '../local-quick-tool-metadata.js' || src.endsWith('/local-quick-tool-metadata.js')),
      publicVersion: window.LocalQuickToolMetadata?.[${JSON.stringify(tool.key)}]?.version || '',
      calculationEngine: window[${JSON.stringify(tool.coreGlobal)}]?.version || '',
      hasDocumentStateScript: scripts.some(src => src === '../../core/ui/report.js' || src.endsWith('/core/ui/report.js')),
      hasCoreScript: scripts.some(src => src.endsWith(${JSON.stringify(tool.core.split('/').pop())})),
      hasJsonImportButton: !!document.getElementById('btnImportJson'),
      hasJsonFileInput: !!document.getElementById('jsonFile'),
      jsonStatus: text('jsonStatus'),
      coreVersion: text('coreVersion'),
      banner: text('bannerStatus'),
      metricText: text('metricGrid'),
      wallTypeOutputText: text('wallTypeOutputBody'),
      diagramText: text('diagramBody'),
      hasPageOnlyReadiness: !!document.querySelector('.page-only-report-status'),
      placeholderProjectMetaReadinessText,
      pageOnlyReadinessText: (document.querySelector('.page-only-report-status')?.textContent || '').replace(/\\s+/g, ' ').trim(),
      diagramSvgCount: document.querySelectorAll('#diagramBody svg.pressure-diagram').length,
      diagramExists: diagramSelector ? !!diagram : true,
      diagramWidth: diagramBox ? diagramBox.width : 0,
      diagramHeight: diagramBox ? diagramBox.height : 0,
      diagramBounds: boxPayload(diagramBox),
      diagramRoles: roleBoxes.map(item => item.role),
      roleBoxes,
      checkText: text('checkList'),
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    };
  })()`;
}

function jsonExportExpression(projectMetaState = 'complete') {
  return `(async () => {
    const settle = (frames = 2) => new Promise(resolve => {
      let remaining = frames;
      const step = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const originalCreateObjectURL = URL.createObjectURL.bind(URL);
    const originalRevokeObjectURL = URL.revokeObjectURL.bind(URL);
    const originalAnchorClick = HTMLAnchorElement.prototype.click;
    const objectUrls = [];
    const downloads = [];
    const revoked = [];

    URL.createObjectURL = function (blob) {
      const url = 'blob:local-quick-smoke-' + objectUrls.length;
      objectUrls.push({ url, blob });
      return url;
    };
    URL.revokeObjectURL = function (url) {
      revoked.push(url);
    };
    HTMLAnchorElement.prototype.click = function () {
      downloads.push({
        download: this.download || '',
        href: this.getAttribute('href') || this.href || '',
        attached: document.body.contains(this)
      });
    };

    try {
      const projectState = ${JSON.stringify(projectMetaState)};
      const setProjectField = (id, value) => {
        const node = document.getElementById(id);
        if (!node) return;
        node.value = value;
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
      };
      if (projectState === 'placeholder') {
        setProjectField('projName', '');
        setProjectField('projNo', '');
        setProjectField('projDesigner', '');
        await settle(1);
      } else if (projectState === 'complete') {
        setProjectField('projName', '局部工具驗證案');
        setProjectField('projNo', 'LOCAL-VERIFY-001');
        setProjectField('projDesigner', 'Codex QA');
        await settle(1);
      }
      document.getElementById('btnJson').click();
      await settle(1);
      const texts = await Promise.all(objectUrls.map(item => item.blob.text()));
      return {
        projectMetaState: projectState,
        downloadCount: downloads.length,
        downloads,
        revoked,
        blobCount: objectUrls.length,
        blobTextLength: texts[0] ? texts[0].length : 0,
        payload: texts[0] ? JSON.parse(texts[0]) : null
      };
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      HTMLAnchorElement.prototype.click = originalAnchorClick;
    }
  })()`;
}

function earthWallTypeExpression() {
  return `(() => {
    const text = (id) => document.getElementById(id)?.textContent?.replace(/\\s+/g, ' ').trim() || '';
    const select = document.getElementById('wallType');
    select.value = 'gravity';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      value: select.value,
      outputText: text('wallTypeOutputBody'),
      diagramText: text('diagramBody'),
      modelSummary: text('modelSummary')
    };
  })()`;
}

function legacyInlineValidationExpression(testCase) {
  return `(async () => {
    const settle = (frames = 2) => new Promise(resolve => {
      let remaining = frames;
      const step = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const target = document.getElementById(${JSON.stringify(testCase.invalidField)});
    if (target) {
      target.value = ${JSON.stringify(testCase.invalidValue)};
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
    }
    document.querySelector('.btn-calc')?.click();
    await settle(2);
    return {
      title: document.title,
      inputStatus: document.getElementById('inputStatus')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      hasInputStatus: !!document.getElementById('inputStatus'),
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
      overflowElements: Array.from(document.querySelectorAll('body *')).map(element => {
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName,
          id: element.id || '',
          className: typeof element.className === 'string' ? element.className : '',
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
          scrollWidth: element.scrollWidth || 0,
          clientWidth: element.clientWidth || 0
        };
      }).filter(item => item.right > document.documentElement.clientWidth + 2 || item.left < -2).slice(0, 12)
    };
  })()`;
}

function forcePickerStatusExpression() {
  return `(async () => {
    const settle = (frames = 2) => new Promise(resolve => {
      let remaining = frames;
      const step = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const targetCards = Array.from(document.querySelectorAll('.target-card:not(.disabled)'));
    const targetCard = targetCards[0];
    const originalSendTo = ForcePicker.sendTo;
    const originalOpen = window.open;
    const sends = [];
    const opens = [];
    window.open = (url, target) => {
      opens.push({ url:String(url || ''), target:String(target || '') });
      return null;
    };
    ForcePicker.sendTo = (target, payload) => {
      const safePayload = originalSendTo(target, payload);
      sends.push({ target, payload:safePayload, url:opens.at(-1)?.url || '' });
      return safePayload;
    };

    targetCard?.click();
    await settle(2);
    const targetStatus = document.getElementById('targetStatus')?.textContent?.replace(/\\s+/g, ' ').trim() || '';

    document.querySelector('[data-pane="combo"]')?.click();
    await settle(2);
    targetCard?.click();
    await settle(2);
    const blockedComboStatus = document.getElementById('comboStatus')?.textContent?.replace(/\\s+/g, ' ').trim() || '';
    const blockedTargetStatus = document.getElementById('targetStatus')?.textContent?.replace(/\\s+/g, ' ').trim() || '';
    const sentBeforeSelection = sends.length;

    const setValue = (id, value) => {
      const input = document.getElementById(id);
      input.value = String(value);
      input.dispatchEvent(new Event('input', { bubbles:true }));
      input.dispatchEvent(new Event('change', { bubbles:true }));
    };
    setValue('lc_P_W', 10);
    setValue('lc_Mx_W', -5);
    setValue('lc_Vx_W', -2);
    setValue('lc_T_W', -3);
    const comboSelect = document.getElementById('comboSelect');
    comboSelect.value = '1.2D+1.0L+1.0W';
    comboSelect.dispatchEvent(new Event('change', { bubbles:true }));
    document.getElementById('btnCalcCombo')?.click();
    await settle(2);

    let previewPayload = null;
    try {
      previewPayload = JSON.parse(document.getElementById('preview')?.textContent || 'null');
    } catch (_error) {
      previewPayload = null;
    }
    targetCards.forEach(card => card.click());
    await settle(2);
    const beamPayload = sends.find(item => item.target === 'beam')?.payload || null;
    const columnRectPayload = sends.find(item => item.target === 'column-rect')?.payload || null;
    const columnCircPayload = sends.find(item => item.target === 'column-circ')?.payload || null;
    const foundationPayload = sends.find(item => item.target === 'foundation-pile-cap')?.payload || null;
    const comboStatus = document.getElementById('comboStatus')?.textContent?.replace(/\\s+/g, ' ').trim() || '';
    const forgedInput = JSON.parse(JSON.stringify(previewPayload));
    forgedInput.meta.combination.name = 'FORGED-COMBO';
    ForcePicker.sendTo('beam', forgedInput);
    const forgedTransport = sends[sends.length - 1]?.payload || null;
    ForcePicker.sendTo = originalSendTo;
    window.open = originalOpen;

    return {
      title: document.title,
      hasTargetStatus: !!document.getElementById('targetStatus'),
      hasComboStatus: !!document.getElementById('comboStatus'),
      targetStatus,
      blockedComboStatus,
      blockedTargetStatus,
      sentBeforeSelection,
      previewPayload,
      beamPayload,
      columnRectPayload,
      columnCircPayload,
      foundationPayload,
      forgedTransport,
      sendCount: sends.length,
      openedUrls: opens.map(item => item.url),
      comboStatus,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    };
  })()`;
}

function loadComboLimitStateExpression(testCase) {
  return `(async () => {
    const settle = (frames = 3) => new Promise(resolve => {
      let remaining = frames;
      const step = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const setValue = (id, value) => {
      const input = document.getElementById(id);
      if (!input) return false;
      input.value = String(value);
      input.dispatchEvent(new Event('input', { bubbles:true }));
      input.dispatchEvent(new Event('change', { bubbles:true }));
      return true;
    };
    const sourceWrites = ${JSON.stringify(testCase.sourceWrites)}.map(item => ({ ...item, applied:setValue(item.id, item.value) }));
    await settle();
    const suggestionBefore = window.lastLoadComboSuggestions?.[${JSON.stringify(testCase.prefix)}] || null;
    const selectButton = document.getElementById(${JSON.stringify(`${testCase.prefix}_limit_0_select`)});
    selectButton?.click();
    await settle();
    const selectedRadio = document.querySelector('input[name="${testCase.prefix}_tupleSelect"]:checked');
    document.getElementById(${JSON.stringify(`${testCase.prefix}_btnApply`)})?.click();
    await settle(5);
    const stored = window.lastLoadCombo?.[${JSON.stringify(testCase.prefix)}] || null;
    const reportGroup = window.LoadCombo?.toReportGroup(${JSON.stringify(testCase.prefix)}, '採用載重組合') || null;
    return {
      title: document.title,
      sourceWrites,
      hasLoadCombo: typeof window.LoadCombo?.selectGoverningLimitStates === 'function',
      suggestionBefore,
      selectedIndex: selectedRadio ? Number(selectedRadio.value) : -1,
      selectedName: stored?.selectedTuple?.name || '',
      selectedValues: stored?.selectedTuple?.values || null,
      tuplePreserved: stored?.tuplePreserved === true,
      targetValues: Object.fromEntries(${JSON.stringify(testCase.targetIds)}.map(id => [id, document.getElementById(id)?.value || ''])),
      reportGroup,
      statusText: document.getElementById(${JSON.stringify(`${testCase.prefix}_status`)})?.textContent?.replace(/\s+/g, ' ').trim() || '',
      suggestionHeading: Array.from(document.querySelectorAll('.hint')).map(node => node.textContent || '').find(text => text.includes('控制組合建議')) || '',
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    };
  })()`;
}

function ndtRejectedJsonImportExpression(payload, mutation) {
  return `(async () => {
    const rejected = JSON.parse(JSON.stringify(${JSON.stringify(payload)}));
    const mutation = ${JSON.stringify(mutation)};
    if (mutation === 'fingerprint') rejected.calculationFingerprint = 'CF-0000000000000000';
    if (mutation === 'engine') rejected.tool.calculationEngine = '9.9.9';
    if (mutation === 'project-number') rejected.project.no = 'WRONG-PROJECT';
    if (mutation === 'input-tamper') {
      delete rejected.input.ultrasonic[0].velocityKmS;
      rejected.input.ultrasonic[0].distanceMm = 300;
      rejected.input.ultrasonic[0].timeMicroseconds = 76;
    }
    document.getElementById('projName').value = 'NDT 拒絕前保留案';
    const row = document.querySelector('#ultrasonicTable tbody tr');
    row.querySelector('[data-field="entryMode"]').value = 'distance-time';
    row.querySelector('[data-field="distanceMm"]').value = '432';
    row.querySelector('[data-field="timeMicroseconds"]').value = '81';
    document.getElementById('jsonStatus').textContent = '等待拒絕測試';
    const fileInput = document.getElementById('jsonFile');
    const file = new File([JSON.stringify(rejected)], 'concrete-strength-ndt-rejected.json', { type: 'application/json' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    const started = Date.now();
    while (Date.now() - started < 2000 && !((document.getElementById('jsonStatus')?.textContent || '').includes('失敗') || (document.getElementById('bannerStatus')?.textContent || '').includes('拒絕載入'))) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return {
      projectName: document.getElementById('projName').value,
      entryMode: row.querySelector('[data-field="entryMode"]')?.value || '',
      distanceMm: row.querySelector('[data-field="distanceMm"]')?.value || '',
      timeMicroseconds: row.querySelector('[data-field="timeMicroseconds"]')?.value || '',
      jsonStatus: document.getElementById('jsonStatus')?.textContent || '',
      banner: document.getElementById('bannerStatus')?.textContent || ''
    };
  })()`;
}

function ndtRestoreOriginalExportImportExpression(payload) {
  return '(async () => {' +
    'const input = document.getElementById("jsonFile");' +
    'if (!input) throw new Error("NDT JSON file input is missing");' +
    'const status = document.getElementById("jsonStatus");' +
    'if (!status) throw new Error("NDT JSON status is missing");' +
    'status.textContent = "";' +
    'const payload = ' + JSON.stringify(payload) + ';' +
    'const file = new File([JSON.stringify(payload)], "concrete-strength-ndt-original-export.json", { type: "application/json" });' +
    'const transfer = new DataTransfer(); transfer.items.add(file); input.files = transfer.files;' +
    'input.dispatchEvent(new Event("change", { bubbles: true }));' +
    'const started = Date.now();' +
    'while (Date.now() - started < 3000) { if (status.textContent.trim() && input.files.length === 0) break; await new Promise(resolve => setTimeout(resolve, 25)); }' +
    'await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));' +
    'const result = window.getConcreteStrengthNdtCurrentResult();' +
    'return { jsonStatus: status.textContent || "", projectName: document.getElementById("projName")?.value || "", input: result?.input || null, ok: result?.ok === true };' +
    '})()';
}
function jsonImportExpression(tool, payload) {
  return `(async () => {
    const settle = (frames = 2) => new Promise(resolve => {
      let remaining = frames;
      const step = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const readStatus = () => document.getElementById('jsonStatus')?.textContent || '';
    const waitForImportStatus = async () => {
      const started = Date.now();
      while (Date.now() - started < 1000) {
        if (readStatus().includes('已匯入') || readStatus().includes('已讀取') || readStatus().includes('回讀')) return true;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      return readStatus().includes('已匯入') || readStatus().includes('已讀取') || readStatus().includes('回讀');
    };
    const tool = ${JSON.stringify({ key: tool.key })};
    const payload = ${JSON.stringify(payload)};
    payload.project = Object.assign({}, payload.project, { name: '回讀測試案' });
    document.getElementById('projName').value = '';
    if (tool.key === 'equipment-load') {
      document.getElementById('equipmentWeight').value = '99';
      document.getElementById('fluidWeight').value = '9';
    }
    if (tool.key === 'foundation-local') {
      document.getElementById('B').value = '9.99';
      document.getElementById('P').value = '999';
    }
    if (tool.key === 'earth-pressure') {
      document.getElementById('H').value = '9.99';
      document.getElementById('surcharge').value = '8.88';
      document.getElementById('wallType').value = 'gravity';
    }
    if (tool.key === 'floor-slab-westergaard') {
      document.getElementById('slabThicknessMm').value = '999';
      document.getElementById('subgradeModulusMNm3').value = '999';
    }
    if (tool.key === 'rc-column-cover-deviation') {
      document.getElementById('sectionWidthMm').value = '999';
      document.getElementById('measuredTopMm').value = '199';
    }
    if (tool.key === 'cable-tension-frequency') {
      document.getElementById('effectiveLengthM').value = '99';
      document.getElementById('massPerLengthKgM').value = '99';
    }
    const fileInput = document.getElementById('jsonFile');
    const file = new File([JSON.stringify(payload)], tool.key + '-import.json', { type: 'application/json' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    await waitForImportStatus();
    await settle(2);
    if (tool.key === 'concrete-strength-ndt') {
      const input = payload.input;
      input.ultrasonic[0].distanceMm = 300;
      input.ultrasonic[0].timeMicroseconds = 75;
      delete input.ultrasonic[0].velocityKmS;
      const core = window.ConcreteStrengthNdtCore;
      const result = core.calculate(input);
      if (!result.ok) throw new Error('NDT distance-time round-trip fixture did not calculate: ' + result.errors.join('; '));
      payload.input = result.input;
      payload.result = result;
      const fingerprintProject = { number: result.input.project.number, instrumentModel: result.input.project.instrumentModel || '', concreteDescription: result.input.project.concreteDescription || '' };
      const fingerprintInput = Object.assign({}, result.input, { project: fingerprintProject });
      const fingerprintResult = Object.assign({}, result, { project: fingerprintProject, input: fingerprintInput });
      delete fingerprintResult.crossCheckCoverage;
      payload.calculationFingerprint = window.ToolReportUI.buildReportTrace({
        title: '混凝土強度非破壞檢測推估',
        snapshot: { input: fingerprintInput, result: fingerprintResult }
      }).calculationFingerprint;
      const file2 = new File([JSON.stringify(payload)], 'concrete-strength-ndt-distance-time.json', { type: 'application/json' });
      const transfer2 = new DataTransfer();
      transfer2.items.add(file2);
      fileInput.files = transfer2.files;
      document.getElementById('jsonStatus').textContent = '等待NDT距時案例回讀';
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      const started2 = Date.now();
      while (Date.now() - started2 < 2000 && !(document.getElementById('jsonStatus')?.textContent || '').includes('已重現計算指紋')) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      await settle(2);
      const row = document.querySelector('#ultrasonicTable tbody tr');
      return {
        tool: tool.key,
        entryMode: row?.querySelector('[data-field="entryMode"]')?.value || '',
        distanceMm: row?.querySelector('[data-field="distanceMm"]')?.value || '',
        timeMicroseconds: row?.querySelector('[data-field="timeMicroseconds"]')?.value || '',
        projectName: document.getElementById('projName').value,
        jsonStatus: document.getElementById('jsonStatus')?.textContent || '',
        banner: document.getElementById('bannerStatus')?.textContent || '',
        confirmationStatus: document.getElementById('confirmedStatus')?.textContent || '',
        readiness: document.getElementById('ndtReportReadiness')?.textContent || '',
        primaryMetrics: window.getConcreteStrengthNdtCurrentResult()?.summary?.primaryMetrics || [],
        formalAttachmentEligible: window.getConcreteStrengthNdtCurrentResult()?.formalAttachmentEligible,
        inputRoundTrip: window.getConcreteStrengthNdtCurrentResult()?.input?.ultrasonic?.[0] || null
      };
    }
    if (tool.key === 'equipment-load') {
      return {
        tool: tool.key,
        equipmentWeight: document.getElementById('equipmentWeight').value,
        fluidWeight: document.getElementById('fluidWeight').value,
        projectName: document.getElementById('projName').value,
        jsonStatus: document.getElementById('jsonStatus')?.textContent || '',
        banner: document.getElementById('bannerStatus')?.textContent || ''
      };
    }
    if (tool.key === 'foundation-local') {
      return {
        tool: tool.key,
        B: document.getElementById('B').value,
        L: document.getElementById('L').value,
        P: document.getElementById('P').value,
        projectName: document.getElementById('projName').value,
        banner: document.getElementById('bannerStatus')?.textContent || '',
        metricText: document.getElementById('metricGrid')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
        checkText: document.getElementById('checkList')?.textContent?.replace(/\\s+/g, ' ').trim() || ''
      };
    }
    if (tool.key === 'floor-slab-westergaard') {
      return {
        tool: tool.key,
        slabThicknessMm: document.getElementById('slabThicknessMm').value,
        subgradeModulusMNm3: document.getElementById('subgradeModulusMNm3').value,
        projectName: document.getElementById('projName').value,
        banner: document.getElementById('bannerStatus')?.textContent || '',
        metricText: document.getElementById('metricGrid')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
        checkText: document.getElementById('checkList')?.textContent?.replace(/\\s+/g, ' ').trim() || ''
      };
    }
    if (tool.key === 'rc-column-cover-deviation') {
      return {
        tool: tool.key,
        sectionWidthMm: document.getElementById('sectionWidthMm').value,
        measuredTopMm: document.getElementById('measuredTopMm').value,
        measurementMode: document.getElementById('measurementMode').value,
        projectName: document.getElementById('projName').value,
        jsonStatus: document.getElementById('jsonStatus')?.textContent || '',
        banner: document.getElementById('bannerStatus')?.textContent || '',
        metricText: document.getElementById('metricGrid')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
        checkText: document.getElementById('checkList')?.textContent?.replace(/\\s+/g, ' ').trim() || ''
      };
    }
    if (tool.key === 'cable-tension-frequency') {
      return {
        tool: tool.key,
        effectiveLengthM: document.getElementById('effectiveLengthM').value,
        massPerLengthKgM: document.getElementById('massPerLengthKgM').value,
        effectiveLengthBasis: document.getElementById('effectiveLengthBasis').value,
        massBasis: document.getElementById('massBasis').value,
        frequencyBasis: document.getElementById('frequencyBasis').value,
        harmonicToleranceBasis: document.getElementById('harmonicToleranceBasis').value,
        targetTensionKn: document.getElementById('targetTensionKn').value,
        targetTolerancePct: document.getElementById('targetTolerancePct').value,
        targetTensionBasis: document.getElementById('targetTensionBasis').value,
        projectName: document.getElementById('projName').value,
        jsonStatus: document.getElementById('jsonStatus')?.textContent || '',
        banner: document.getElementById('bannerStatus')?.textContent || '',
        metricText: document.getElementById('metricGrid')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
        checkText: document.getElementById('checkList')?.textContent?.replace(/\\s+/g, ' ').trim() || ''
      };
    }
    return {
      tool: tool.key,
      H: document.getElementById('H').value,
      surcharge: document.getElementById('surcharge').value,
      wallType: document.getElementById('wallType').value,
      projectName: document.getElementById('projName').value,
      banner: document.getElementById('bannerStatus')?.textContent || '',
      metricText: document.getElementById('metricGrid')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      wallTypeOutput: document.getElementById('wallTypeOutputBody')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      diagramText: document.getElementById('diagramBody')?.textContent?.replace(/\\s+/g, ' ').trim() || ''
    };
  })()`;
}

function advancedCapabilityExpression(toolKey) {
  return `(() => {
    const toolKey = ${JSON.stringify(toolKey)};
    const setValue = (id, value) => {
      const element = document.getElementById(id);
      if (!element) throw new Error('missing advanced capability field: ' + id);
      element.value = value;
      element.dispatchEvent(new Event('change', { bubbles: true }));
      element.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (toolKey === 'foundation-local') {
      setValue('Es', '5000');
      setValue('allowableSettlementCm', '2.50');
      document.getElementById('btnCalc').click();
      const text = [document.getElementById('metricGrid')?.textContent, document.getElementById('checkList')?.textContent].join(' ');
      return { toolKey, hasSettlement: text.includes('彈性沉陷') };
    }
    if (toolKey === 'earth-pressure') {
      setValue('mode', 'active');
      setValue('pressureTheory', 'coulomb');
      setValue('deltaDeg', '10');
      setValue('betaDeg', '5');
      setValue('thetaDeg', '0');
      document.getElementById('btnCalc').click();
      const text = [document.getElementById('metricGrid')?.textContent, document.getElementById('checkList')?.textContent].join(' ');
      return { toolKey, useCoulomb: text.includes('Coulomb Ka'), coulombValid: !text.includes('Coulomb 解不成立') };
    }
    return { toolKey };
  })()`;
}

function equipmentEccentricReactionExpression(ex, ey) {
  return `(() => {
    const setValue = (id, value) => {
      const element = document.getElementById(id);
      if (!element) throw new Error('missing equipment eccentric field: ' + id);
      element.value = String(value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setValue('reactionMode', 'eccentric-rectangular-4');
    setValue('supportSpacingX', '2');
    setValue('supportSpacingY', '1');
    setValue('cgEccentricityX', ${JSON.stringify(ex)});
    setValue('cgEccentricityY', ${JSON.stringify(ey)});
    setValue('allowablePoint', '6');
    document.getElementById('btnCalc').click();
    const text = id => document.getElementById(id)?.textContent?.replace(/\\s+/g, ' ').trim() || '';
    return {
      mode: document.getElementById('reactionMode')?.value || '',
      eccentricFieldsHidden: document.getElementById('eccentricReactionFields')?.hidden !== false,
      supportCount: document.getElementById('supportCount')?.value || '',
      supportCountReadOnly: document.getElementById('supportCount')?.readOnly === true,
      banner: text('bannerStatus'),
      bannerClass: document.getElementById('bannerStatus')?.className || '',
      metrics: text('metricGrid'),
      checks: text('checkList'),
      steps: text('stepBody'),
      diagram: text('equipmentDiagram'),
      readiness: text('equipmentReportReadiness')
    };
  })()`;
}

function reportExpression(mode = null, projectMetaState = 'complete', calculationState = 'default', toolKey = '') {
  return `(async () => {
    const originalOpen = window.open;
    const opened = [];
    const writes = [];
    let documentOpened = false;
    let closed = false;
    let focused = false;
    let finishReport;
    const reportWritten = new Promise(resolve => { finishReport = resolve; });

    window.open = function (url, target) {
      opened.push({ url: url || '', target: target || '' });
      return {
        document: {
          open() {
            documentOpened = true;
          },
          write(html) {
            writes.push(String(html || ''));
          },
          close() {
            closed = true;
            finishReport();
          }
        },
        focus() {
          focused = true;
        }
      };
    };

    try {
      const requestedMode = ${JSON.stringify(mode)};
      const projectState = ${JSON.stringify(projectMetaState)};
      const requestedCalculationState = ${JSON.stringify(calculationState)};
      const requestedToolKey = ${JSON.stringify(toolKey)};
      const select = document.getElementById('reportMode');
      const setProjectField = (id, value) => {
        const node = document.getElementById(id);
        if (!node) return;
        node.value = value;
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
      };
      if (projectState === 'placeholder') {
        setProjectField('projName', '');
        setProjectField('projNo', '');
        setProjectField('projDesigner', '');
      } else if (projectState === 'complete') {
        setProjectField('projName', '局部工具驗證案');
        setProjectField('projNo', 'LOCAL-VERIFY-001');
        setProjectField('projDesigner', 'Codex QA');
      }
      if (requestedMode && select) {
        select.value = requestedMode;
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (requestedCalculationState === 'failed') {
        if (requestedToolKey === 'foundation-local') setProjectField('qa', '0.10');
        if (requestedToolKey === 'equipment-load') {
          setProjectField('allowableContact', '0.01');
          setProjectField('allowableSpread', '0.01');
          setProjectField('allowablePoint', '0.01');
        }
        if (requestedToolKey === 'earth-pressure') {
          setProjectField('qa', '0.10');
          setProjectField('verticalLoad', '1.00');
          setProjectField('surcharge', '100.00');
        }
        if (requestedToolKey === 'floor-slab-westergaard') setProjectField('allowableStressMpa', '0.10');
        if (requestedToolKey === 'rc-column-cover-deviation') setProjectField('minimumRetentionRatio', '1.50');
        if (requestedToolKey === 'cable-tension-frequency') {
          const confirmation = document.getElementById('assumptionConfirmed');
          confirmation.checked = false;
          confirmation.dispatchEvent(new Event('input', { bubbles: true }));
          confirmation.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (requestedToolKey === 'concrete-strength-ndt') {
          const diameter = document.querySelector('#coreTable tbody tr [data-field="diameterMm"]');
          const length = document.querySelector('#coreTable tbody tr [data-field="lengthMm"]');
          length.value = String(Number(diameter.value) - 1);
        }
        document.getElementById('btnCalc').click();
      }
      const pageReadinessLevel = window.ToolReportUI?.getPageReportReadinessLevel(document) || '';
      document.getElementById('btnPrint').click();
      if (opened.length && !closed) await reportWritten;
      const html = writes.join('');
      const reportDocument = new DOMParser().parseFromString(html, 'text/html');
      const documentClassNode = reportDocument.body;
      const approvalSource = reportDocument.querySelector('.rep-attachment-approval-source');
      const documentClass = documentClassNode?.getAttribute('data-document-class') || 'internal-review';
      return {
        projectMetaState: projectState,
        calculationState: requestedCalculationState,
        mode: requestedMode || (select ? select.value : 'default'),
        selectedMode: select ? select.value : '',
        openCount: opened.length,
        opened,
        documentOpened,
        closed,
        focused,
        htmlLength: html.length,
        html,
        pageReadinessLevel,
        documentState: documentClass,
        documentReason: '',
        documentStateText: documentClass === 'formal-attachment' ? '文件狀態：正式附件' : '文件狀態：內部審閱',
        documentClass,
        documentClassText: documentClass === 'formal-attachment' ? '正式附件' : '內部審閱',
        banner: document.getElementById('bannerStatus')?.textContent || '',
        formalAttachmentEligible: window.getConcreteStrengthNdtCurrentResult?.()?.formalAttachmentEligible,
        calculationOk: window.getConcreteStrengthNdtCurrentResult?.()?.ok,
        approvalSourceExists: !!approvalSource,
        formalApprovalAllowed: approvalSource?.getAttribute('data-formal-approval-allowed') === 'true',
        initialApproved: approvalSource?.getAttribute('data-initial-approved') === 'true'
      };
    } finally {
      window.open = originalOpen;
    }
  })()`;
}

function legacyReportExpression(reportButtonId = 'btnReport', purposeId, confirmId, projectMetaState = 'complete') {
  return `${REPORT_POPUP_FIXTURE_INSTALL}, (async () => {
    const fixture = window.__t23ReportPopupFixture;
    try {
      const projectState = ${JSON.stringify(projectMetaState)};
      const setProjectField = (id, value) => {
        const node = document.getElementById(id);
        if (!node) return;
        node.value = value;
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
      };
      if (projectState === 'placeholder') {
        setProjectField('projName', '未填');
        setProjectField('projNo', 'LOCAL-VERIFY-001');
        setProjectField('projDesigner', 'Codex QA');
      } else {
        setProjectField('projName', '局部工具驗證案');
        setProjectField('projNo', 'LOCAL-VERIFY-001');
        setProjectField('projDesigner', 'Codex QA');
      }
      const reportButton = document.getElementById(${JSON.stringify(reportButtonId)});
      const purpose = document.getElementById(${JSON.stringify(purposeId)});
      const useConfirm = document.getElementById(${JSON.stringify(confirmId)});
      if (!reportButton || !purpose || !useConfirm) throw new Error('legacy output controls missing');
      const initialReportDisabled = reportButton.disabled;
      reportButton.click();
      const blockedOpenCount = fixture.opened.length;
      useConfirm.click();
      const checkboxOnlyReportDisabled = reportButton.disabled;
      purpose.value = 'review-change';
      purpose.dispatchEvent(new Event('input', { bubbles: true }));
      purpose.dispatchEvent(new Event('change', { bubbles: true }));
      const purposeOnlyReportDisabled = reportButton.disabled;
      useConfirm.click();
      const confirmedReportDisabled = reportButton.disabled;
      reportButton.click();
      await fixture.waitForLoads();
      const html = fixture.lastHtml;
      const pageOnlyReadinessText = (document.querySelector('.page-only-report-status.report-readiness')?.textContent || '').replace(/\\s+/g, ' ').trim();
      const savedFields = window.ToolProjectStorage?.collectFields?.() || {};
      setProjectField('projNo', 'LOCAL-VERIFY-CHANGED');
      const projectChangeReportDisabled = reportButton.disabled;
      const projectChangeUseConfirmed = useConfirm.checked;
      window.ToolProjectStorage?.applyFields?.(savedFields);
      purpose.value = 'record-continuation';
      purpose.dispatchEvent(new Event('change', { bubbles: true }));
      const purposeChangeReportDisabled = reportButton.disabled;
      const purposeChangeUseConfirmed = useConfirm.checked;
      window.ToolProjectStorage?.applyFields?.(savedFields);
      return {
        projectMetaState: projectState,
        initialReportDisabled,
        blockedOpenCount,
        checkboxOnlyReportDisabled,
        purposeOnlyReportDisabled,
        confirmedReportDisabled,
        purposeValue: purpose.value,
        useConfirmed: useConfirm.checked,
        savedPurposeValue: savedFields[purpose.id]?.value || '',
        savedUseConfirmed: savedFields[useConfirm.id]?.checked === true,
        savedConfirmationScope: Object.keys(savedFields).some(id => id.endsWith('LegacyConfirmationScope') && savedFields[id]?.value),
        projectChangeReportDisabled,
        projectChangeUseConfirmed,
        purposeChangeReportDisabled,
        purposeChangeUseConfirmed,
        restoredReportDisabled: reportButton.disabled,
        openCount: fixture.opened.length,
        opened: fixture.opened,
        navigatedToBlob: fixture.navigatedToBlob,
        loadEventFired: fixture.loadEventFired,
        documentParsed: fixture.documentParsed,
        blobType: fixture.lastBlobType,
        focused: fixture.focusCalls > 0,
        htmlLength: html.length,
        html,
        pageOnlyReadinessText
      };
    } finally {
      fixture.restore();
    }
  })()`;
}

function referenceReadinessExpression(config) {
  return `(() => {
    const settings = ${JSON.stringify(config)};
    const setField = (id, value) => {
      const node = document.getElementById(id);
      if (!node) return;
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const clickCalc = () => {
      const button = document.getElementById(settings.calcButtonId || 'btnCalc');
      if (button) button.click();
    };
    const readState = () => {
      const outlet = document.querySelector('.page-only-report-status');
      return {
        text: (outlet?.textContent || '').replace(/\\s+/g, ' ').trim(),
        className: outlet?.className || '',
      };
    };
    if (Array.isArray(settings.initialFields)) {
      settings.initialFields.forEach(item => setField(item.id, item.value));
    }
    clickCalc();
    const initialState = readState();
    if (Array.isArray(settings.finalFields)) {
      settings.finalFields.forEach(item => setField(item.id, item.value));
    }
    clickCalc();
    const finalState = readState();
    return {
      hasPageOnlyReadiness: !!document.querySelector('.page-only-report-status'),
      initialReadinessText: initialState.text,
      initialClassName: initialState.className,
      finalReadinessText: finalState.text,
      finalClassName: finalState.className,
      inputStatus: (document.getElementById('inputStatus')?.textContent || '').replace(/\\s+/g, ' ').trim(),
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    };
  })()`;
}

function assertHomeState(state, tools, label) {
  assert.equal(state.title, '結構工具箱｜舊網址相容入口', `${label} compatibility title`);
  assert.ok(state.hasCompatibilityHeading, `${label} compatibility heading`);
  assert.ok(state.hasCanonicalHomeLink, `${label} canonical home link`);
  assert.ok(state.hasDashboardLink, `${label} public dashboard link`);
  assert.ok(state.hasDirectPrintBoundary, `${label} direct print boundary`);
  assert.ok(state.hasAttachmentBlockCopy, `${label} attachment block copy`);
  assert.equal(state.toolCardCount, 0, `${label} no duplicate tool cards`);
  assert.equal(state.hasVersionClaim, false, `${label} no duplicate version claims`);
  assert.equal(state.hasNewClaim, false, `${label} no expiring NEW claims`);
  assert.equal(state.horizontalOverflow, false, `${label} compatibility horizontal overflow`);
}

function assertNewHomeState(state, tools, label, preflightStatusPayload, reportReadinessPayload, options = {}) {
  assert.equal(state.title, '結構工具箱', `${label} new home title`);
  assert.ok(state.hasHomeApp, `${label} new home app shell`);
  assert.ok(state.hasToolGrid, `${label} new home tool grid`);
  assert.ok(state.hasCategoryOverview, `${label} new home category overview`);
  assert.ok(state.hasNextToolsPanel, `${label} new home next tools panel`);
  assert.ok(state.hasOriginalHomeLink, `${label} new home links to classic menu`);
  // 新版已成為正式首頁，不再保留「不取代原本首頁」文案
  assert.ok(state.hasLocalSection, `${label} new home local section`);
  assert.equal(state.imageCount, 1, `${label} only the decorative hero image is a raster element`);
  assert.equal(state.heroImageCount, 1, `${label} new home has one hero image element`);
  assert.equal(state.heroImageAlt, '', `${label} decorative hero image has empty alternative text`);
  assert.equal(state.heroImageFetchPriority, 'high', `${label} hero image has high fetch priority`);
  const heroFile = state.viewportWidth <= 600 ? 'hero-art-mobile.webp' : 'hero-art.webp';
  assert.ok(new URL(state.heroImageSource).pathname.endsWith('/assets/home/' + heroFile), `${label} selects the optimized WebP for its viewport`);
  assert.equal(state.categoryIconCount, 7, `${label} new home category icons`);
  assert.equal(state.toolIconCount, state.cardCount, `${label} new home tool card icons`);
  assert.equal(state.toolUpdatedCount, state.cardCount, `${label} new home tool updated dates`);
  assert.equal(state.toolStateChipCount, state.cardCount, `${label} new home compact state chips`);
  assert.equal(state.toolBoundaryCount, 0, `${label} new home hidden fit limit fields`);
  assert.equal(state.toolProfileCount, state.cardCount, `${label} new home tool profiles`);
  assert.equal(state.toolOutputCount, state.cardCount, `${label} new home tool output fields`);
  assert.equal(state.toolReadinessCount, state.cardCount, `${label} new home tool readiness fields`);
  assert.equal(state.toolStates.every(toolState => /^(formal|assist|reference|estimate|report|workflow|service|legacy|external)$/.test(toolState)), true, `${label} new home governed tool states`);
  assert.deepEqual(state.duplicateMetaLabels, [], `${label} new home duplicate meta labels`);
  assert.equal(state.hasStateFilterPanel, false, `${label} new home removes state filter panel`);
  assert.equal(state.hasToolFinder, false, `${label} new home removes Tool Finder`);
  assert.equal(state.hasToolSearch, true, `${label} home provides name and alias search`);
  assert.deepEqual(state.categoryMarks, ['B', 'E', 'F', 'P', 'S', 'T', 'W'], `${label} new home category icon marks`);
  assert.equal(state.toolMarks.every(mark => /^[BEFPSTW]$/.test(mark)), true, `${label} new home tool icon marks`);
  assert.equal(state.hasMemberSystemPanel, true, `${label} new home member system panel`);
  assert.deepEqual(state.memberTabs, ['全部', 'RC', '鋼構', 'SRC'], `${label} new home member system tabs`);
  assert.deepEqual(state.memberGroups, ['RC', '鋼構', 'SRC'], `${label} new home member grouped tools`);
  assert.equal(state.memberToolSystems.every(system => ['RC', '鋼構', 'SRC'].includes(system)), true, `${label} new home member tool systems`);
  assert.deepEqual(state.rcStmToolTitles, ['RC 深梁 STM', 'RC 基礎深梁二維 STM', 'RC 樁帽三維 STM'], `${label} new home RC STM formal tool entries`);
  assert.deepEqual(state.srcToolTitles, ['SRC 梁', 'SRC 柱'], `${label} new home SRC formal tool entries`);
  assert.equal(state.hasCategoryArt, false, `${label} new home category art`);
  assert.ok(state.cardCount >= tools.length, `${label} new home card count`);
  assert.equal(state.reportReadinessStatusBadge, '頁面專用', `${label} new home report readiness badge`);
  ['頁面邊界', '可讀文字', '瀏覽器 smoke', '成品渲染', '成品檔案完整性'].forEach(metric => {
    assert.ok(state.reportReadinessStatusMeta.some(item => item.startsWith(metric)), `${label} new home report readiness metric: ${metric}`);
  });
  assert.ok(state.reportReadinessStatusText.includes('報告閱讀狀態總覽'), `${label} new home report readiness summary card`);
  assert.ok(state.reportReadinessStatusText.includes('頁面診斷明細'), `${label} new home report readiness wording`);
  assert.ok(state.reportReadinessStatusText.includes('不進計算書'), `${label} new home report readiness export boundary`);
  assert.ok(state.reportReadinessStatusText.includes('文件預設內部審閱，明確核可後為正式附件'), `${label} new home report approval classification`);
  assert.ok(state.reportReadinessStatusText.includes('正式計算書可讀文字抽檢'), `${label} new home report text coverage`);
  assert.ok(state.reportReadinessStatusText.includes('實際交付物渲染'), `${label} new home rendered delivery evidence`);
  for (const statusId of ['platformStatus', 'preflightStatus', 'reportReadinessStatus']) {
    assert.ok(state.statusRegions?.[statusId], `${label} new home ${statusId} live-region metadata`);
  }
  for (const [statusId, region] of Object.entries(state.statusRegions || {})) {
    assert.equal(region.role, 'status', `${label} new home ${statusId} live-region role`);
    assert.equal(region.ariaLive, 'polite', `${label} new home ${statusId} live-region politeness`);
    assert.equal(region.ariaAtomic, 'true', `${label} new home ${statusId} live-region atomic updates`);
  }
  if (state.protocol === 'file:') {
    assert.equal(state.reportReadinessStatusSource, 'static', `${label} new home report readiness static fallback source`);
  } else {
    assert.equal(state.reportReadinessStatusSource, 'snapshot', `${label} new home report readiness snapshot source`);
    assert.ok(
      state.reportReadinessStatusMeta.includes(`頁面邊界 ${reportReadinessPayload.pageOnlyBoundaryComplete} / ${reportReadinessPayload.pageOnlyBoundaryRequired}`),
      `${label} new home report readiness page-only metric`,
    );
    assert.ok(
      state.reportReadinessStatusMeta.includes(`可讀文字 ${reportReadinessPayload.reportTextSmokeComplete} / ${reportReadinessPayload.reportTextSmokeRequired}`),
      `${label} new home report readiness report-text metric`
    );
    assert.ok(
      state.reportReadinessStatusMeta.includes(`瀏覽器 smoke ${reportReadinessPayload.reportTextSmokeEvidenceComplete} / ${reportReadinessPayload.reportTextSmokeEvidenceRequired}`),
      `${label} new home report readiness runtime metric`
    );
    assert.ok(state.reportReadinessStatusMeta.includes(`成品渲染 ${reportReadinessPayload.renderedDeliveryEvidenceComplete} / ${reportReadinessPayload.renderedDeliveryEvidenceRequired}`), `${label} new home report readiness rendered delivery metric`);
    assert.ok(
      state.reportReadinessStatusMeta.includes(`成品檔案完整性 ${reportReadinessPayload.deliveryFileIntegrityVerified} / ${reportReadinessPayload.deliveryFileIntegrityRequired}`),
      `${label} new home report readiness delivery file integrity metric`
    );
    if (Number.isInteger(reportReadinessPayload.docxPackageIntegrityRequired)) {
      assert.ok(Number.isInteger(reportReadinessPayload.docxPackageIntegrityComplete), `${label} report readiness DOCX package integrity payload is complete`);
      assert.ok(
        state.reportReadinessStatusMeta.includes(`Word 乾淨封裝 ${reportReadinessPayload.docxPackageIntegrityComplete} / ${reportReadinessPayload.docxPackageIntegrityRequired}`),
        `${label} new home report readiness DOCX package integrity metric`,
      );
    }
    if (Number.isInteger(reportReadinessPayload.xlsxPackageIntegrityRequired)) {
      assert.ok(Number.isInteger(reportReadinessPayload.xlsxPackageIntegrityComplete), `${label} report readiness XLSX package integrity payload is complete`);
      assert.ok(
        state.reportReadinessStatusMeta.includes(`Excel 乾淨封裝 ${reportReadinessPayload.xlsxPackageIntegrityComplete} / ${reportReadinessPayload.xlsxPackageIntegrityRequired}`),
        `${label} new home report readiness XLSX package integrity metric`,
      );
    }
    if (Number.isInteger(reportReadinessPayload.xlsxPrintVisualSheetRequired)) {
      assert.ok(Number.isInteger(reportReadinessPayload.xlsxPrintVisualSheetComplete), `${label} report readiness XLSX Office print visual payload is complete`);
      assert.ok(
        state.reportReadinessStatusMeta.includes(`Excel 列印成品 ${reportReadinessPayload.xlsxPrintVisualSheetComplete} / ${reportReadinessPayload.xlsxPrintVisualSheetRequired}`),
        `${label} new home report readiness XLSX Office print visual metric`,
      );
    }
    if (Number.isInteger(reportReadinessPayload.xlsxContentSealRequired)) {
      assert.ok(
        [
          reportReadinessPayload.xlsxContentSealComplete,
          reportReadinessPayload.xlsxApprovalSealRequired,
          reportReadinessPayload.xlsxApprovalSealComplete,
        ].every(Number.isInteger),
        `${label} report readiness XLSX dual seal payload is complete`,
      );
      const xlsxSealComplete = reportReadinessPayload.xlsxContentSealComplete + reportReadinessPayload.xlsxApprovalSealComplete;
      const xlsxSealRequired = reportReadinessPayload.xlsxContentSealRequired + reportReadinessPayload.xlsxApprovalSealRequired;
      assert.ok(
        state.reportReadinessStatusMeta.includes(`Excel 雙封印 ${xlsxSealComplete} / ${xlsxSealRequired}`),
        `${label} new home report readiness XLSX dual seal metric`,
      );
    }
    if (options.expectRcStm || Number.isInteger(reportReadinessPayload.rcStmFormalAttachmentRequired)) {
      assert.ok(
        Number.isInteger(reportReadinessPayload.rcStmFormalAttachmentComplete)
          && Number.isInteger(reportReadinessPayload.rcStmFormalAttachmentRequired),
        `${label} report readiness RC STM supplemental attachment payload is complete`,
      );
      assert.ok(
        state.reportReadinessStatusMeta.includes(`RC STM 正式附件 ${reportReadinessPayload.rcStmFormalAttachmentComplete} / ${reportReadinessPayload.rcStmFormalAttachmentRequired}`),
        `${label} new home report readiness RC STM supplemental attachment metric`,
      );
    }
    assert.ok(state.reportReadinessStatusText.includes('風力 / 地震正式工具') && state.reportReadinessStatusText.includes('局部快算'), `${label} new home report text scope`);
  }
  assert.ok(state.rcBeamMeta.includes('報告邊界'), `${label} new home RC beam exposes report boundary chip`);
  assert.ok(state.rcBeamReadiness.includes('正式計算書') && state.rcBeamReadiness.includes('工程師確認'), `${label} new home RC beam readiness summary`);
  assert.ok(state.legacySteelReadiness.includes('既有案件延續') && state.legacySteelReadiness.includes('新案正式計算附件'), `${label} new home transition steel readiness summary`);
  assert.equal(state.horizontalOverflow, false, `${label} new home horizontal overflow`);
  for (const link of state.requiredLinks) {
    assert.equal(link.exists, true, `${label} new home link exists: ${link.href}`);
  }
  if (state.protocol === 'file:') {
    assert.deepEqual(state.absoluteCardLinks, [], `${label} new home file-mode card links`);
    assert.deepEqual(state.absoluteStatusLinks, [], `${label} new home file-mode status links`);
  } else {
    assert.ok(state.platformStatusText.includes('通過'), `${label} new home platform status loaded`);
    assert.ok(
      state.preflightStatusText.includes(expectedPreflightStatusLabel(preflightStatusPayload)),
      `${label} new home preflight status loaded`
    );
    assert.equal(state.platformStatusText.includes('目前無法讀取'), false, `${label} new home platform status not failed`);
    assert.equal(state.preflightStatusText.includes('目前無法讀取'), false, `${label} new home preflight status not failed`);
    assert.ok(state.platformStatusText.includes('runId '), `${label} new home platform status runId`);
    assert.ok(state.preflightStatusText.includes(expectedPreflightModeLabel(preflightStatusPayload)), `${label} new home preflight mode label`);
    assert.ok(state.preflightStatusText.includes(`runId ${preflightStatusPayload.runId}`), `${label} new home preflight runId`);
    assert.ok(state.preflightStatusText.includes(expectedPreflightEvidenceText(preflightStatusPayload)), `${label} new home preflight evidence note`);
    if (/^[0-9a-f]{40}$/i.test(String(preflightStatusPayload.sourceCommitSha || ''))) {
      assert.ok(state.preflightStatusText.includes(`commit ${preflightStatusPayload.sourceCommitSha.slice(0, 12)}`), `${label} new home preflight source commit`);
    }
    if (preflightStatusPayload.sourceDirty === false) assert.ok(state.preflightStatusText.includes('來源乾淨'), `${label} new home preflight clean source`);
  }
}

function expectedPreflightModeLabel(payload) {
  if (!payload) return '';
  if (payload.quick) return '快速檢查';
  if (payload.forceSlowChecks && payload.forcePlatformAudit && /^[0-9a-f]{40}$/i.test(String(payload.sourceCommitSha || '')) && payload.sourceDirty === false) return '正式放行';
  return '完整檢查';
}

function expectedPreflightEvidenceText(payload) {
  if (!payload) return '';
  if (payload.pass !== true) {
    if (payload.quick) return '快速檢查發現異常，不能作為正式交付證據。';
    return '本輪仍有異常，修正後才可作為正式交付證據。';
  }
  if (payload.quick) return '僅供快速巡查，不作為正式交付證據。';
  if (payload.forceSlowChecks && payload.forcePlatformAudit && /^[0-9a-f]{40}$/i.test(String(payload.sourceCommitSha || '')) && payload.sourceDirty === false) return '已強制平台巡檢與慢測，且來源 commit 可辨識、啟動時工作樹乾淨，可作為正式放行證據。';
  if (payload.forceSlowChecks && payload.forcePlatformAudit) return '來源 commit 或乾淨工作樹證據不足，不能作為正式放行證據。';
  return '正式交付請以完整檢查或正式放行結果為準。';
}

async function assertLegacyDirectPrintBlocked(client, sessionId, legacyTool, label) {
  await setMedia(client, sessionId, 'print');
  try {
    const printState = await evaluate(client, sessionId, `(() => {
      const notice = document.getElementById('legacyDirectPrintNotice');
      const livePage = document.querySelector('.two-col');
      return {
        noticeVisible: !!notice && window.getComputedStyle(notice).display !== 'none',
        noticeText: (notice?.textContent || '').replace(/\\s+/g, ' ').trim(),
        livePageVisible: !!livePage && livePage.getClientRects().length > 0,
      };
    })()`);
    assert.equal(printState.noticeVisible, true, `${label} ${legacyTool.key} direct print shows boundary notice`);
    assert.ok(printState.noticeText.includes('直接列印不提供計算附件'), `${label} ${legacyTool.key} direct print boundary copy`);
    assert.ok(printState.noticeText.includes(legacyTool.reportTitle), `${label} ${legacyTool.key} direct print points to gated output`);
    assert.equal(printState.livePageVisible, false, `${label} ${legacyTool.key} direct print hides live calculation page`);
  } finally {
    await setMedia(client, sessionId, 'screen');
  }
}

function expectedPreflightStatusLabel(payload) {
  return payload && payload.pass === true ? '通過' : '異常';
}

function assertDiagramGeometry(state, tool, label) {
  const checks = tool.diagramChecks || null;
  if (!checks) return;
  assert.equal(state.diagramExists, true, `${label} ${tool.key} diagram exists`);
  assert.ok(state.diagramWidth > 120, `${label} ${tool.key} diagram width`);
  assert.ok(state.diagramHeight > 80, `${label} ${tool.key} diagram height`);
  assert.ok(state.diagramBounds, `${label} ${tool.key} diagram bounds`);
  for (const role of tool.diagramRoleNeedles || []) {
    assert.ok(state.diagramRoles.includes(role), `${label} ${tool.key} diagram role: ${role}`);
    const candidates = (state.roleBoxes || []).filter(item => item.role === role && item.box);
    assert.ok(candidates.length > 0, `${label} ${tool.key} geometry role exists: ${role}`);
    const usable = candidates.find(item => item.box.width > 0.5 && item.box.height > 0.5);
    assert.ok(usable, `${label} ${tool.key} geometry role has non-zero box: ${role}`);
    if (checks.rolesInsideDiagram) {
      const box = usable.box;
      const diagram = state.diagramBounds;
      const tolerance = 3;
      assert.ok(box.left >= diagram.left - tolerance, `${label} ${tool.key} ${role} left inside diagram`);
      assert.ok(box.top >= diagram.top - tolerance, `${label} ${tool.key} ${role} top inside diagram`);
      assert.ok(box.right <= diagram.right + tolerance, `${label} ${tool.key} ${role} right inside diagram`);
      assert.ok(box.bottom <= diagram.bottom + tolerance, `${label} ${tool.key} ${role} bottom inside diagram`);
    }
  }
}

function projectMetaProfileSaveExpression() {
  return `(async () => {
    const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
    const setValues = values => Object.entries(values).forEach(([id, value]) => {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      });
    localStorage.removeItem('toolProjectMetaProfile:latest.v1');
    localStorage.removeItem('toolProjectMetaProfile:library.v1');
    localStorage.removeItem('toolProjectMetaProfile:view.v1');
    setValues({ projName: '跨工具共用案', projNo: 'SHARED-001', projDesigner: '共用設計者' });
    document.querySelector('[data-project-meta-save]')?.click();
    await settle(30);
    setValues({ projName: '跨工具第二案', projNo: 'SHARED-ALT-002', projDesigner: '第二設計者' });
    document.querySelector('[data-project-meta-save]')?.click();
    await settle(30);
    let capturedBlob = null;
    let capturedDownload = '';
    const originalCreateObjectURL = URL.createObjectURL;
    const originalAnchorClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = blob => {
      capturedBlob = blob;
      return 'blob:project-meta-backup-test';
    };
    HTMLAnchorElement.prototype.click = function () {
      capturedDownload = this.download || '';
    };
    try {
      document.querySelector('[data-project-meta-export]')?.click();
      await settle(30);
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      HTMLAnchorElement.prototype.click = originalAnchorClick;
    }
    const exportedBackup = capturedBlob ? JSON.parse(await capturedBlob.text()) : null;
    window.ToolProjectMetaProfile.clearLibrary(localStorage);
    const importInput = document.querySelector('[data-project-meta-import-file]');
    const importButton = document.querySelector('[data-project-meta-import]');
    const importFile = new File([JSON.stringify(exportedBackup)], 'project-header-library.json', { type: 'application/json' });
    const transfer = new DataTransfer();
    transfer.items.add(importFile);
    importInput.files = transfer.files;
    importInput.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(60);
    const importPreview = {
      libraryExists: !!localStorage.getItem('toolProjectMetaProfile:library.v1'),
      latestExists: !!localStorage.getItem('toolProjectMetaProfile:latest.v1'),
      buttonText: importButton?.textContent || '',
      confirming: importButton?.getAttribute('data-project-meta-import-confirming') || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      page: {
        name: document.getElementById('projName')?.value || '',
        no: document.getElementById('projNo')?.value || '',
        designer: document.getElementById('projDesigner')?.value || ''
      }
    };
    importButton?.click();
    await settle(30);
    const importCommitted = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      page: {
        name: document.getElementById('projName')?.value || '',
        no: document.getElementById('projNo')?.value || '',
        designer: document.getElementById('projDesigner')?.value || ''
      }
    };
    const firstId = window.ToolProjectMetaProfile.profileId(
      window.ToolProjectMetaProfile.buildProfile({ projName: '跨工具共用案', projNo: 'SHARED-001', projDesigner: '共用設計者' })
    );
    window.ToolProjectMetaProfile.saveToLibrary(
      window.ToolProjectMetaProfile.buildProfile({ projName: '本機差異案', projNo: 'SHARED-001', projDesigner: '本機設計者' }),
      localStorage
    );
    const conflictTransfer = new DataTransfer();
    conflictTransfer.items.add(importFile);
    importInput.files = conflictTransfer.files;
    importInput.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(60);
    const conflictPanel = document.querySelector('[data-project-meta-import-conflicts]');
    const backupChoice = conflictPanel?.querySelector('input[value="backup"]');
    const conflictPreview = {
      rowCount: conflictPanel?.querySelectorAll('[data-project-meta-import-conflict]')?.length || 0,
      text: conflictPanel?.textContent || '',
      hidden: conflictPanel?.hidden,
      buttonText: importButton?.textContent || '',
      confirming: importButton?.getAttribute('data-project-meta-import-confirming') || '',
      localName: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null')?.profiles?.find(item => item.id === firstId)?.project?.name || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    backupChoice.checked = true;
    backupChoice.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(30);
    const conflictChoice = {
      buttonText: importButton?.textContent || '',
      localName: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null')?.profiles?.find(item => item.id === firstId)?.project?.name || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    importButton?.click();
    await settle(30);
    const conflictCommitted = {
      restoredName: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null')?.profiles?.find(item => item.id === firstId)?.project?.name || '',
      panelHidden: conflictPanel?.hidden,
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    const select = document.querySelector('[data-project-meta-select]');
    const search = document.querySelector('[data-project-meta-search]');
    search.value = '第二設計者';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(30);
    const searchResult = {
      optionCount: select?.disabled ? 0 : (select?.options?.length || 0),
      options: Array.from(select?.options || []).map(option => option.textContent || ''),
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(30);
    const alternateId = window.ToolProjectMetaProfile.profileId(
      window.ToolProjectMetaProfile.buildProfile({ projName: '跨工具第二案', projNo: 'SHARED-ALT-002', projDesigner: '第二設計者' })
    );
    select.value = alternateId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(30);
    document.querySelector('[data-project-meta-archive]')?.click();
    await settle(30);
    const archived = {
      view: JSON.parse(localStorage.getItem('toolProjectMetaProfile:view.v1') || 'null'),
      options: Array.from(select?.options || []).map(option => option.textContent || ''),
      latestNo: JSON.parse(localStorage.getItem('toolProjectMetaProfile:latest.v1') || 'null')?.project?.no || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    const showArchived = document.querySelector('[data-project-meta-show-archived]');
    showArchived.checked = true;
    showArchived.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(30);
    select.value = alternateId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(30);
    const archivedSelected = {
      options: Array.from(select?.options || []).map(option => option.textContent || ''),
      applyDisabled: document.querySelector('[data-project-meta-apply]')?.disabled,
      archiveButtonText: document.querySelector('[data-project-meta-archive]')?.textContent || '',
      latestNo: JSON.parse(localStorage.getItem('toolProjectMetaProfile:latest.v1') || 'null')?.project?.no || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    document.querySelector('[data-project-meta-archive]')?.click();
    await settle(30);
    const restored = {
      view: JSON.parse(localStorage.getItem('toolProjectMetaProfile:view.v1') || 'null'),
      optionCount: select?.options?.length || 0,
      applyDisabled: document.querySelector('[data-project-meta-apply]')?.disabled,
      latestNo: JSON.parse(localStorage.getItem('toolProjectMetaProfile:latest.v1') || 'null')?.project?.no || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    showArchived.checked = false;
    showArchived.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(30);
    select.value = firstId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(30);
    const stored = JSON.parse(localStorage.getItem('toolProjectMetaProfile:latest.v1') || 'null');
    const library = JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null');
    const baselineView = JSON.parse(localStorage.getItem('toolProjectMetaProfile:view.v1') || 'null');
    const baselineOptions = Array.from(select.options).map(option => ({ value: option.value, text: option.textContent || '' }));
    const baselineSelectedValue = select.value;
    const baselinePage = {
      name: document.getElementById('projName')?.value || '',
      no: document.getElementById('projNo')?.value || '',
      designer: document.getElementById('projDesigner')?.value || ''
    };
    const baselineStatus = document.querySelector('[data-project-meta-status]')?.textContent || '';
    const baselineDetail = document.querySelector('[data-project-meta-detail]')?.textContent || '';
    const identityButton = document.querySelector('[data-project-meta-identity-update]');
    const identityPanel = document.querySelector('[data-project-meta-identity-preview]');
    setValues({ projName: '跨工具共用案', projNo: 'SHARED-RENAMED-001', projDesigner: '共用設計者' });
    identityButton?.click();
    await settle(30);
    const renamePreview = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      buttonText: identityButton?.textContent || '',
      confirming: identityButton?.getAttribute('data-project-meta-identity-confirming') || '',
      panelHidden: identityPanel?.hidden,
      panelText: identityPanel?.textContent || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    identityButton?.click();
    await settle(30);
    const renamedId = window.ToolProjectMetaProfile.profileId(
      window.ToolProjectMetaProfile.buildProfile({ projNo: 'SHARED-RENAMED-001' })
    );
    const renameCommitted = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      selectedValue: select.value,
      panelHidden: identityPanel?.hidden,
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    setValues({ projName: '合併採用頁面', projNo: 'SHARED-ALT-002', projDesigner: '合併頁面設計者' });
    identityButton?.click();
    await settle(30);
    const currentChoice = identityPanel?.querySelector('input[value="current"]');
    const mergePreview = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      buttonText: identityButton?.textContent || '',
      panelHidden: identityPanel?.hidden,
      panelText: identityPanel?.textContent || '',
      defaultChoice: identityPanel?.querySelector('input:checked')?.value || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    currentChoice.checked = true;
    currentChoice.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(30);
    const mergeChoice = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      selectedChoice: identityPanel?.querySelector('input:checked')?.value || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      pageNo: document.getElementById('projNo')?.value || ''
    };
    identityButton?.click();
    await settle(30);
    const mergeCommitted = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      selectedValue: select.value,
      panelHidden: identityPanel?.hidden,
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      page: {
        name: document.getElementById('projName')?.value || '',
        no: document.getElementById('projNo')?.value || '',
        designer: document.getElementById('projDesigner')?.value || ''
      }
    };
    localStorage.setItem('toolProjectMetaProfile:library.v1', JSON.stringify(library));
    localStorage.setItem('toolProjectMetaProfile:latest.v1', JSON.stringify(stored));
    localStorage.setItem('toolProjectMetaProfile:view.v1', JSON.stringify(baselineView));
    return {
      hasBar: !!document.querySelector('.project-meta-profile-bar'),
      stored,
      library,
      exportResult: {
        fileName: capturedDownload,
        schema: exportedBackup?.schema || '',
        profileCount: exportedBackup?.profileCount || 0,
        fields: exportedBackup?.boundary?.fields || [],
        includesEngineeringInputs: exportedBackup?.boundary?.includesEngineeringInputs,
        includesApprovalState: exportedBackup?.boundary?.includesApprovalState
      },
      importPreview,
      importCommitted,
      conflictPreview,
      conflictChoice,
      conflictCommitted,
      searchResult,
      archived,
      archivedSelected,
      restored,
      renamePreview,
      renameCommitted: { ...renameCommitted, renamedId },
      mergePreview,
      mergeChoice,
      mergeCommitted,
      options: baselineOptions,
      selectedValue: baselineSelectedValue,
      pageAfterSelection: baselinePage,
      status: baselineStatus,
      detail: baselineDetail,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    };
  })()`;
}

function projectMetaProfileApplyExpression() {
  return `(async () => {
    const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
    const setValue = (id, value) => {
      const field = document.getElementById(id);
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setValue('projName', '目標既有案');
    setValue('projNo', 'TARGET-OLD');
    setValue('projDesigner', '目標既有設計者');
    const engineeringField = document.getElementById('b');
    const engineeringValueBefore = engineeringField?.value || '';
    const applyButton = document.querySelector('[data-project-meta-apply]');
    applyButton?.click();
    await settle(30);
    const conflictAttempt = {
      name: document.getElementById('projName')?.value || '',
      no: document.getElementById('projNo')?.value || '',
      designer: document.getElementById('projDesigner')?.value || '',
      engineeringValue: engineeringField?.value || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      buttonText: applyButton?.textContent || '',
      confirming: applyButton?.getAttribute('data-project-meta-confirming') || ''
    };
    applyButton?.click();
    await settle(30);
    const fullApply = {
      name: document.getElementById('projName')?.value || '',
      no: document.getElementById('projNo')?.value || '',
      designer: document.getElementById('projDesigner')?.value || '',
      engineeringValue: engineeringField?.value || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || ''
    };
    const profileSelect = document.querySelector('[data-project-meta-select]');
    const alternateOption = Array.from(profileSelect?.options || []).find(option => (option.textContent || '').includes('SHARED-ALT-002'));
    profileSelect.value = alternateOption?.value || '';
    profileSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(30);
    const selectedOnly = {
      name: document.getElementById('projName')?.value || '',
      no: document.getElementById('projNo')?.value || '',
      designer: document.getElementById('projDesigner')?.value || '',
      selectedValue: profileSelect.value,
      latestNo: JSON.parse(localStorage.getItem('toolProjectMetaProfile:latest.v1') || 'null')?.project?.no || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || ''
    };
    applyButton?.click();
    await settle(30);
    applyButton?.click();
    await settle(30);
    const alternateApply = {
      name: document.getElementById('projName')?.value || '',
      no: document.getElementById('projNo')?.value || '',
      designer: document.getElementById('projDesigner')?.value || '',
      engineeringValue: engineeringField?.value || ''
    };
    document.querySelector('[data-project-meta-clear]')?.click();
    await settle(30);
    const deletePreview = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      optionCount: profileSelect?.options?.length || 0,
      buttonText: document.querySelector('[data-project-meta-clear]')?.textContent || '',
      confirming: document.querySelector('[data-project-meta-clear]')?.getAttribute('data-project-meta-delete-confirming') || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      no: document.getElementById('projNo')?.value || ''
    };
    const deleteSearch = document.querySelector('[data-project-meta-search]');
    deleteSearch.value = 'SHARED-ALT-002';
    deleteSearch.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(30);
    const deleteInvalidated = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      buttonText: document.querySelector('[data-project-meta-clear]')?.textContent || '',
      confirming: document.querySelector('[data-project-meta-clear]')?.getAttribute('data-project-meta-delete-confirming') || '',
      no: document.getElementById('projNo')?.value || ''
    };
    deleteSearch.value = '';
    deleteSearch.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(30);
    document.querySelector('[data-project-meta-clear]')?.click();
    await settle(30);
    document.querySelector('[data-project-meta-clear]')?.click();
    await settle(30);
    const deleteSelected = {
      library: JSON.parse(localStorage.getItem('toolProjectMetaProfile:library.v1') || 'null'),
      optionCount: profileSelect?.options?.length || 0,
      name: document.getElementById('projName')?.value || '',
      no: document.getElementById('projNo')?.value || '',
      designer: document.getElementById('projDesigner')?.value || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || ''
    };
    setValue('projName', '跨工具共用案');
    setValue('projNo', 'ORIGINAL-003');
    setValue('projDesigner', '共用設計者');
    applyButton?.click();
    await settle(30);
    setValue('projNo', 'USER-EDITED-003');
    applyButton?.click();
    await settle(30);
    const staleConfirmation = {
      no: document.getElementById('projNo')?.value || '',
      status: document.querySelector('[data-project-meta-status]')?.textContent || '',
      buttonText: applyButton?.textContent || ''
    };
    setValue('projName', '');
    setValue('projNo', 'PARTIAL-002');
    setValue('projDesigner', '');
    document.querySelector('[data-project-meta-save]')?.click();
    await settle(30);
    setValue('projName', '應保留案名');
    setValue('projNo', '');
    setValue('projDesigner', '應保留設計者');
    applyButton?.click();
    await settle(30);
    return {
      hasBar: !!document.querySelector('.project-meta-profile-bar'),
      conflictAttempt,
      fullApply,
      selectedOnly,
      alternateApply,
      deletePreview,
      deleteInvalidated,
      deleteSelected,
      staleConfirmation,
      engineeringValueBefore,
      partialApply: {
        name: document.getElementById('projName')?.value || '',
        no: document.getElementById('projNo')?.value || '',
        designer: document.getElementById('projDesigner')?.value || ''
      },
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    };
  })()`;
}

function assertToolState(state, tool, label) {
  const missingProjectMetaPattern = /計畫名稱 \/ 編號 \/ (?:設計人|整理人)尚未完整，附件識別不足/;
  assert.equal(state.title, tool.title.replace('<title>', '').replace('</title>', ''), `${label} ${tool.key} title`);
  assert.ok(state.hasLabel, `${label} ${tool.key} label`);
  assert.ok(state.hasCalcButton, `${label} ${tool.key} calc button`);
  assert.ok(state.hasJsonButton, `${label} ${tool.key} JSON button`);
  assert.ok(state.hasMetricGrid, `${label} ${tool.key} metric grid`);
  assert.ok(state.hasCheckList, `${label} ${tool.key} check list`);
  assert.ok(state.hasExportScript, `${label} ${tool.key} export script`);
  assert.equal(state.hasPublicMetadataScript, true, `${label} ${tool.key} public metadata script`);
  assert.equal(state.publicVersion, tool.pageVersion, `${label} ${tool.key} canonical public version`);
  assert.match(state.calculationEngine, /^0\.\d+\.0$/, `${label} ${tool.key} calculation engine version`);
  assert.ok(state.hasDocumentStateScript, `${label} ${tool.key} document-state script`);
  assert.ok(state.hasCoreScript, `${label} ${tool.key} core script`);
  assert.equal(state.hasPageOnlyReadiness, true, `${label} ${tool.key} page-only readiness exists`);
  assert.ok(state.pageOnlyReadinessText.includes('優先閱讀'), `${label} ${tool.key} page-only readiness priority`, state.pageOnlyReadinessText);
  assert.ok(state.pageOnlyReadinessText.includes('不會寫入計算書或列印 PDF'), `${label} ${tool.key} page-only readiness boundary`, state.pageOnlyReadinessText);
  assert.equal(state.pageOnlyReadinessText.includes('[object Event]'), false, `${label} ${tool.key} page-only readiness should not stringify DOM events: ${state.pageOnlyReadinessText}`);
  assert.equal(
    missingProjectMetaPattern.test(state.placeholderProjectMetaReadinessText),
    false,
    `${label} ${tool.key} optional project metadata must not lower attachment readiness: ${state.placeholderProjectMetaReadinessText}`
  );
  assert.equal(
    missingProjectMetaPattern.test(state.pageOnlyReadinessText),
    false,
    `${label} ${tool.key} completed project metadata also remains free of readiness warnings: ${state.pageOnlyReadinessText}`
  );
  assert.match(state.coreVersion, /^Core v0\.\d+\.0$/, `${label} ${tool.key} core version`);
  if (tool.jsonRoundTrip === true) {
    assert.equal(state.hasJsonImportButton, true, `${label} ${tool.key} JSON import button`);
    assert.equal(state.hasJsonFileInput, true, `${label} ${tool.key} JSON file input`);
  }
  if (tool.key === 'equipment-load') {
    assert.ok(state.jsonStatus.includes('JSON'), `${label} ${tool.key} JSON status`);
    assert.ok(state.checkText.includes('混凝土承壓'), `${label} ${tool.key} concrete bearing check`);
    assert.ok(state.checkText.includes('穿孔剪力'), `${label} ${tool.key} punching shear check`);
    assert.ok(state.checkText.includes('鋼板分散'), `${label} ${tool.key} steel plate check`);
  }
  if (tool.key === 'earth-pressure') {
    assert.equal(state.hasWallTypeOutputBody, true, `${label} ${tool.key} wall type output body`);
    assert.ok(state.wallTypeOutputText.includes('懸臂式工作輸出'), `${label} ${tool.key} cantilever output`);
    assert.ok(state.wallTypeOutputText.includes('整體穩定'), `${label} ${tool.key} wall type output groups`);
    assert.equal(state.hasDiagramBody, true, `${label} ${tool.key} diagram body`);
    assert.equal(state.diagramSvgCount, 1, `${label} ${tool.key} pressure diagram svg`);
    assert.ok(state.diagramText.includes('土壓與穩定示意'), `${label} ${tool.key} diagram title`);
    assert.ok(state.diagramText.includes('基底反力示意'), `${label} ${tool.key} base reaction diagram`);
    assert.ok(state.diagramText.includes('圖例'), `${label} ${tool.key} diagram legend`);
    assert.ok(state.diagramText.includes('趾版 toe'), `${label} ${tool.key} cantilever toe label`);
  }
  assertDiagramGeometry(state, tool, label);
  assert.ok(state.banner && state.banner !== '尚未計算', `${label} ${tool.key} initial calculation banner`);
  assert.ok(state.metricText.length > 20, `${label} ${tool.key} initial metrics`);
  assert.ok(state.checkText.length > 20, `${label} ${tool.key} initial checks`);
  assert.equal(state.horizontalOverflow, false, `${label} ${tool.key} horizontal overflow`);
}

function assertJsonExportState(state, tool, label) {
  const serializedPayload = JSON.stringify(state.payload || {});
  assert.equal(state.projectMetaState, 'complete', `${label} ${tool.key} JSON project state`);
  assert.equal(state.downloadCount, 1, `${label} ${tool.key} JSON click count`);
  assert.equal(state.blobCount, 1, `${label} ${tool.key} JSON blob count`);
  assert.deepEqual(state.revoked, ['blob:local-quick-smoke-0'], `${label} ${tool.key} JSON revoke`);
  assert.match(state.downloads[0].download, new RegExp(`^${tool.key}-\\d{4}-\\d{2}-\\d{2}\\.json$`), `${label} ${tool.key} JSON filename`);
  assert.equal(state.downloads[0].href, 'blob:local-quick-smoke-0', `${label} ${tool.key} JSON href`);
  assert.equal(state.downloads[0].attached, true, `${label} ${tool.key} JSON anchor attached`);
  assert.ok(state.blobTextLength > 500, `${label} ${tool.key} JSON payload length`);
  assert.ok(state.payload, `${label} ${tool.key} JSON payload`);
  assert.equal(state.payload.tool.id, tool.key, `${label} ${tool.key} payload tool id`);
  assert.equal(state.payload.tool.name, tool.label, `${label} ${tool.key} payload tool name`);
  assert.equal(state.payload.tool.pageVersion, tool.pageVersion, `${label} ${tool.key} payload page version`);
  assert.match(state.payload.tool.calculationEngine, /^0\.\d+\.0$/, `${label} ${tool.key} payload calculation engine`);
  assert.equal(typeof state.payload.generatedAt, 'string', `${label} ${tool.key} payload generatedAt`);
  assert.equal(state.payload.project.name, '局部工具驗證案', `${label} ${tool.key} payload project name`);
  assert.equal(state.payload.project.no, 'LOCAL-VERIFY-001', `${label} ${tool.key} payload project no`);
  assert.equal(state.payload.project.designer, 'Codex QA', `${label} ${tool.key} payload project designer`);
  assert.match(state.payload.result.resultSchemaVersion, /\.result\.v0\.\d+$/, `${label} ${tool.key} payload result schema`);
  assert.equal(state.payload.result.provenance.core, tool.coreGlobal, `${label} ${tool.key} payload provenance core`);
  assert.ok(Array.isArray(state.payload.result.checks), `${label} ${tool.key} payload checks`);
  assert.ok(state.payload.result.checks.length >= 3, `${label} ${tool.key} payload checks count`);
  assert.ok(Array.isArray(state.payload.result.summary.primaryMetrics), `${label} ${tool.key} payload metrics`);
  assert.ok(state.payload.result.summary.primaryMetrics.length >= 3, `${label} ${tool.key} payload metrics count`);
  [
    '產報前檢查',
    '優先閱讀',
    '頁面輔助',
    '公司內部整理計算附件',
    '不會寫入計算書或列印 PDF'
  ].forEach(needle => {
    assert.equal(serializedPayload.includes(needle), false, `${label} ${tool.key} JSON excludes page-only readiness ${needle}`);
  });
  if (tool.key === 'equipment-load') {
    assert.equal(state.payload.input.equipmentWeight, 12, `${label} ${tool.key} payload input`);
  }
  if (tool.key === 'foundation-local') {
    assert.equal(state.payload.input.B, 2.5, `${label} ${tool.key} payload input B`);
    assert.equal(state.payload.input.P, 80, `${label} ${tool.key} payload input P`);
  }
  if (tool.key === 'earth-pressure') {
    assert.equal(state.payload.result.wallType, 'cantilever', `${label} ${tool.key} payload wall type`);
    assert.equal(state.payload.result.wallTypeOutput.headline, '懸臂式工作輸出', `${label} ${tool.key} payload wall output`);
  }
  if (tool.key === 'floor-slab-westergaard') {
    assert.equal(state.payload.input.slabThicknessMm, 180, `${label} ${tool.key} payload slab thickness`);
    assert.equal(state.payload.input.subgradeModulusMNm3, 50, `${label} ${tool.key} payload subgrade modulus`);
    assert.equal(state.payload.input.loadGroups.length, 1, `${label} ${tool.key} payload load groups`);
  }
  if (tool.key === 'rc-column-cover-deviation') {
    assert.equal(state.payload.schema, 'rc-column-cover-deviation.case.v1', `${label} ${tool.key} payload case schema`);
    assert.equal(state.payload.tool.version, tool.pageVersion, `${label} ${tool.key} payload replay version`);
    assert.match(state.payload.calculationFingerprint, /^CF-[0-9A-F]{16}$/, `${label} ${tool.key} payload calculation fingerprint`);
    assert.equal(state.payload.input.sectionWidthMm, 500, `${label} ${tool.key} payload section width`);
    assert.equal(state.payload.input.measurementMode, 'bar-center', `${label} ${tool.key} payload measurement mode`);
    assert.equal(state.payload.result.barLayout.totalBars, 12, `${label} ${tool.key} corner bars are counted once`);
    assert.equal(state.payload.result.calculationPolicy.enhancedExistingStructurePhiApplied, false, `${label} ${tool.key} keeps general chapter 21 phi`);
  }
  if (tool.key === 'cable-tension-frequency') {
    assert.equal(state.payload.schema, 'cable-tension-frequency.case.v1', `${label} ${tool.key} payload case schema`);
    assert.equal(state.payload.tool.version, tool.pageVersion, `${label} ${tool.key} payload replay version`);
    assert.equal(state.payload.tool.calculationEngine, '0.1.0', `${label} ${tool.key} payload calculation engine`);
    assert.match(state.payload.calculationFingerprint, /^CF-[0-9A-F]{16}$/, `${label} ${tool.key} payload calculation fingerprint`);
    assert.equal(state.payload.input.effectiveLengthBasis, '現場量測紀錄 CT-E2E-01：兩端有效振動固定點間距', `${label} ${tool.key} payload effective-length basis`);
    assert.equal(state.payload.input.massBasis, '製造商型錄 CT-E2E-01：含護套整體單位長質量', `${label} ${tool.key} payload mass basis`);
    assert.equal(state.payload.input.frequencyBasis, '現場量測計畫 CT-E2E-01：FFT 與振型節點辨識紀錄', `${label} ${tool.key} payload frequency basis`);
    assert.equal(state.payload.input.harmonicTolerancePct, 3, `${label} ${tool.key} payload harmonic tolerance`);
    assert.equal(state.payload.input.harmonicToleranceBasis, '量測計畫 CT-E2E-01：諧波偏差容許值 3%', `${label} ${tool.key} payload harmonic tolerance basis`);
    assert.equal(state.payload.input.targetTensionKn, 120, `${label} ${tool.key} payload target tension`);
    assert.equal(state.payload.input.targetTolerancePct, 2, `${label} ${tool.key} payload target tolerance`);
    assert.equal(state.payload.input.targetTensionBasis, '張拉計畫 CT-E2E-01：目標索力 120 kN 與容許差 2%', `${label} ${tool.key} payload target basis`);
    assert.equal(state.payload.result.overallOk, true, `${label} ${tool.key} traceable target case is ready`);
    assert.equal(state.payload.result.target.tolerancePct, 2, `${label} ${tool.key} result target tolerance`);
    assert.ok(Math.abs(state.payload.result.target.lowerKn - 117.6) <= 1e-9, `${label} ${tool.key} result target lower bound`);
    assert.ok(Math.abs(state.payload.result.target.upperKn - 122.4) <= 1e-9, `${label} ${tool.key} result target upper bound`);
    assert.equal(state.payload.result.target.passed, true, `${label} ${tool.key} result target branch passes`);
  }
  if (tool.key === 'concrete-strength-ndt') {
    assert.equal(state.payload.schema, 'concrete-strength-ndt.case.v1', `${label} NDT payload case schema`);
    assert.equal(state.payload.tool.version, tool.pageVersion, `${label} NDT payload replay version`);
    assert.equal(state.payload.tool.calculationEngine, '0.1.0', `${label} NDT payload calculation engine`);
    assert.match(state.payload.calculationFingerprint, /^CF-[0-9A-F]{16}$/, `${label} NDT payload calculation fingerprint`);
    assert.equal(state.payload.result.state, 'internal-review-only', `${label} NDT result remains assist`);
    assert.equal(state.payload.result.overallOk, true, `${label} NDT example data calculate successfully`);
    assert.equal(state.payload.result.formalAttachmentEligible, false, `${label} NDT never qualifies as a formal attachment`);
    assert.ok(['rebound','ultrasonic','core'].every(key => Array.isArray(state.payload.input[key])), `${label} NDT exports all method inputs`);
    assert.equal(state.payload.input.ultrasonic.length, 3, `${label} NDT exports method-zone inputs`);
    assert.equal(state.payload.input.project.number, state.payload.project.no, `${label} NDT keeps project identity aligned with the case header`);
    assert.equal(typeof state.payload.input.project.instrumentModel, 'string', `${label} NDT records the instrument applicability field`);
    assert.ok(state.payload.result.summary.primaryMetrics.some(item => item.key === 'ultrasonic-mean'), `${label} NDT has real primary metrics`);
    assert.ok(state.payload.result.assumptions.some(item => item.assumed === true), `${label} NDT carries pending assumptions`);
  }
}

function cableTensionReadyTargetExpression() {
  return `(() => {
    const setValue = (id, value) => {
      const node = document.getElementById(id);
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setValue('effectiveLengthBasis', '現場量測紀錄 CT-E2E-01：兩端有效振動固定點間距');
    setValue('massBasis', '製造商型錄 CT-E2E-01：含護套整體單位長質量');
    setValue('frequencyBasis', '現場量測計畫 CT-E2E-01：FFT 與振型節點辨識紀錄');
    setValue('harmonicToleranceBasis', '量測計畫 CT-E2E-01：諧波偏差容許值 3%');
    setValue('targetTensionKn', '120');
    setValue('targetTolerancePct', '2');
    setValue('targetTensionBasis', '張拉計畫 CT-E2E-01：目標索力 120 kN 與容許差 2%');
    const confirmation = document.getElementById('assumptionConfirmed');
    confirmation.checked = true;
    confirmation.dispatchEvent(new Event('input', { bubbles: true }));
    confirmation.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('btnCalc').click();
    return {
      readiness: document.getElementById('cableTensionReportReadiness')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      checks: document.getElementById('checkList')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      banner: document.getElementById('bannerStatus')?.textContent || '',
      metrics: document.getElementById('metricGrid')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      level: window.ToolReportUI?.getPageReportReadinessLevel(document) || ''
    };
  })()`;
}

function columnCoverRejectedJsonImportExpression(payload, mutation, currentState = 'valid') {
  return `(async () => {
    const rejected = ${JSON.stringify(payload)};
    const mutation = ${JSON.stringify(mutation)};
    const currentState = ${JSON.stringify(currentState)};
    if (mutation === 'version') rejected.tool.version = 'V9.9';
    if (mutation === 'fingerprint') rejected.calculationFingerprint = 'CF-0000000000000000';
    if (mutation === 'engine') rejected.tool.calculationEngine = '9.9.9';
    if (mutation === 'engine-missing') delete rejected.tool.calculationEngine;
    if (mutation === 'identity-missing') { delete rejected.schema; delete rejected.tool; }
    if (mutation === 'input-tamper') rejected.input.sectionWidthMm = Number(rejected.input.sectionWidthMm) + 20;
    document.getElementById('sectionWidthMm').value = currentState === 'invalid' ? '' : '777';
    document.getElementById('measuredTopMm').value = currentState === 'invalid' ? '' : '177';
    document.getElementById('projName').value = currentState === 'invalid' ? '  拒絕前保留案  ' : '拒絕前保留案';
    document.getElementById('jsonStatus').textContent = '等待拒絕測試';
    const fileInput = document.getElementById('jsonFile');
    const file = new File([JSON.stringify(rejected)], 'rc-column-cover-deviation-rejected.json', { type: 'application/json' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    const started = Date.now();
    while (Date.now() - started < 1500 && !(document.getElementById('jsonStatus')?.textContent || '').includes('讀取失敗')) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return {
      sectionWidthMm: document.getElementById('sectionWidthMm').value,
      measuredTopMm: document.getElementById('measuredTopMm').value,
      projectName: document.getElementById('projName').value,
      jsonStatus: document.getElementById('jsonStatus')?.textContent || ''
    };
  })()`;
}

function cableTensionRejectedJsonImportExpression(payload, mutation, currentState = 'valid') {
  return `(async () => {
    const rejected = ${JSON.stringify(payload)};
    const mutation = ${JSON.stringify(mutation)};
    const currentState = ${JSON.stringify(currentState)};
    if (mutation === 'version') rejected.tool.version = 'V9.9';
    if (mutation === 'fingerprint') rejected.calculationFingerprint = 'CF-0000000000000000';
    if (mutation === 'engine') rejected.tool.calculationEngine = '9.9.9';
    if (mutation === 'engine-missing') delete rejected.tool.calculationEngine;
    if (mutation === 'identity-missing') { delete rejected.schema; delete rejected.tool; }
    if (mutation === 'input-tamper') rejected.input.effectiveLengthM = Number(rejected.input.effectiveLengthM) + 1;
    if (mutation === 'input-boolean') rejected.input.effectiveLengthM = true;
    if (mutation === 'input-object') rejected.input.massPerLengthKgM = {};
    if (mutation === 'mode-noninteger') rejected.input.measurements[0].mode = 1.5;
    document.getElementById('effectiveLengthM').value = currentState === 'invalid' ? '' : '77';
    document.getElementById('massPerLengthKgM').value = currentState === 'invalid' ? '' : '17';
    document.getElementById('projName').value = currentState === 'invalid' ? '  鋼索拒絕前保留案  ' : '鋼索拒絕前保留案';
    document.getElementById('jsonStatus').textContent = '等待拒絕測試';
    const fileInput = document.getElementById('jsonFile');
    const file = new File([JSON.stringify(rejected)], 'cable-tension-frequency-rejected.json', { type: 'application/json' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    const started = Date.now();
    while (Date.now() - started < 1500 && !(document.getElementById('jsonStatus')?.textContent || '').includes('讀取失敗')) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return {
      effectiveLengthM: document.getElementById('effectiveLengthM').value,
      massPerLengthKgM: document.getElementById('massPerLengthKgM').value,
      firstMode: document.querySelector('.measurement-row [data-field="mode"]')?.value || '',
      projectName: document.getElementById('projName').value,
      jsonStatus: document.getElementById('jsonStatus')?.textContent || ''
    };
  })()`;
}

function assertPlaceholderJsonExportState(state, tool, label) {
  const serializedPayload = JSON.stringify(state.payload || {});
  assert.equal(state.projectMetaState, 'placeholder', `${label} ${tool.key} placeholder JSON project state`);
  assert.equal(state.downloadCount, 1, `${label} ${tool.key} placeholder JSON click count`);
  assert.equal(state.blobCount, 1, `${label} ${tool.key} placeholder JSON blob count`);
  assert.ok(state.payload, `${label} ${tool.key} placeholder JSON payload`);
  assert.equal(state.payload.project.name, '', `${label} ${tool.key} placeholder JSON project name`);
  assert.equal(state.payload.project.no, '', `${label} ${tool.key} blank JSON project no remains optional`);
  assert.equal(state.payload.project.designer, '', `${label} ${tool.key} blank JSON designer remains optional`);
  assert.equal(serializedPayload.includes('未填'), false, `${label} ${tool.key} placeholder JSON excludes raw placeholder metadata`);
  [
    '產報前檢查',
    '優先閱讀',
    '頁面輔助',
    '公司內部整理計算附件',
    '不會寫入計算書或列印 PDF'
  ].forEach(needle => {
    assert.equal(serializedPayload.includes(needle), false, `${label} ${tool.key} placeholder JSON excludes page-only readiness ${needle}`);
  });
}

function assertEquipmentJsonImportState(state, label) {
  assert.equal(state.equipmentWeight, '12', `${label} equipment import weight`);
  assert.equal(state.fluidWeight, '2', `${label} equipment import fluid weight`);
  assert.equal(state.projectName, '回讀測試案', `${label} equipment import project`);
  assert.ok(state.jsonStatus.includes('已讀取 JSON'), `${label} equipment import status`);
  assert.ok(state.banner && state.banner !== '尚未計算', `${label} equipment import recalculates`);
}

function assertNdtJsonImportState(state, label) {
  assert.equal(state.tool, 'concrete-strength-ndt', `${label} NDT import target`);
  assert.equal(state.entryMode, 'distance-time', `${label} NDT imports a distance/time UPV row`);
  assert.equal(state.distanceMm, '300', `${label} NDT round-trips pulse path length`);
  assert.equal(state.timeMicroseconds, '75', `${label} NDT round-trips pulse travel time`);
  assert.equal(state.projectName, '回讀測試案', `${label} NDT restores the report header`);
  assert.ok(state.jsonStatus.includes('已重現計算指紋'), `${label} NDT validates calculation replay`);
  assert.ok(state.banner.includes('待確認') && state.banner.includes('本機設定'), `${label} NDT replay preserves the pending-confirmation banner`);
  assert.ok(state.confirmationStatus.includes('案例 JSON 不會改變此狀態'), `${label} NDT case JSON cannot change confirmation status`);
  assert.ok(state.readiness.includes('assist'), `${label} NDT remains assist after replay`);
  assert.equal(state.formalAttachmentEligible, false, `${label} NDT replay remains ineligible for formal attachment`);
  assert.ok(state.primaryMetrics.some(item => item.key === 'ultrasonic-mean'), `${label} NDT replay recalculates method metrics`);
}

function assertNdtRejectedImportState(state, label, mutation) {
  assert.equal(state.projectName, 'NDT 拒絕前保留案', `${label} NDT ${mutation} preserves the pre-import project`);
  assert.equal(state.entryMode, 'distance-time', `${label} NDT ${mutation} preserves entry mode`);
  assert.equal(state.distanceMm, '432', `${label} NDT ${mutation} rolls back path length`);
  assert.equal(state.timeMicroseconds, '81', `${label} NDT ${mutation} rolls back travel time`);
  assert.ok(state.jsonStatus.includes('失敗') || state.banner.includes('拒絕載入'), `${label} NDT ${mutation} is rejected`);
}

function assertFoundationJsonImportState(state, label) {
  assert.equal(state.B, '2.5', `${label} foundation import B`);
  assert.equal(state.L, '3', `${label} foundation import L`);
  assert.equal(state.P, '80', `${label} foundation import service load`);
  assert.equal(state.projectName, '回讀測試案', `${label} foundation import project`);
  assert.ok(state.banner.includes('已讀取 JSON'), `${label} foundation import banner`);
  assert.ok(state.metricText.includes('Ptotal'), `${label} foundation import recalculates metrics`);
  assert.ok(state.checkText.includes('容許地耐力'), `${label} foundation import recalculates checks`);
}

function assertEarthJsonImportState(state, label) {
  assert.equal(state.H, '2.5', `${label} earth import height`);
  assert.equal(state.surcharge, '1', `${label} earth import surcharge`);
  assert.equal(state.wallType, 'cantilever', `${label} earth import wall type`);
  assert.equal(state.projectName, '回讀測試案', `${label} earth import project`);
  assert.ok(state.banner.includes('已讀取 JSON'), `${label} earth import banner`);
  assert.ok(state.metricText.includes('側向合力'), `${label} earth import recalculates metrics`);
  assert.ok(state.wallTypeOutput.includes('懸臂式工作輸出'), `${label} earth import wall output`);
  assert.ok(state.diagramText.includes('懸臂式擋土牆'), `${label} earth import diagram`);
}

function assertFloorSlabJsonImportState(state, label) {
  assert.equal(state.slabThicknessMm, '180', `${label} floor slab import thickness`);
  assert.equal(state.subgradeModulusMNm3, '50', `${label} floor slab import subgrade modulus`);
  assert.equal(state.projectName, '回讀測試案', `${label} floor slab import project`);
  assert.ok(state.banner && state.banner !== '尚未計算', `${label} floor slab import recalculates`);
  assert.ok(state.metricText.includes('相對勁度半徑'), `${label} floor slab import metrics`);
  assert.ok(state.checkText.includes('Westergaard 閉式解適用性'), `${label} floor slab import checks`);
}

function assertColumnCoverJsonImportState(state, label) {
  assert.equal(state.sectionWidthMm, '500', `${label} column cover import section width`);
  assert.equal(state.measuredTopMm, '80', `${label} column cover import measured top center`);
  assert.equal(state.measurementMode, 'bar-center', `${label} column cover import measurement mode`);
  assert.equal(state.projectName, '回讀測試案', `${label} column cover import project`);
  assert.ok(state.jsonStatus.includes('已讀取 JSON') && state.jsonStatus.includes('已重現計算指紋'), `${label} column cover import validates replay fingerprint`);
  assert.ok(state.banner && state.banner !== '尚未計算', `${label} column cover import recalculates`);
  assert.ok(state.metricText.includes('最小容量保留比'), `${label} column cover import metrics`);
  assert.ok(state.checkText.includes('尺寸、材料、鋼筋位置與需求來源'), `${label} column cover import checks`);
}

function assertCableTensionJsonImportState(state, label) {
  assert.equal(state.effectiveLengthM, '12', `${label} cable tension import effective length`);
  assert.equal(state.massPerLengthKgM, '4.8', `${label} cable tension import mass per length`);
  assert.equal(state.effectiveLengthBasis, '現場量測紀錄 CT-E2E-01：兩端有效振動固定點間距', `${label} cable tension import effective-length basis`);
  assert.equal(state.massBasis, '製造商型錄 CT-E2E-01：含護套整體單位長質量', `${label} cable tension import mass basis`);
  assert.equal(state.frequencyBasis, '現場量測計畫 CT-E2E-01：FFT 與振型節點辨識紀錄', `${label} cable tension import frequency basis`);
  assert.equal(state.harmonicToleranceBasis, '量測計畫 CT-E2E-01：諧波偏差容許值 3%', `${label} cable tension import harmonic tolerance basis`);
  assert.equal(state.targetTensionKn, '120', `${label} cable tension import target tension`);
  assert.equal(state.targetTolerancePct, '2', `${label} cable tension import target tolerance`);
  assert.equal(state.targetTensionBasis, '張拉計畫 CT-E2E-01：目標索力 120 kN 與容許差 2%', `${label} cable tension import target basis`);
  assert.equal(state.projectName, '回讀測試案', `${label} cable tension import project`);
  assert.ok(state.jsonStatus.includes('已讀取 JSON') && state.jsonStatus.includes('已重現計算指紋'), `${label} cable tension import validates replay fingerprint`);
  assert.ok(state.banner && state.banner !== '尚未計算', `${label} cable tension import recalculates`);
  assert.ok(state.metricText.includes('反算索力'), `${label} cable tension import metrics`);
  assert.ok(state.checkText.includes('諧波一致性'), `${label} cable tension import checks`);
  assert.ok(state.checkText.includes('目標索力差異') && state.checkText.includes('通過'), `${label} cable tension import target check passes`);
}

function assertReportContentState(state, tool, label, mode = 'detailed') {
  assert.ok(state.htmlLength > 1500, `${label} ${tool.key} report HTML length`);
  const traceText = reportHtmlText(state.html);
  assert.ok(traceText.includes(`工具版本：${tool.pageVersion}`), `${label} ${tool.key} report uses canonical public version: ${traceText.slice(0, 420)}`);
  assert.match(traceText, /計算引擎：0\.\d+\.0/, `${label} ${tool.key} report separates calculation engine version`);
  const requiredNeedles = [
    tool.label,
    '計算書',
    '產出工具',
    '工具版本',
    '計算引擎',
    '輸出時間',
    '計算指紋',
    '檢核結論',
  ];
  const removedFromLocalReport = ['工具與責任邊界', '適用範圍', '不適用範圍', '計算核心', '輸入格式'];
  requiredNeedles.push(...(tool.reportNeedles || []));
  if (tool.key === 'concrete-strength-ndt') {
    requiredNeedles.push(
      '混凝土強度非破壞檢測推估', '回彈法', '超音波法', '鑽心法',
      '現場等值強度', '樣本 SD', 'CoV', '特徵強度指標',
      '數值彙整，非獨立試體母體', '預設值為假設，需技師確認', '內部審閱 assist',
      '回彈相對差異', '超音波相對差異', '平均 ≥ 設計強度'
    );
    if (mode === 'detailed') requiredNeedles.push('回彈原始讀值', '角度修正 ΔR', '曲線係數', '鑽心修正因素', '含水狀態', '取樣方向', '鑽取損傷');
  } else if (mode === 'summary') {
    requiredNeedles.push('控制結果', '計算示意圖');
    assert.equal(state.html.includes('<h2>計算內容</h2>'), false, `${label} ${tool.key} summary report excludes 計算內容章節`);
    removedFromLocalReport.forEach(needle => {
      assert.equal(state.html.includes(needle), false, `${label} ${tool.key} summary report removes ${needle}`);
    });
  } else if (tool.key === 'foundation-local') {
    // 已正式化：兩段式計算書（預設詳算式）含計算內容與示意圖，不再以「初估」標示
    requiredNeedles.push('計算內容', '計算示意圖', '載重情況');
    removedFromLocalReport.forEach(needle => {
      assert.equal(state.html.includes(needle), false, `${label} ${tool.key} report removes ${needle}`);
    });
  } else if (tool.key === 'earth-pressure') {
    // 已正式化：兩段式計算書（預設詳算式）含計算內容、Rankine 公式、示意圖與牆型工作輸出
    requiredNeedles.push('計算內容', '計算示意圖', 'Rankine', '牆型工作輸出');
    removedFromLocalReport.forEach(needle => {
      assert.equal(state.html.includes(needle), false, `${label} ${tool.key} report removes ${needle}`);
    });
  } else if (tool.key === 'equipment-load') {
    // 已正式化：兩段式計算書（預設詳算式）含計算內容與示意圖
    requiredNeedles.push('計算內容', '計算示意圖', '支承反力');
    removedFromLocalReport.forEach(needle => {
      assert.equal(state.html.includes(needle), false, `${label} ${tool.key} report removes ${needle}`);
    });
  } else if (tool.key === 'floor-slab-westergaard') {
    requiredNeedles.push('計算內容', '計算示意圖', 'Westergaard 一般化載重應力');
    removedFromLocalReport.forEach(needle => {
      assert.equal(state.html.includes(needle), false, `${label} ${tool.key} report removes ${needle}`);
    });
  } else if (tool.key === 'cable-tension-frequency') {
    requiredNeedles.push('計算內容', '計算示意圖', '理想張緊弦', '諧波偏差門檻', '專案指定依據', '逐項檢核與失敗原因');
    removedFromLocalReport.forEach(needle => {
      assert.equal(state.html.includes(needle), false, `${label} ${tool.key} report removes ${needle}`);
    });
  } else {
    requiredNeedles.push('初估', '計算核心', '輸入格式', '計算指紋', '適用範圍', '不適用範圍');
  }
  if (tool.key === 'cable-tension-frequency') {
    requiredNeedles.push(
      '容許差 ±2.00%',
      '上下限 117.600–122.400 kN',
      '張拉計畫 CT-E2E-01：目標索力 120 kN 與容許差 2%'
    );
  }
  requiredNeedles.forEach(needle => {
    assert.ok(state.html.includes(needle), `${label} ${tool.key} report includes ${needle}`);
  });
  const visibleText = reportHtmlText(state.html);
  assert.ok(
    visibleText.length >= (mode === 'summary' ? 320 : 520),
    `${label} ${tool.key} visible report text is substantial: chars=${visibleText.length}`
  );
  requiredNeedles.forEach(needle => {
    if (needle === '計算指紋') return;
    assert.ok(visibleText.includes(needle), `${label} ${tool.key} visible report text includes ${needle}`);
  });
  pageOnlyReportStatusNeedles.forEach(needle => {
    assert.equal(state.html.includes(needle), false, `${label} ${tool.key} report excludes page-only readiness ${needle}`);
    assert.equal(visibleText.includes(needle), false, `${label} ${tool.key} visible report text excludes page-only readiness ${needle}`);
  });
  ['製表：', '模式：'].forEach(needle => {
    assert.equal(visibleText.includes(needle), false, `${label} ${tool.key} visible report excludes workflow metadata ${needle}`);
  });
  if (tool.key === 'cable-tension-frequency') {
    assert.equal(visibleText.includes('本頁有效輸入範圍'), false, `${label} cable report excludes UI input limits`);
    assert.equal(visibleText.includes('單項 ±1%'), false, `${label} cable report excludes illustrative sensitivity`);
    assert.equal(state.html.includes('sensitivityResult'), false, `${label} cable report excludes sensitivity panel`);
    assert.ok(visibleText.indexOf('控制結果') < visibleText.indexOf('計算示意圖'), `${label} cable report presents adopted results before diagram`);
  }
}

function assertCalculationBookDocumentState(state, tool, label) {
  if (tool.key === 'concrete-strength-ndt') {
    assert.ok(['review', 'blocked', 'assist'].includes(state.pageReadinessLevel), `${label} NDT readiness never becomes formal-ready`);
    assert.equal(state.initialApproved, false, `${label} NDT has no approval control`);
    assert.equal(state.documentState, 'internal-review', `${label} NDT stays internal review`);
    assert.equal(state.documentClass, 'internal-review', `${label} NDT report stays internal review`);
    assert.equal(state.approvalSourceExists, true, `${label} NDT report keeps the shared portable approval source`);
    assert.equal(state.formalApprovalAllowed, false, `${label} NDT shared source disallows formal approval`);
    assert.equal(reportHtmlText(state.html).includes('核可作為正式附件'), false, `${label} NDT visible report text makes no approval claim`);
    assert.ok(state.html.includes('內部審閱'), `${label} NDT report states internal review`);
    assert.equal(state.html.includes('DRAFT／非正式附件'), false, `${label} NDT report has no generic draft label`);
    return;
  }
  assert.match(state.pageReadinessLevel, /^(ready|review|blocked)$/, `${label} ${tool.key} page readiness level`);
  assert.equal(state.initialApproved, false, `${label} ${tool.key} report defaults to unchecked approval`);
  assert.equal(state.documentState, 'internal-review', `${label} ${tool.key} default report is internal review`);
  assert.equal(state.documentReason, '', `${label} ${tool.key} document identity is independent of engineering readiness`);
  assert.equal(state.documentClass, 'internal-review', `${label} ${tool.key} report carries internal-review class`);
  assert.ok(state.documentClassText.includes('內部審閱'), `${label} ${tool.key} internal-review classification is available`);
  assert.equal(state.html.includes('DRAFT／非正式附件'), false, `${label} ${tool.key} report has no DRAFT label`);
  assert.ok(state.html.includes('本計算內容已完成審閱，核可作為正式附件'), `${label} ${tool.key} report carries approval checkbox`);
}

function assertBlobReportNavigation(state, label) {
  assert.equal(state.navigatedToBlob, true, `${label} navigates to a Blob URL`);
  assert.equal(state.loadEventFired, true, `${label} waits for the Blob document load`);
  assert.equal(state.documentParsed, true, `${label} parses the Blob HTML document`);
  assert.equal(state.blobType, 'text/html;charset=utf-8', `${label} uses the HTML Blob MIME type`);
}

function assertReportState(state, tool, label, mode = 'detailed') {
  if (tool.key === 'concrete-strength-ndt') {
    assert.equal(state.projectMetaState, 'complete', `${label} NDT report project state`);
    assert.equal(state.openCount, 1, `${label} NDT report open count`);
    assert.equal(state.selectedMode, mode, `${label} NDT report honors ${mode} mode`);
    assert.equal(state.documentOpened, true, `${label} NDT report document open`);
    assert.equal(state.closed, true, `${label} NDT report document close`);
    assert.ok(state.html.includes('局部工具驗證案'), `${label} NDT report includes the project heading`);
    assert.ok(state.html.includes('LOCAL-VERIFY-001'), `${label} NDT report includes the project number`);
    assert.ok(state.html.includes('Codex QA'), `${label} NDT report includes the responsible person`);
    assertCalculationBookDocumentState(state, tool, label);
    assertReportContentState(state, tool, label, mode);
    return;
  }
  assert.equal(state.projectMetaState, 'complete', `${label} ${tool.key} report project state`);
  assert.equal(state.openCount, 1, `${label} ${tool.key} report open count`);
  assert.equal(state.opened[0].target, '_blank', `${label} ${tool.key} report target`);
  assert.equal(state.documentOpened, true, `${label} ${tool.key} report document open`);
  assert.equal(state.closed, true, `${label} ${tool.key} report document close`);
  assert.ok(state.html.includes('計畫：局部工具驗證案'), `${label} ${tool.key} report project name`);
  assert.ok(state.html.includes('LOCAL-VERIFY-001'), `${label} ${tool.key} report project no`);
  assert.ok(state.html.includes('Codex QA'), `${label} ${tool.key} report project designer`);
  assert.equal(state.html.includes('未填'), false, `${label} ${tool.key} report excludes raw placeholder project text`);
  assertCalculationBookDocumentState(state, tool, label);
  assertReportContentState(state, tool, label, mode);
}

function assertPlaceholderReportState(state, tool, label, mode = 'detailed') {
  if (tool.key === 'concrete-strength-ndt') {
    assert.equal(state.projectMetaState, 'placeholder', `${label} NDT placeholder report state`);
    assert.equal(state.openCount, 1, `${label} NDT placeholder report still opens for internal review`);
    assertCalculationBookDocumentState(state, tool, label);
    assertReportContentState(state, tool, label, mode);
    return;
  }
  assert.equal(state.projectMetaState, 'placeholder', `${label} ${tool.key} placeholder report project state`);
  assert.equal(state.openCount, 1, `${label} ${tool.key} placeholder report open count`);
  assert.equal(state.opened[0].target, '_blank', `${label} ${tool.key} placeholder report target`);
  assert.equal(state.documentOpened, true, `${label} ${tool.key} placeholder report document open`);
  assert.equal(state.closed, true, `${label} ${tool.key} placeholder report document close`);
  assert.equal(state.html.includes('計畫：—'), false, `${label} ${tool.key} blank project name row is omitted`);
  assert.equal(state.html.includes('LOCAL-VERIFY-001'), false, `${label} ${tool.key} blank project no is omitted`);
  assert.equal(state.html.includes('Codex QA'), false, `${label} ${tool.key} blank designer is omitted`);
  assert.equal(state.html.includes('未填'), false, `${label} ${tool.key} placeholder report excludes raw placeholder project text`);
  assert.equal(state.html.includes('計畫：局部工具驗證案'), false, `${label} ${tool.key} placeholder report excludes completed project name`);
  assertCalculationBookDocumentState(state, tool, label);
  assertReportContentState(state, tool, label, mode);
}

function assertLegacyReportState(state, legacyTool, label) {
  const missingProjectMetaPattern = /計畫名稱 \/ 編號 \/ 設計人尚未完整，附件識別不足/;
  const visibleText = reportHtmlText(state.html);
  assert.equal(state.projectMetaState, 'complete', `${label} ${legacyTool.key} report project state`);
  assert.equal(state.initialReportDisabled, true, `${label} ${legacyTool.key} output disabled before existing-project confirmation`);
  assert.equal(state.blockedOpenCount, 0, `${label} ${legacyTool.key} cannot open output before confirmation`);
  assert.equal(state.checkboxOnlyReportDisabled, true, `${label} ${legacyTool.key} checkbox alone cannot enable output`);
  assert.equal(state.purposeOnlyReportDisabled, true, `${label} ${legacyTool.key} purpose alone cannot enable output`);
  assert.equal(state.confirmedReportDisabled, false, `${label} ${legacyTool.key} output enabled after existing-project confirmation`);
  assert.equal(state.purposeValue, 'review-change', `${label} ${legacyTool.key} existing-project purpose remains selected`);
  assert.equal(state.useConfirmed, true, `${label} ${legacyTool.key} existing-project use remains confirmed`);
  assert.equal(state.savedPurposeValue, 'review-change', `${label} ${legacyTool.key} saves existing-project purpose`);
  assert.equal(state.savedUseConfirmed, true, `${label} ${legacyTool.key} saves existing-project confirmation`);
  assert.equal(state.savedConfirmationScope, true, `${label} ${legacyTool.key} saves confirmation scope`);
  assert.equal(state.projectChangeReportDisabled, true, `${label} ${legacyTool.key} project change revokes output authorization`);
  assert.equal(state.projectChangeUseConfirmed, false, `${label} ${legacyTool.key} project change clears confirmation`);
  assert.equal(state.purposeChangeReportDisabled, true, `${label} ${legacyTool.key} purpose change revokes output authorization`);
  assert.equal(state.purposeChangeUseConfirmed, false, `${label} ${legacyTool.key} purpose change clears confirmation`);
  assert.equal(state.restoredReportDisabled, false, `${label} ${legacyTool.key} restores report authorization`);
  assert.equal(state.openCount, 1, `${label} ${legacyTool.key} report open count`);
  assertBlobReportNavigation(state, `${label} ${legacyTool.key} report`);
  assert.ok(state.htmlLength > 1500, `${label} ${legacyTool.key} report HTML length`);
  assert.ok(state.html.includes(legacyTool.reportTitle), `${label} ${legacyTool.key} report title`);
  assert.ok(state.html.includes('不得作為新案正式計算附件'), `${label} ${legacyTool.key} output classification`);
  assert.ok(state.html.includes('既有案件復核 / 變更比較'), `${label} ${legacyTool.key} report existing-project purpose`);
  assert.ok(state.html.includes('已確認：僅限既有案件，不作新案正式計算附件'), `${label} ${legacyTool.key} report purpose confirmation`);
  assert.equal(state.html.includes('新案正式計算附件必須由'), false, `${label} ${legacyTool.key} report excludes page-only navigation guidance`);
  assert.ok(state.html.includes('局部工具驗證案'), `${label} ${legacyTool.key} report project name`);
  assert.ok(state.html.includes('LOCAL-VERIFY-001'), `${label} ${legacyTool.key} report project no`);
  assert.ok(state.html.includes('Codex QA'), `${label} ${legacyTool.key} report project designer`);
  assert.equal(state.html.includes('未填'), false, `${label} ${legacyTool.key} report excludes raw placeholder project text`);
  assert.ok(visibleText.length >= 420, `${label} ${legacyTool.key} visible report text is substantial: chars=${visibleText.length}`);
  [legacyTool.reportTitle, '舊案延續', '不得作為新案正式計算附件', '既有案件復核 / 變更比較', '已確認：僅限既有案件，不作新案正式計算附件', '局部工具驗證案', 'LOCAL-VERIFY-001', 'Codex QA'].forEach(needle => {
    assert.ok(visibleText.includes(needle), `${label} ${legacyTool.key} visible report text includes ${needle}`);
  });
  pageOnlyReportStatusNeedles.forEach(needle => {
    assert.equal(state.html.includes(needle), false, `${label} ${legacyTool.key} report excludes page-only readiness ${needle}`);
    assert.equal(visibleText.includes(needle), false, `${label} ${legacyTool.key} visible report text excludes page-only readiness ${needle}`);
  });
  assert.ok(state.pageOnlyReadinessText.includes('優先閱讀'), `${label} ${legacyTool.key} page readiness priority`);
  assert.ok(state.pageOnlyReadinessText.includes('不會寫入計算書或列印 PDF'), `${label} ${legacyTool.key} page readiness boundary`);
  assert.equal(missingProjectMetaPattern.test(state.pageOnlyReadinessText), false, `${label} ${legacyTool.key} page readiness refreshes after project metadata`);
}

function assertLegacyPlaceholderReportState(state, legacyTool, label) {
  const missingProjectMetaPattern = /計畫名稱 \/ 編號 \/ 設計人尚未完整，附件識別不足/;
  const visibleText = reportHtmlText(state.html);
  assert.equal(state.projectMetaState, 'placeholder', `${label} ${legacyTool.key} placeholder report project state`);
  assert.equal(state.initialReportDisabled, true, `${label} ${legacyTool.key} placeholder output disabled before existing-project confirmation`);
  assert.equal(state.blockedOpenCount, 0, `${label} ${legacyTool.key} placeholder output cannot open before confirmation`);
  assert.equal(state.checkboxOnlyReportDisabled, true, `${label} ${legacyTool.key} placeholder checkbox alone cannot enable output`);
  assert.equal(state.purposeOnlyReportDisabled, true, `${label} ${legacyTool.key} placeholder purpose alone cannot enable output`);
  assert.equal(state.confirmedReportDisabled, false, `${label} ${legacyTool.key} placeholder output enabled after existing-project confirmation`);
  assert.equal(state.purposeValue, 'review-change', `${label} ${legacyTool.key} placeholder purpose remains selected`);
  assert.equal(state.savedPurposeValue, 'review-change', `${label} ${legacyTool.key} placeholder saves existing-project purpose`);
  assert.equal(state.savedUseConfirmed, true, `${label} ${legacyTool.key} placeholder saves existing-project confirmation`);
  assert.equal(state.savedConfirmationScope, true, `${label} ${legacyTool.key} placeholder saves confirmation scope`);
  assert.equal(state.projectChangeReportDisabled, true, `${label} ${legacyTool.key} placeholder project change revokes output authorization`);
  assert.equal(state.projectChangeUseConfirmed, false, `${label} ${legacyTool.key} placeholder project change clears confirmation`);
  assert.equal(state.purposeChangeReportDisabled, true, `${label} ${legacyTool.key} placeholder purpose change revokes output authorization`);
  assert.equal(state.purposeChangeUseConfirmed, false, `${label} ${legacyTool.key} placeholder purpose change clears confirmation`);
  assert.equal(state.restoredReportDisabled, false, `${label} ${legacyTool.key} placeholder restores report authorization`);
  assert.equal(state.openCount, 1, `${label} ${legacyTool.key} placeholder report open count`);
  assertBlobReportNavigation(state, `${label} ${legacyTool.key} placeholder report`);
  assert.ok(state.htmlLength > 1500, `${label} ${legacyTool.key} placeholder report HTML length`);
  assert.ok(state.html.includes(legacyTool.reportTitle), `${label} ${legacyTool.key} placeholder report title`);
  assert.ok(state.html.includes('不得作為新案正式計算附件'), `${label} ${legacyTool.key} placeholder output classification`);
  assert.ok(state.html.includes('既有案件復核 / 變更比較'), `${label} ${legacyTool.key} placeholder report existing-project purpose`);
  assert.ok(state.html.includes('已確認：僅限既有案件，不作新案正式計算附件'), `${label} ${legacyTool.key} placeholder report purpose confirmation`);
  assert.equal(state.html.includes('計畫名稱</b>'), false, `${label} ${legacyTool.key} blank project name row is omitted`);
  assert.ok(state.html.includes('LOCAL-VERIFY-001'), `${label} ${legacyTool.key} placeholder report project no`);
  assert.ok(state.html.includes('Codex QA'), `${label} ${legacyTool.key} placeholder report project designer`);
  assert.equal(state.html.includes('未填'), false, `${label} ${legacyTool.key} placeholder report excludes raw placeholder project text`);
  assert.equal(state.html.includes('局部工具驗證案'), false, `${label} ${legacyTool.key} placeholder report excludes completed project name`);
  assert.ok(visibleText.length >= 420, `${label} ${legacyTool.key} placeholder visible report text is substantial: chars=${visibleText.length}`);
  [legacyTool.reportTitle, '舊案延續', '既有案件復核 / 變更比較', 'LOCAL-VERIFY-001', 'Codex QA'].forEach(needle => {
    assert.ok(visibleText.includes(needle), `${label} ${legacyTool.key} placeholder visible report text includes ${needle}`);
  });
  pageOnlyReportStatusNeedles.forEach(needle => {
    assert.equal(state.html.includes(needle), false, `${label} ${legacyTool.key} placeholder report excludes page-only readiness ${needle}`);
    assert.equal(visibleText.includes(needle), false, `${label} ${legacyTool.key} placeholder visible report text excludes page-only readiness ${needle}`);
  });
  assert.ok(state.pageOnlyReadinessText.includes('優先閱讀'), `${label} ${legacyTool.key} placeholder readiness priority`);
  assert.equal(missingProjectMetaPattern.test(state.pageOnlyReadinessText), false, `${label} ${legacyTool.key} optional project metadata must not lower readiness`);
}

function assertReferenceReadinessState(state, tool, label) {
  const missingProjectMetaPattern = /計畫名稱 \/ 編號 \/ 設計人尚未完整，附件識別不足/;
  assert.equal(state.hasPageOnlyReadiness, true, `${label} ${tool.key} page-only readiness exists`);
  assert.ok(state.initialReadinessText.includes('優先閱讀'), `${label} ${tool.key} initial readiness priority`);
  assert.ok(state.finalReadinessText.includes('優先閱讀'), `${label} ${tool.key} final readiness priority`);
  assert.ok(state.initialReadinessText.includes('不會寫入計算書或列印 PDF'), `${label} ${tool.key} initial readiness boundary`);
  assert.ok(state.finalReadinessText.includes('不會寫入計算書或列印 PDF'), `${label} ${tool.key} final readiness boundary`);
  assert.equal(state.finalReadinessText.includes('[object Event]'), false, `${label} ${tool.key} readiness should not stringify DOM events`);
  assert.equal(state.horizontalOverflow, false, `${label} ${tool.key} horizontal overflow`);
  if (tool.key === 'wind-kzt') {
    assert.ok(state.initialClassName.includes('review'), `${label} ${tool.key} initial readiness review`);
    assert.ok(state.finalClassName.includes('review'), `${label} ${tool.key} final readiness review`);
    assert.equal(missingProjectMetaPattern.test(state.initialReadinessText), false, `${label} ${tool.key} optional project metadata does not block`);
    assert.equal(missingProjectMetaPattern.test(state.finalReadinessText), false, `${label} ${tool.key} completed project metadata remains warning-free`);
    assert.ok(state.finalReadinessText.includes('耐風參數查詢 / 回填'), `${label} ${tool.key} reference positioning`);
  }
  if (tool.key === 'wind-special') {
    assert.ok(state.initialClassName.includes('blocked'), `${label} ${tool.key} initial readiness blocked`);
    assert.ok(state.finalClassName.includes('review'), `${label} ${tool.key} final readiness review`);
    assert.ok(state.initialReadinessText.includes('修正依據說明未填寫'), `${label} ${tool.key} initial basis missing warning`);
    assert.equal(state.finalReadinessText.includes('修正依據說明未填寫'), false, `${label} ${tool.key} final basis warning cleared`);
    assert.equal(state.inputStatus, '', `${label} ${tool.key} input status remains clean for valid values`);
  }
}

async function main() {
  const manifest = readJson('tools/local-quick-tools.manifest.json');
  const renderedEvidenceDir = resolveEvidenceDir(repoRoot, 'local-quick-tools');
  const directPrintOutputDir = path.join(repoRoot, 'output', 'playwright', 'local-quick-direct-print-block');
  const textExportOutputDir = path.join(renderedEvidenceDir, 'text-exports');
  const renderedEvidenceRecords = [];
  const directPrintRecords = [];
  const textExportRecords = [];
  const preflightStatusPayload = readJson('assets/status/preflight-summary.json');
  const reportReadinessPayload = readJson('assets/status/report-readiness-status.json');
  const vercelConfig = readRootJson('vercel.json');
  const edgePath = EDGE_CANDIDATES.find(candidate => fs.existsSync(candidate));
  assert.ok(edgePath, `Microsoft Edge not found in: ${EDGE_CANDIDATES.join(', ')}`);
  assert.equal(typeof WebSocket, 'function', 'Node WebSocket support is required for CDP smoke');

  const serverPort = await getFreePort();
  const debugPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-quick-edge-'));
  let server;
  let edge;
  let client;

  try {
    server = await startStaticServer(serverPort, vercelConfig);
    const launch = await launchEdgeCdpWithRetry(edgePath, [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-gpu',
      'about:blank',
    ], {
      stdio: 'ignore',
      windowsHide: true,
    }, `http://127.0.0.1:${debugPort}/json/version`, 'local-quick');
    edge = launch.edge;
    const version = launch.version;
    client = createCdpClient(version.webSocketDebuggerUrl);
    await client.open();

    const target = await client.send('Target.createTarget', { url: 'about:blank' });
    const attached = await client.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: true,
    });
    const sessionId = attached.sessionId;
    await client.send('Page.enable', {}, sessionId);
    await client.send('Runtime.enable', {}, sessionId);
    await client.send('Log.enable', {}, sessionId);

    // 舊書籤相容入口：不再重複維護工具清冊、版本或狀態宣告。
    const homeCases = [
      { key: 'file-classic', url: `http://127.0.0.1:${serverPort}/${encodeURI('結構工具箱/index-classic.html')}` },
    ];
    // 正式工具箱首頁（弘一設計系統新版）— 根路由、/platform 與 /toolbox-home 皆導向於此
    const newHomeCases = [
      { key: 'file-home', url: `http://127.0.0.1:${serverPort}/${encodeURI('結構工具箱/index.html')}` },
      { key: 'route-root', url: `http://127.0.0.1:${serverPort}/` },
      { key: 'route-platform', url: `http://127.0.0.1:${serverPort}/platform` },
      { key: 'route-toolbox-home', url: `http://127.0.0.1:${serverPort}/toolbox-home` },
      { key: 'schema-v27-stm', url: `http://127.0.0.1:${serverPort}/${encodeURI('結構工具箱/index.html')}?report-readiness-fixture=schema-v27-stm`, expectRcStm: true },
      { key: 'file-url-new-home', url: pathToFileURL(toolboxFile('index.html')).href },
    ];
    const legacyInlineValidationCases = [
      {
        key: 'steel-beam',
        route: '/steel-beam',
        invalidField: 'inH',
        invalidValue: '0',
        expectedStatus: '請完整輸入斷面尺寸',
      },
      {
        key: 'steel-column',
        route: '/steel-column',
        invalidField: 'inH',
        invalidValue: '0',
        expectedStatus: '斷面尺寸',
      },
    ];
    const loadComboLimitStateCases = [
      {
        key: 'steel-beam',
        route: '/steel-beam',
        prefix: 'lcSB',
        sourceWrites: [
          { id:'lcSB_M_W', value:-10 },
          { id:'lcSB_V_W', value:-4 },
        ],
        targetIds: ['inMu', 'inVu'],
        expectedValues: { M:-10, V:-4 },
        expectedTargets: { inMu:'10.000', inVu:'4.000' },
      },
      {
        key: 'steel-column',
        route: '/steel-column',
        prefix: 'lcSC',
        sourceWrites: [
          { id:'lcSC_P_L', value:100 },
          { id:'lcSC_Mx_W', value:-20 },
          { id:'lcSC_My_E', value:15 },
        ],
        targetIds: ['inPu', 'inMux', 'inMuy'],
        expectedValues: { P:100, Mx:-20, My:0 },
        expectedTargets: { inPu:'100.000', inMux:'20.000', inMuy:'0.000' },
      },
      {
        key: 'rc-beam',
        route: '/rc-beam',
        prefix: 'lcBeam',
        sourceWrites: [
          { id:'lcBeam_M_D', value:40 },
          { id:'lcBeam_M_W', value:-100 },
          { id:'lcBeam_V_D', value:10 },
          { id:'lcBeam_V_W', value:-50 },
          { id:'lcBeam_P_D', value:100 },
        ],
        targetIds: ['MuPos', 'MuNeg', 'Vu', 'Pu', 'Tu'],
        expectedName: '1.2D+1.0L-1.0W',
        expectedIndex: 3,
        expectedValues: { M:148, V:62, P:120, T:0 },
        expectedTargets: { MuPos:'148.000', MuNeg:'0.000', Vu:'62.000', Pu:'120.000', Tu:'0.000' },
        expectedCriterion: 'custom',
        expectedCapacityStatus: 'evaluated',
      },
      {
        key: 'rc-column',
        route: '/rc-column',
        prefix: 'lcCol',
        sourceWrites: [
          { id:'lcCol_P_D', value:200 },
          { id:'lcCol_Mx_W', value:-50 },
          { id:'lcCol_My_E', value:20 },
        ],
        targetIds: ['Pu', 'Mux', 'Muy', 'Vu'],
        expectedValues: { P:240, Mx:-50, My:0, V:0 },
        expectedTargets: { Pu:'240.000', Mux:'50.000', Muy:'0.000', Vu:'0.000' },
        expectedCriterion: 'custom',
        expectedCapacityStatus: 'evaluated',
      },
      {
        key: 'rc-wall',
        route: '/rc-wall',
        prefix: 'lcWall',
        sourceWrites: [
          { id:'lcWall_P_D', value:100 },
          { id:'lcWall_P_W', value:-180 },
          { id:'lcWall_M_D', value:10 },
          { id:'lcWall_M_W', value:-80 },
          { id:'lcWall_V_D', value:10 },
          { id:'lcWall_V_W', value:-50 },
        ],
        targetIds: ['Pu', 'MuIn', 'Vu'],
        expectedName: '0.9D+1.0W',
        expectedIndex: 6,
        expectedValues: { P:-90, M:-71, V:-41 },
        expectedTargets: { Pu:'-90.000', MuIn:'71.000', Vu:'41.000' },
        expectedCriterion: 'custom',
        expectedCapacityStatus: 'evaluated',
      },
      {
        key: 'rc-shear-wall',
        route: '/rc-shear-wall',
        prefix: 'lcSW',
        sourceWrites: [
          { id:'lcSW_P_D', value:100 },
          { id:'lcSW_M_W', value:-200 },
          { id:'lcSW_V_W', value:-50 },
        ],
        targetIds: ['Pu', 'Mu', 'Vu'],
        expectedName: '0.9D+1.0W',
        expectedIndex: 6,
        expectedValues: { P:90, M:-200, V:-50 },
        expectedTargets: { Pu:'90.000', Mu:'200.000', Vu:'50.000' },
        expectedCriterion: 'custom',
        expectedCapacityStatus: 'evaluated',
      },
    ];
    const legacyReportCases = [
      {
        key: 'steel-beam',
        route: '/steel-beam',
        reportButtonId: 'btnReport',
        purposeId: 'beamLegacyPurpose',
        confirmId: 'beamLegacyUseConfirm',
        reportTitle: '鋼梁舊案延續計算記錄',
      },
      {
        key: 'steel-column',
        route: '/steel-column',
        reportButtonId: 'btnReport',
        purposeId: 'columnLegacyPurpose',
        confirmId: 'columnLegacyUseConfirm',
        reportTitle: '鋼柱舊案延續計算記錄',
      },
    ];
    const referenceReadinessCases = [
      {
        key: 'wind-kzt',
        route: '/wind-kzt',
        initialFields: [
          { id: 'projName', value: '未填' },
          { id: 'projNo', value: 'LOCAL-VERIFY-001' },
          { id: 'projDesigner', value: 'Codex QA' },
        ],
        finalFields: [
          { id: 'projName', value: '局部工具驗證案' },
          { id: 'projNo', value: 'LOCAL-VERIFY-001' },
          { id: 'projDesigner', value: 'Codex QA' },
        ],
      },
      {
        key: 'wind-special',
        route: '/wind-special',
        initialFields: [
          { id: 'basis', value: '' },
        ],
        finalFields: [
          { id: 'basis', value: '風洞報告 W-01 / 專案文件指定修正係數。' },
        ],
      },
    ];
    for (const viewport of viewports) {
      for (const homeCase of homeCases) {
        const label = `${viewport.key} ${homeCase.key}`;
        const home = await navigateAndInspect(client, sessionId, homeCase.url, viewport, homeExpression(manifest.tools));
        assert.deepEqual(home.errors, [], `${label} console errors: ${home.errors.join(' | ')}`);
        assertHomeState(home.state, manifest.tools, label);
      }
      for (const newHomeCase of newHomeCases) {
        const label = `${viewport.key} ${newHomeCase.key}`;
        const home = await navigateAndInspect(client, sessionId, newHomeCase.url, viewport, newHomeExpression(manifest.tools));
        assert.deepEqual(home.errors, [], `${label} console errors: ${home.errors.join(' | ')}`);
        assertNewHomeState(home.state, manifest.tools, label, preflightStatusPayload, reportReadinessPayload, newHomeCase);
        const searchResults = await evaluate(client, sessionId, `(() => {
          const input = document.getElementById('toolSearch');
          const all = document.querySelector('#categoryOverview .category-card--all');
          if (all) all.click();
          const search = query => {
            input.value = query; input.dispatchEvent(new Event('input', { bubbles: true }));
            return Array.from(document.querySelectorAll('.tool-card h3')).map(node => node.textContent);
          };
          const cable = search('鋼索');
          const shear = search('  sHeAr   TaB  ');
          const alias = search('剪力板');
          const ndtAlias = search('NDT');
          const reboundAlias = search('反彈錘');
          const aliasCases = [
            ['Continuous beam', search('Continuous beam')],
            ['plane frame', search('plane frame')],
            ['Main Wind Force Resisting System', search('Main Wind Force Resisting System')],
            ['Components and Cladding', search('Components and Cladding')],
            ['Strut-and-Tie Model', search('Strut-and-Tie Model')],
          ];
          const windCategory = search('風力規範外力');
          const missing = search('不存在的工具xyz');
          const emptyVisible = document.getElementById('emptyState').getClientRects().length > 0;
          document.getElementById('clearToolSearch').click();
          return { cable, shear, alias, ndtAlias, reboundAlias, aliasCases, windCategory, missing, emptyVisible, cleared: input.value === '',
            existingInventoryCount: Array.from(document.querySelectorAll('.tool-card')).filter(card => card.dataset.routeHref !== '/concrete-strength-ndt').length,
            restoredCount: document.querySelectorAll('.tool-card').length,
            overflow: document.documentElement.scrollWidth > innerWidth + 2 };
        })()`);
        assert.deepEqual(searchResults.cable, ['鋼索索力評估（頻率法）'], `${label} cable name search`);
        assert.deepEqual(searchResults.shear, ['鋼構正式規範工具'], `${label} normalized English alias search`);
        assert.deepEqual(searchResults.alias, searchResults.shear, `${label} Chinese alias search`);
        const expectedAliasTitles = [
          ['連續梁分析'],
          ['平面剛架分析'],
          ['矩形建物 MWFRS'],
          ['區域風壓 C&C'],
          ['RC 深梁 STM'],
        ];
        searchResults.aliasCases.forEach(([query, results], index) => {
          assert.deepEqual(results, expectedAliasTitles[index], `${label} alias search: ${query}`);
        });
        assert.ok(searchResults.windCategory.includes('矩形建物 MWFRS'), `${label} category-label search includes MWFRS tool`);
        assert.ok(searchResults.windCategory.includes('區域風壓 C&C'), `${label} category-label search includes C&C tool`);
        assert.deepEqual(searchResults.missing, [], `${label} empty search result`);
        assert.equal(searchResults.emptyVisible, true, `${label} empty result is visible`);
        assert.equal(searchResults.cleared, true, `${label} clear search`);
        assert.equal(searchResults.existingInventoryCount, 52, `${label} clear preserves existing inventory including the survey workflow`);
        assert.equal(searchResults.restoredCount, 53, `${label} clear restores inventory including NDT`);
        assert.deepEqual(searchResults.ndtAlias, ['混凝土強度非破壞檢測推估', '鋼構正式規範工具'], `${label} the exact NDT alias ranks before the EndTab substring match`);
        assert.deepEqual(searchResults.reboundAlias, ['混凝土強度非破壞檢測推估'], `${label} rebound-hammer alias search`);
        assert.equal(searchResults.overflow, false, `${label} search controls fit viewport`);
      }

      for (const validationCase of legacyInlineValidationCases) {
        const label = `${viewport.key} ${validationCase.key} inline validation`;
        const result = await navigateAndInspect(
          client,
          sessionId,
          `http://127.0.0.1:${serverPort}${validationCase.route}`,
          viewport,
          legacyInlineValidationExpression(validationCase)
        );
        assert.deepEqual(result.errors, [], `${label} console/dialog errors: ${result.errors.join(' | ')}`);
        assert.equal(result.state.hasInputStatus, true, `${label} has input status`);
        assert.ok(result.state.inputStatus.includes(validationCase.expectedStatus), `${label} status text`);
        assert.equal(result.state.horizontalOverflow, false, `${label} horizontal overflow: ${JSON.stringify(result.state.overflowElements || [])}`);
      }
      for (const loadComboCase of loadComboLimitStateCases) {
        const label = `${viewport.key} ${loadComboCase.key} limit-state suggestion`;
        const result = await navigateAndInspect(
          client,
          sessionId,
          `http://127.0.0.1:${serverPort}${loadComboCase.route}`,
          viewport,
          loadComboLimitStateExpression(loadComboCase)
        );
        assert.deepEqual(result.errors, [], `${label} console/dialog errors: ${result.errors.join(' | ')}`);
        assert.equal(result.state.hasLoadCombo, true, `${label} limit-state API loaded`);
        assert.ok(result.state.sourceWrites.every(item => item.applied), `${label} source inputs exist`);
        assert.ok(result.state.suggestionBefore?.pass, `${label} suggestions pass`);
        assert.ok(result.state.suggestionBefore?.states?.[0]?.governing, `${label} first suggestion exists`);
        if (loadComboCase.expectedCriterion) {
          assert.equal(result.state.suggestionBefore.states[0].criterion, loadComboCase.expectedCriterion, `${label} capacity criterion`);
        }
        if (loadComboCase.expectedCapacityStatus) {
          assert.equal(result.state.suggestionBefore.states[0].details?.status, loadComboCase.expectedCapacityStatus, `${label} capacity evaluation status`);
          assert.ok(Number.isFinite(result.state.suggestionBefore.states[0].details?.utilization), `${label} finite capacity utilization`);
        }
        assert.equal(result.state.selectedName, loadComboCase.expectedName || '1.2D+1.0L+1.0W', `${label} deterministic complete tuple; actual=${result.state.selectedName}`);
        assert.equal(result.state.selectedIndex, loadComboCase.expectedIndex ?? 2, `${label} selected radio index; actual=${result.state.selectedIndex}`);
        assert.deepEqual(result.state.selectedValues, loadComboCase.expectedValues, `${label} signed tuple values`);
        assert.equal(result.state.tuplePreserved, true, `${label} tuple remains preserved after apply`);
        assert.deepEqual(result.state.targetValues, loadComboCase.expectedTargets, `${label} target mapping`);
        assert.ok(result.state.reportGroup?.items?.some(item => item.label === '來源完整有號內力'), `${label} report keeps source tuple`);
        assert.equal(JSON.stringify(result.state.reportGroup).includes('控制組合建議'), false, `${label} page-only suggestions stay out of report`);
        assert.ok(result.state.statusText.includes('已套用'), `${label} apply status`);
        assert.ok(result.state.suggestionHeading.includes('頁面輔助，不進計算書'), `${label} visible page-only boundary`);
        assert.equal(result.state.horizontalOverflow, false, `${label} horizontal overflow`);
      }
      for (const referenceTool of referenceReadinessCases) {
        const label = `${viewport.key} ${referenceTool.key} reference readiness`;
        const result = await navigateAndInspect(
          client,
          sessionId,
          `http://127.0.0.1:${serverPort}${referenceTool.route}`,
          viewport,
          referenceReadinessExpression(referenceTool)
        );
        assert.deepEqual(result.errors, [], `${label} console/dialog errors: ${result.errors.join(' | ')}`);
        assertReferenceReadinessState(result.state, referenceTool, label);
        await assertPageOnlyReadinessHiddenInPrint(client, sessionId, referenceTool, label);
      }
      if (viewport.key === 'desktop') {
        for (const legacyTool of legacyReportCases) {
          const label = `${viewport.key} ${legacyTool.key} legacy report`;
          const completeResult = await navigateAndInspect(
            client,
            sessionId,
            `http://127.0.0.1:${serverPort}${legacyTool.route}`,
            viewport,
            legacyReportExpression(legacyTool.reportButtonId, legacyTool.purposeId, legacyTool.confirmId, 'complete')
          );
          assert.deepEqual(completeResult.errors, [], `${label} complete console/dialog errors: ${completeResult.errors.join(' | ')}`);
          assertLegacyReportState(completeResult.state, legacyTool, label);
          await assertPageOnlyReadinessHiddenInPrint(client, sessionId, legacyTool, label);
          await assertLegacyDirectPrintBlocked(client, sessionId, legacyTool, label);

          const placeholderResult = await navigateAndInspect(
            client,
            sessionId,
            `http://127.0.0.1:${serverPort}${legacyTool.route}`,
            viewport,
            legacyReportExpression(legacyTool.reportButtonId, legacyTool.purposeId, legacyTool.confirmId, 'placeholder')
          );
          assert.deepEqual(placeholderResult.errors, [], `${label} placeholder console/dialog errors: ${placeholderResult.errors.join(' | ')}`);
          assertLegacyPlaceholderReportState(placeholderResult.state, legacyTool, `${label} placeholder`);
        }

        const sharedSave = await navigateAndInspect(
          client,
          sessionId,
          `http://127.0.0.1:${serverPort}/equipment-load`,
          viewport,
          projectMetaProfileSaveExpression()
        );
        assert.deepEqual(sharedSave.errors, [], `desktop shared project metadata save console errors: ${sharedSave.errors.join(' | ')}`);
        assert.equal(sharedSave.state.hasBar, true, 'desktop equipment shared project metadata bar exists');
        assert.equal(sharedSave.state.stored?.schema, 'tool-project-meta-profile.v1', 'desktop shared project metadata schema');
        assert.equal(sharedSave.state.stored?.project?.name, '跨工具共用案', 'desktop shared project name saved');
        assert.equal(sharedSave.state.stored?.project?.no, 'SHARED-001', 'desktop shared project number saved');
        assert.equal(sharedSave.state.stored?.project?.designer, '共用設計者', 'desktop shared project designer saved');
        assert.match(sharedSave.state.exportResult.fileName, /^project-header-library-\d{8}-\d{6}\.json$/, 'desktop project library export filename');
        assert.equal(sharedSave.state.exportResult.schema, 'tool-project-meta-profile-backup.v1', 'desktop project library backup schema');
        assert.equal(sharedSave.state.exportResult.profileCount, 2, 'desktop project library exports both profiles');
        assert.deepEqual(sharedSave.state.exportResult.fields, ['name', 'no', 'designer'], 'desktop project library backup contains only header fields');
        assert.equal(sharedSave.state.exportResult.includesEngineeringInputs, false, 'desktop project library backup excludes engineering inputs');
        assert.equal(sharedSave.state.exportResult.includesApprovalState, false, 'desktop project library backup excludes approval state');
        assert.equal(sharedSave.state.importPreview.libraryExists, false, 'desktop backup import preview does not write the library');
        assert.equal(sharedSave.state.importPreview.latestExists, false, 'desktop backup import preview does not write the compatibility profile');
        assert.equal(sharedSave.state.importPreview.buttonText, '確認新增 2', 'desktop backup import requires a second explicit click');
        assert.equal(sharedSave.state.importPreview.confirming, 'true', 'desktop backup import exposes confirmation state');
        assert.ok(sharedSave.state.importPreview.status.includes('目前清單與頁面尚未變更'), 'desktop backup import preview states non-mutating boundary');
        assert.deepEqual(
          sharedSave.state.importPreview.page,
          { name: '跨工具第二案', no: 'SHARED-ALT-002', designer: '第二設計者' },
          'desktop backup import preview does not change current page'
        );
        assert.equal(sharedSave.state.importCommitted.library?.profiles?.length, 2, 'desktop backup import restores both profiles after confirmation');
        assert.ok(sharedSave.state.importCommitted.status.includes('已匯入 2 筆'), 'desktop backup import reports committed profile count');
        assert.deepEqual(
          sharedSave.state.importCommitted.page,
          { name: '跨工具第二案', no: 'SHARED-ALT-002', designer: '第二設計者' },
          'desktop backup import commit does not change current page'
        );
        assert.equal(sharedSave.state.conflictPreview.rowCount, 1, 'desktop same-project import renders one explicit conflict row');
        assert.equal(sharedSave.state.conflictPreview.hidden, false, 'desktop same-project conflict panel is visible during review');
        assert.ok(sharedSave.state.conflictPreview.text.includes('本機差異案'), 'desktop conflict panel shows the local header value');
        assert.ok(sharedSave.state.conflictPreview.text.includes('跨工具共用案'), 'desktop conflict panel shows the backup header value');
        assert.ok(sharedSave.state.conflictPreview.text.includes('保留本機'), 'desktop conflict panel defaults to the safe local option');
        assert.ok(sharedSave.state.conflictPreview.text.includes('採用備份'), 'desktop conflict panel exposes explicit backup replacement');
        assert.equal(sharedSave.state.conflictPreview.buttonText, '確認差異選擇', 'desktop unresolved default-local review still requires explicit confirmation');
        assert.equal(sharedSave.state.conflictPreview.confirming, 'true', 'desktop conflict review exposes import confirmation state');
        assert.equal(sharedSave.state.conflictPreview.localName, '本機差異案', 'desktop conflict preview does not mutate the local library');
        assert.ok(sharedSave.state.conflictPreview.status.includes('目前清單與頁面尚未變更'), 'desktop conflict preview states its non-mutating boundary');
        assert.equal(sharedSave.state.conflictPreview.pageNo, 'SHARED-ALT-002', 'desktop conflict preview does not change current page');
        assert.equal(sharedSave.state.conflictChoice.buttonText, '確認更新 1', 'desktop backup choice updates the pending action count');
        assert.equal(sharedSave.state.conflictChoice.localName, '本機差異案', 'desktop backup choice remains non-mutating before confirmation');
        assert.ok(sharedSave.state.conflictChoice.status.includes('採用備份 1 筆'), 'desktop backup choice reports its pending resolution');
        assert.equal(sharedSave.state.conflictChoice.pageNo, 'SHARED-ALT-002', 'desktop backup choice does not change current page');
        assert.equal(sharedSave.state.conflictCommitted.restoredName, '跨工具共用案', 'desktop confirmed conflict import adopts the selected backup header');
        assert.equal(sharedSave.state.conflictCommitted.panelHidden, true, 'desktop conflict panel closes after confirmed import');
        assert.ok(sharedSave.state.conflictCommitted.status.includes('更新 1 筆'), 'desktop confirmed conflict import reports the replacement count');
        assert.equal(sharedSave.state.conflictCommitted.pageNo, 'SHARED-ALT-002', 'desktop confirmed conflict import does not change current page');
        assert.equal(sharedSave.state.searchResult.optionCount, 1, 'desktop project search filters the saved-project selector');
        assert.ok(sharedSave.state.searchResult.options[0].includes('SHARED-ALT-002'), 'desktop project search matches designer text');
        assert.ok(sharedSave.state.searchResult.status.includes('只篩選清單'), 'desktop project search states its non-mutating boundary');
        assert.equal(sharedSave.state.searchResult.pageNo, 'SHARED-ALT-002', 'desktop project search does not change current page');
        assert.equal(sharedSave.state.archived.view?.archivedIds?.length, 1, 'desktop archive stores one reversible local archive marker');
        assert.equal(sharedSave.state.archived.options.length, 1, 'desktop active list hides the archived project');
        assert.equal(sharedSave.state.archived.latestNo, 'SHARED-001', 'archiving the selected project advances to an active selection');
        assert.equal(sharedSave.state.archived.pageNo, 'SHARED-ALT-002', 'desktop archive does not change current page');
        assert.equal(sharedSave.state.archivedSelected.options.length, 2, 'desktop show-archived control reveals both projects');
        assert.ok(sharedSave.state.archivedSelected.options.some(option => option.includes('[封存]') && option.includes('SHARED-ALT-002')), 'desktop archived project is visibly labelled');
        assert.equal(sharedSave.state.archivedSelected.applyDisabled, true, 'desktop archived project cannot be applied before restoration');
        assert.equal(sharedSave.state.archivedSelected.archiveButtonText, '解除封存', 'desktop archived selection exposes a restore action');
        assert.equal(sharedSave.state.archivedSelected.latestNo, 'SHARED-001', 'selecting an archived project does not change the active compatibility selection');
        assert.ok(sharedSave.state.archivedSelected.status.includes('解除封存後才可套用'), 'desktop archived selection explains the apply boundary');
        assert.equal(sharedSave.state.archivedSelected.pageNo, 'SHARED-ALT-002', 'desktop archived selection does not change current page');
        assert.equal(sharedSave.state.restored.view?.archivedIds?.length, 0, 'desktop restore clears the archive marker');
        assert.equal(sharedSave.state.restored.optionCount, 2, 'desktop restored project remains in the full list');
        assert.equal(sharedSave.state.restored.applyDisabled, false, 'desktop restored project can be applied again');
        assert.equal(sharedSave.state.restored.latestNo, 'SHARED-ALT-002', 'desktop restore makes the restored project the explicit active selection');
        assert.equal(sharedSave.state.restored.pageNo, 'SHARED-ALT-002', 'desktop restore does not change current page');
        assert.equal(sharedSave.state.library?.schema, 'tool-project-meta-profile-library.v1', 'desktop multi-project library schema');
        assert.equal(sharedSave.state.library?.profiles?.length, 2, 'desktop stores two project-header profiles');
        assert.equal(sharedSave.state.options.length, 2, 'desktop project selector exposes both saved projects');
        assert.ok(sharedSave.state.options.some(option => option.text.includes('SHARED-001')), 'desktop selector lists first project');
        assert.ok(sharedSave.state.options.some(option => option.text.includes('SHARED-ALT-002')), 'desktop selector lists alternate project');
        assert.equal(sharedSave.state.selectedValue, sharedSave.state.library?.selectedId, 'desktop explicit selection persists');
        assert.deepEqual(
          sharedSave.state.pageAfterSelection,
          { name: '跨工具第二案', no: 'SHARED-ALT-002', designer: '第二設計者' },
          'selecting a stored project does not apply it to the current page'
        );
        assert.ok(sharedSave.state.status.includes('尚未套用'), 'desktop project selection clearly remains non-mutating');
        assert.ok(sharedSave.state.detail.includes('儲存：'), 'desktop selected project shows its saved time');
        assert.ok(sharedSave.state.detail.includes('來源：'), 'desktop selected project shows its source tool');
        assert.equal(sharedSave.state.renamePreview.library?.profiles?.length, 2, 'desktop identity rename preview preserves the stored project count');
        assert.ok(sharedSave.state.renamePreview.library?.profiles?.some(item => item.project?.no === 'SHARED-001'), 'desktop identity rename preview leaves the old identity stored');
        assert.equal(sharedSave.state.renamePreview.buttonText, '確認更新識別', 'desktop identity rename requires a distinct confirmation click');
        assert.equal(sharedSave.state.renamePreview.confirming, 'true', 'desktop identity rename exposes confirmation state');
        assert.equal(sharedSave.state.renamePreview.panelHidden, false, 'desktop identity rename renders the comparison panel');
        assert.ok(sharedSave.state.renamePreview.panelText.includes('SHARED-001'), 'desktop identity rename preview names the old project');
        assert.ok(sharedSave.state.renamePreview.panelText.includes('SHARED-RENAMED-001'), 'desktop identity rename preview names the new identity');
        assert.ok(sharedSave.state.renamePreview.status.includes('目前清單與頁面尚未變更'), 'desktop identity rename preview states its non-mutating boundary');
        assert.equal(sharedSave.state.renamePreview.pageNo, 'SHARED-RENAMED-001', 'desktop identity rename preview does not alter current page fields');
        assert.equal(sharedSave.state.renameCommitted.library?.profiles?.length, 2, 'desktop confirmed identity rename preserves project count');
        assert.equal(sharedSave.state.renameCommitted.library?.profiles?.some(item => item.project?.no === 'SHARED-001'), false, 'desktop confirmed identity rename removes the old identity');
        assert.ok(sharedSave.state.renameCommitted.library?.profiles?.some(item => item.project?.no === 'SHARED-RENAMED-001'), 'desktop confirmed identity rename stores the new identity');
        assert.equal(sharedSave.state.renameCommitted.selectedValue, sharedSave.state.renameCommitted.renamedId, 'desktop confirmed identity rename selects the new identity');
        assert.equal(sharedSave.state.renameCommitted.panelHidden, true, 'desktop identity rename closes its preview after commit');
        assert.ok(sharedSave.state.renameCommitted.status.includes('已更新所選案件識別'), 'desktop identity rename reports the committed action');
        assert.equal(sharedSave.state.mergePreview.library?.profiles?.length, 2, 'desktop merge preview does not remove either stored project');
        assert.equal(sharedSave.state.mergePreview.buttonText, '確認合併案件', 'desktop identity collision requires an explicit merge confirmation');
        assert.equal(sharedSave.state.mergePreview.panelHidden, false, 'desktop identity collision renders the merge panel');
        assert.ok(sharedSave.state.mergePreview.panelText.includes('保留既有目標案件'), 'desktop merge panel exposes the safe target-project choice');
        assert.ok(sharedSave.state.mergePreview.panelText.includes('採用目前頁面表頭'), 'desktop merge panel exposes the current-page choice');
        assert.equal(sharedSave.state.mergePreview.defaultChoice, 'target', 'desktop identity collision safely defaults to the existing target project');
        assert.ok(sharedSave.state.mergePreview.status.includes('目前清單與頁面尚未變更'), 'desktop identity collision preview states its non-mutating boundary');
        assert.equal(sharedSave.state.mergeChoice.library?.profiles?.length, 2, 'desktop merge choice remains non-mutating before confirmation');
        assert.equal(sharedSave.state.mergeChoice.selectedChoice, 'current', 'desktop merge panel records the explicit current-page choice');
        assert.ok(sharedSave.state.mergeChoice.status.includes('採用目前頁面表頭'), 'desktop merge choice reports the pending resolution');
        assert.equal(sharedSave.state.mergeCommitted.library?.profiles?.length, 1, 'desktop confirmed merge collapses both identities into one project');
        assert.equal(sharedSave.state.mergeCommitted.library?.profiles?.[0]?.project?.name, '合併採用頁面', 'desktop confirmed merge adopts the selected current-page header');
        assert.equal(sharedSave.state.mergeCommitted.panelHidden, true, 'desktop confirmed merge closes its preview');
        assert.ok(sharedSave.state.mergeCommitted.status.includes('已合併為單一案件'), 'desktop confirmed merge reports the committed action');
        assert.deepEqual(
          sharedSave.state.mergeCommitted.page,
          { name: '合併採用頁面', no: 'SHARED-ALT-002', designer: '合併頁面設計者' },
          'desktop confirmed merge does not change current page fields'
        );
        assert.equal(sharedSave.state.horizontalOverflow, false, 'desktop shared project save bar has no horizontal overflow');

        const sharedApply = await navigateAndInspect(
          client,
          sessionId,
          `http://127.0.0.1:${serverPort}/rc-beam`,
          viewport,
          projectMetaProfileApplyExpression()
        );
        assert.deepEqual(sharedApply.errors, [], `desktop shared project metadata apply console errors: ${sharedApply.errors.join(' | ')}`);
        assert.equal(sharedApply.state.hasBar, true, 'desktop RC beam shared project metadata bar exists');
        assert.deepEqual(
          [sharedApply.state.conflictAttempt.name, sharedApply.state.conflictAttempt.no, sharedApply.state.conflictAttempt.designer],
          ['目標既有案', 'TARGET-OLD', '目標既有設計者'],
          'first conflicting apply leaves existing project metadata unchanged'
        );
        assert.equal(sharedApply.state.conflictAttempt.engineeringValue, sharedApply.state.engineeringValueBefore, 'conflict preview does not change engineering input');
        assert.ok(sharedApply.state.conflictAttempt.status.includes('目前頁面尚未變更'), 'conflict preview explains its non-mutating state');
        assert.equal(sharedApply.state.conflictAttempt.buttonText, '確認覆寫 3 項', 'conflict preview requires a distinct second click');
        assert.equal(sharedApply.state.conflictAttempt.confirming, 'true', 'conflict preview exposes confirmation state');
        assert.deepEqual(
          [sharedApply.state.fullApply.name, sharedApply.state.fullApply.no, sharedApply.state.fullApply.designer],
          ['跨工具共用案', 'SHARED-001', '共用設計者'],
          'desktop shared project metadata crosses from local quick to RC'
        );
        assert.equal(sharedApply.state.fullApply.engineeringValue, sharedApply.state.engineeringValueBefore, 'shared project metadata does not change engineering input');
        assert.ok(sharedApply.state.fullApply.status.includes('已套用 3 項'), 'desktop shared project apply status');
        assert.deepEqual(
          [sharedApply.state.selectedOnly.name, sharedApply.state.selectedOnly.no, sharedApply.state.selectedOnly.designer],
          ['跨工具共用案', 'SHARED-001', '共用設計者'],
          'selecting an alternate stored project does not mutate the target page'
        );
        assert.equal(sharedApply.state.selectedOnly.latestNo, 'SHARED-ALT-002', 'alternate project becomes the explicit shared selection');
        assert.ok(sharedApply.state.selectedOnly.status.includes('尚未套用'), 'alternate project selection reports non-mutating state');
        assert.deepEqual(
          [sharedApply.state.alternateApply.name, sharedApply.state.alternateApply.no, sharedApply.state.alternateApply.designer],
          ['跨工具第二案', 'SHARED-ALT-002', '第二設計者'],
          'alternate saved project applies only after the existing conflict confirmation flow'
        );
        assert.equal(sharedApply.state.alternateApply.engineeringValue, sharedApply.state.engineeringValueBefore, 'alternate saved project does not change engineering input');
        assert.equal(sharedApply.state.deletePreview.library?.profiles?.length, 2, 'first permanent-delete click leaves the library unchanged');
        assert.equal(sharedApply.state.deletePreview.optionCount, 2, 'first permanent-delete click leaves the selector unchanged');
        assert.equal(sharedApply.state.deletePreview.buttonText, '確認永久刪除', 'first permanent-delete click exposes a distinct confirmation action');
        assert.equal(sharedApply.state.deletePreview.confirming, 'true', 'first permanent-delete click exposes confirmation state');
        assert.ok(sharedApply.state.deletePreview.status.includes('目前清單與頁面尚未變更'), 'permanent-delete preview states its non-mutating boundary');
        assert.equal(sharedApply.state.deletePreview.no, 'SHARED-ALT-002', 'permanent-delete preview does not change current page');
        assert.equal(sharedApply.state.deleteInvalidated.library?.profiles?.length, 2, 'searching during permanent-delete confirmation leaves the library unchanged');
        assert.equal(sharedApply.state.deleteInvalidated.buttonText, '永久刪除', 'searching invalidates the pending permanent-delete action');
        assert.equal(sharedApply.state.deleteInvalidated.confirming, '', 'searching clears permanent-delete confirmation state');
        assert.equal(sharedApply.state.deleteInvalidated.no, 'SHARED-ALT-002', 'invalidating permanent delete does not change current page');
        assert.equal(sharedApply.state.deleteSelected.library?.profiles?.length, 1, 'deleting the selected project removes only one library entry');
        assert.equal(sharedApply.state.deleteSelected.optionCount, 1, 'project selector refreshes after deleting the selected profile');
        assert.deepEqual(
          [sharedApply.state.deleteSelected.name, sharedApply.state.deleteSelected.no, sharedApply.state.deleteSelected.designer],
          ['跨工具第二案', 'SHARED-ALT-002', '第二設計者'],
          'deleting a saved project does not change the current page'
        );
        assert.ok(sharedApply.state.deleteSelected.status.includes('目前頁面資料未變更'), 'project deletion reports its page-only non-mutating boundary');
        assert.equal(sharedApply.state.staleConfirmation.no, 'USER-EDITED-003', 'editing target metadata invalidates the earlier confirmation');
        assert.ok(sharedApply.state.staleConfirmation.status.includes('目前頁面尚未變更'), 'invalidated confirmation returns to non-mutating conflict preview');
        assert.equal(sharedApply.state.staleConfirmation.buttonText, '確認覆寫 1 項', 'invalidated confirmation requires another explicit click');
        assert.deepEqual(
          sharedApply.state.partialApply,
          { name: '應保留案名', no: 'PARTIAL-002', designer: '應保留設計者' },
          'blank shared project values preserve target page values and populate a blank target without confirmation'
        );
        assert.equal(sharedApply.state.horizontalOverflow, false, 'desktop shared project apply bar has no horizontal overflow');
        await client.send('Emulation.setEmulatedMedia', { media: 'print' }, sessionId);
        const sharedBarPrintDisplay = await evaluate(
          client,
          sessionId,
          `getComputedStyle(document.querySelector('.project-meta-profile-bar')).display`
        );
        await client.send('Emulation.setEmulatedMedia', { media: 'screen' }, sessionId);
        assert.equal(sharedBarPrintDisplay, 'none', 'shared project metadata bar is hidden from print');
      }

      {
        const label = `${viewport.key} force-picker inline target status`;
        const result = await navigateAndInspect(
          client,
          sessionId,
          `http://127.0.0.1:${serverPort}/force-picker`,
          viewport,
          forcePickerStatusExpression()
        );
        assert.deepEqual(result.errors, [], `${label} console/dialog errors: ${result.errors.join(' | ')}`);
        assert.equal(result.state.hasTargetStatus, true, `${label} has target status`);
        assert.ok(result.state.targetStatus.includes('目前沒有'), `${label} status text`);
        assert.equal(result.state.hasComboStatus, true, `${label} has combo status`);
        assert.ok(result.state.blockedComboStatus.includes('請先選擇'), `${label} blocks missing combination`);
        assert.ok(result.state.blockedTargetStatus.includes('未送出'), `${label} reports blocked downstream send`);
        assert.equal(result.state.sentBeforeSelection, 0, `${label} sends nothing before combination selection`);
        assert.ok(result.state.previewPayload, `${label} selected tuple preview payload`);
        assert.equal(result.state.previewPayload.meta.combination.name, '1.2D+1.0L+1.0W', `${label} combination name`);
        assert.equal(result.state.previewPayload.meta.combination.method, 'LRFD', `${label} combination method`);
        assert.equal(result.state.previewPayload.meta.combination.tuplePreserved, true, `${label} tuple-preserved metadata`);
        assert.equal(result.state.previewPayload.meta.combination.factors.W, 1, `${label} selected combination factors`);
        assert.equal(result.state.previewPayload.meta.combination.values.Mx, -5, `${label} metadata keeps signed Mx`);
        assert.equal(result.state.previewPayload.meta.combination.values.Vx, -2, `${label} metadata keeps signed Vx`);
        assert.equal(result.state.previewPayload.meta.combination.values.T, -3, `${label} metadata keeps signed T`);
        assert.equal(result.state.previewPayload.forces.P, 10, `${label} selected tuple positive P`);
        assert.equal(result.state.previewPayload.forces.Mx, -5, `${label} selected tuple negative Mx`);
        assert.equal(result.state.previewPayload.forces.Vx, -2, `${label} selected tuple negative Vx`);
        assert.equal(result.state.previewPayload.forces.T, -3, `${label} selected tuple negative T`);
        assert.equal(result.state.previewPayload.forces.M, -5, `${label} beam M alias keeps sign`);
        assert.equal(result.state.previewPayload.forces.V, -2, `${label} beam V alias keeps sign`);
        assert.equal(result.state.sendCount, 5, `${label} sends four RC targets plus one forged provenance probe`);
        assert.deepEqual(result.state.openedUrls, [
          '../鋼筋混凝土/tools/beam.html?import=1',
          '../鋼筋混凝土/tools/column.html?import=1',
          '../鋼筋混凝土/tools/column.html?import=1&colType=circle',
          '../../鋼筋混凝土/tools/foundation.html?import=1',
          '../鋼筋混凝土/tools/beam.html?import=1',
        ], `${label} opens the canonical RC design routes`);
        assert.ok(result.state.beamPayload, `${label} RC beam payload`);
        assert.equal(result.state.beamPayload.meta.combination.tuplePreserved, true, `${label} beam tuple metadata`);
        assert.equal(result.state.beamPayload.meta.combination.validationStatus, 'verified', `${label} beam provenance verified`);
        assert.deepEqual(result.state.beamPayload.meta.combination.reasons, [], `${label} verified beam provenance has no reasons`);
        assert.equal(result.state.beamPayload.meta.combination.values.Mx, -5, `${label} beam metadata keeps signed Mx`);
        assert.equal(result.state.beamPayload.meta.combination.values.T, -3, `${label} beam metadata keeps signed T`);
        assert.equal(result.state.beamPayload.forces.P, 10, `${label} RC beam keeps signed P`);
        assert.equal(result.state.beamPayload.forces.M, 0, `${label} negative M clears positive beam demand`);
        assert.equal(result.state.beamPayload.forces.MNeg, 5, `${label} negative M becomes positive MNeg magnitude`);
        assert.equal(result.state.beamPayload.forces.V, 2, `${label} beam V becomes magnitude`);
        assert.equal(result.state.beamPayload.forces.T, 3, `${label} beam T becomes magnitude`);
        assert.equal(result.state.columnRectPayload.forces.P, 10, `${label} rectangular column keeps signed P`);
        assert.equal(result.state.columnRectPayload.forces.Mx, 5, `${label} rectangular column Mx magnitude`);
        assert.equal(result.state.columnRectPayload.forces.My, 0, `${label} rectangular column My magnitude`);
        assert.equal(result.state.columnRectPayload.forces.Vx, 2, `${label} rectangular column Vx magnitude`);
        assert.equal(result.state.columnRectPayload.forces.Vy, 0, `${label} rectangular column Vy magnitude`);
        assert.equal(result.state.columnCircPayload.forces.P, 10, `${label} circular column keeps signed P`);
        assert.equal(result.state.columnCircPayload.forces.Mx, 5, `${label} circular column Mx magnitude`);
        assert.equal(result.state.columnCircPayload.forces.Vx, 2, `${label} circular column Vx magnitude`);
        assert.ok(result.state.foundationPayload, `${label} foundation pile-cap payload`);
        assert.equal(result.state.foundationPayload.target, 'foundation-pile-cap', `${label} foundation target identity`);
        assert.equal(result.state.foundationPayload.loadComponents.schemaVersion, 'loadcombo-components-v1', `${label} foundation keeps the D/L/W/E component package`);
        assert.equal(result.state.foundationPayload.loadComponents.forces.P.W, 10, `${label} foundation component package keeps P.W`);
        assert.equal(result.state.foundationPayload.loadComponents.forces.Mx.W, -5, `${label} foundation component package keeps signed Mx.W`);
        assert.equal(result.state.foundationPayload.loadComponents.forces.Vx.W, -2, `${label} foundation component package keeps signed Vx.W`);
        assert.equal(result.state.foundationPayload.loadComponents.forces.T.W, -3, `${label} foundation component package keeps signed T.W`);
        assert.equal(result.state.foundationPayload.meta.combination.validationStatus, 'verified', `${label} foundation provenance verified`);
        assert.equal(result.state.foundationPayload.meta.combination.tuplePreserved, true, `${label} foundation tuple metadata preserved`);
        assert.ok(result.state.comboStatus.includes('1.2D+1.0L+1.0W'), `${label} selected combination status`);
        assert.equal(result.state.columnRectPayload.meta.combination.validationStatus, 'verified', `${label} rectangular column provenance verified`);
        assert.equal(result.state.columnCircPayload.meta.combination.validationStatus, 'verified', `${label} circular column provenance verified`);
        assert.equal(result.state.forgedTransport.meta.combination.validationStatus, 'invalid', `${label} forged combo provenance rejected`);
        assert.equal(result.state.forgedTransport.meta.combination.tuplePreserved, false, `${label} forged combo cannot preserve tuple claim`);
        assert.ok(result.state.forgedTransport.meta.combination.reasons.includes('combination_name_not_native'), `${label} forged combo rejection reason`);

        assert.equal(result.state.horizontalOverflow, false, `${label} horizontal overflow`);
      }

      for (const tool of manifest.tools) {
        const toolCases = [
          { key: 'file-tool', url: `http://127.0.0.1:${serverPort}/${encodeURI(`結構工具箱/${tool.html}`)}` },
          { key: 'route-tool', url: `http://127.0.0.1:${serverPort}${tool.route}` },
        ];
        for (const toolCase of toolCases) {
          const label = `${viewport.key} ${toolCase.key}`;
          const result = await navigateAndInspect(client, sessionId, toolCase.url, viewport, toolExpression(tool));
          assert.deepEqual(result.errors, [], `${label} ${tool.key} console errors: ${result.errors.join(' | ')}`);
          assertToolState(result.state, tool, label);
          if (tool.key === 'concrete-strength-ndt') {
            const policy = await evaluate(client, sessionId, `(() => {
              const instrument = document.getElementById('instrumentModel');
              const concrete = document.getElementById('concreteDescription');
              const priorInstrument = instrument.value, priorConcrete = concrete.value;
              instrument.value = 'NDT-QA-INSTRUMENT'; concrete.value = 'NDT-QA-CONCRETE';
              document.getElementById('btnCalc').click();
              const applicabilityInput = window.getConcreteStrengthNdtCurrentResult().input.project;
              instrument.value = priorInstrument; concrete.value = priorConcrete;
              document.getElementById('btnCalc').click();
              const calculated = window.getConcreteStrengthNdtCurrentResult();
              const report = window.buildConcreteStrengthNdtReportHtml(calculated, 'summary');
              const text = window.buildReportText(calculated);
              return {
                validCalculation: calculated.ok,
                applicabilityInput,
                summaryStatus: calculated.summary?.status,
                metrics: calculated.summary?.primaryMetrics?.map(metric => metric.key) || [],
                checks: calculated.checks?.map(check => check.status) || [],
                state: calculated.state,
                formalAttachmentEligible: calculated.formalAttachmentEligible,
                reportDisallowsApproval: report.includes('data-formal-approval-allowed="false"'),
                reportKeepsInternalReview: report.includes('內部審閱'),
                reportKeepsAssistOnlyLanguage: report.includes('不得作為正式附件') || report.includes('assist'),
                textKeepsInternalReview: text.includes('文件狀態：內部審閱'),
                localZoneCount: calculated.methods?.core?.stats?.n,
                pooledLabel: calculated.pooled?.label,
                pageStatus: document.getElementById('ndtReportReadiness')?.textContent || '',
                confirmedRequestOnColdOpen: performance.getEntriesByType('resource').some(entry => entry.name.includes('concrete-strength-ndt-confirmed.json'))
              };
            })()`);
            assert.equal(policy.validCalculation, true, `${label} complete page demo calculates successfully`);
            assert.equal(policy.applicabilityInput.instrumentModel, 'NDT-QA-INSTRUMENT', `${label} NDT calculation records actual instrument input`);
            assert.equal(policy.applicabilityInput.concreteDescription, 'NDT-QA-CONCRETE', `${label} NDT calculation records actual concrete applicability input`);
            assert.equal(policy.summaryStatus, 'pass', `${label} local-quick summary describes calculation validity`);
            assert.ok(policy.metrics.length >= 3, `${label} NDT result exposes summary metrics`);
            assert.ok(policy.checks.includes('not_applicable'), `${label} engineering and attachment checks remain not applicable`);
            assert.equal(policy.state, 'internal-review-only', `${label} NDT remains internal review with complete valid samples`);
            assert.equal(policy.formalAttachmentEligible, false, `${label} valid NDT results never qualify as formal attachments`);
            assert.equal(policy.reportDisallowsApproval, true, `${label} NDT report explicitly disallows formal approval`);
            assert.equal(policy.reportKeepsInternalReview, true, `${label} NDT report keeps internal-review wording`);
            assert.equal(policy.reportKeepsAssistOnlyLanguage, true, `${label} NDT report preserves assist-only disposition`);
            assert.equal(policy.textKeepsInternalReview, true, `${label} NDT text export retains internal-review status`);
            assert.equal(policy.localZoneCount, 3, `${label} NDT page demo has three core zones`);
            assert.equal(policy.pooledLabel, '數值彙整，非獨立試體母體', `${label} pooled output discloses non-independent observations`);
            assert.match(policy.pageStatus, /assist/);
            assert.equal(policy.confirmedRequestOnColdOpen, false, `${label} NDT does not cold-fetch absent confirmed.json`);
          }
          if (tool.key === 'cable-tension-frequency') {
            const added = await evaluate(client, sessionId, `(() => {
              const rows = document.getElementById('measurementRows');
              const original = Array.from(rows.rows, tr => Array.from(tr.querySelectorAll('input'), field => field.value));
              const add = () => document.getElementById('btnAddMeasurement').click();
              const remove = tr => tr.querySelector('.remove-measurement').click();
              const input = (tr, key) => tr.querySelector('[data-field="' + key + '"]');
              const metrics = () => document.getElementById('metricGrid').textContent;
              const initial = metrics();
              add();
              const pending = rows.rows[rows.rows.length - 1];
              const state = {
                empty: input(pending, 'frequencyHz').value === '' && input(pending, 'note').value === '',
                focused: document.activeElement === input(pending, 'frequencyHz'),
                blocked: !metrics() && !document.getElementById('checkList').textContent &&
                  !document.getElementById('cableTensionDiagram').childElementCount &&
                  !document.querySelector('#sensitivityResult tbody tr'),
                message: document.getElementById('bannerStatus').textContent
              };
              remove(pending);
              state.restores = metrics() === initial;
              const second = rows.rows[1];
              const anchor = second.nextElementSibling;
              remove(second);
              add();
              const replacement = rows.lastElementChild;
              state.reused = input(replacement,'mode').value;
              state.note = input(replacement,'note').value;
              remove(replacement);
              rows.insertBefore(second,anchor);
              document.getElementById('btnCalc').click();
              state.intact = JSON.stringify(original) === JSON.stringify(Array.from(rows.rows, tr =>
                Array.from(tr.querySelectorAll('input'), field => field.value))) && metrics() === initial;
              return state;
            })()`);
            assert.ok(added.empty && added.focused && added.blocked, label + ' pending measurement stays blank and blocks results');
            assert.match(added.message, /第 [0-9]+ 筆.*頻率/);
            assert.equal(added.reused, '2', label + ' reuse first missing mode');
            assert.equal(added.note, '', label + ' never manufacture a measurement note');
            assert.ok(added.restores && added.intact, label + ' removing pending rows restores valid inputs and results');
            const sensitivityState = await evaluate(client, sessionId, `(() => {
              const panel = document.getElementById('sensitivityResult');
              const initial = panel.textContent;
              const rows = panel.querySelectorAll('tbody tr').length;
              const length = document.getElementById('effectiveLengthM');
              const original = length.value;
              length.value = '0';
              document.getElementById('btnCalc').click();
              const invalid = panel.textContent;
              const invalidRows = panel.querySelectorAll('tbody tr').length;
              length.value = original;
              document.getElementById('btnCalc').click();
              return { initial, rows, invalid, invalidRows, restored: panel.textContent,
                pageOnly: panel.closest('.page-only-report-status') !== null };
            })()`);
            assert.equal(sensitivityState.rows, 3, `${label} sensitivity has three separate perturbations`);
            assert.match(sensitivityState.initial, /-1\.99%/);
            assert.match(sensitivityState.initial, /\+2\.01%/);
            assert.match(sensitivityState.initial, /-1\.00%/);
            assert.match(sensitivityState.initial, /\+1\.00%/);
            assert.equal(sensitivityState.invalidRows, 0, `${label} invalid input clears stale scenarios`);
            assert.match(sensitivityState.invalid, /輸入無效/);
            assert.equal(sensitivityState.restored, sensitivityState.initial);
            assert.equal(sensitivityState.pageOnly, true);
          }
          const directPrintRecord = await assertLocalQuickDirectPrintBlocked(
            client,
            sessionId,
            manifest,
            tool,
            label,
            toolCase.key === 'route-tool' && viewport.key === 'desktop',
            directPrintOutputDir
          );
          if (directPrintRecord) directPrintRecords.push(directPrintRecord);
          if (toolCase.key === 'route-tool' && viewport.key === 'desktop') {
            const interactionLabel = 'desktop route-tool interaction';
            if (tool.key === 'cable-tension-frequency') {
              const exampleReadinessState = await evaluate(client, sessionId, `(() => {
                const confirmation = document.getElementById('assumptionConfirmed');
                confirmation.checked = true;
                confirmation.dispatchEvent(new Event('input', { bubbles: true }));
                confirmation.dispatchEvent(new Event('change', { bubbles: true }));
                document.getElementById('btnCalc').click();
                return {
                  readiness: document.getElementById('cableTensionReportReadiness')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
                  checks: document.getElementById('checkList')?.textContent?.replace(/\\s+/g, ' ').trim() || '',
                  banner: document.getElementById('bannerStatus')?.textContent || '',
                  targetTensionKn: document.getElementById('targetTensionKn')?.value || '',
                  targetTensionBasis: document.getElementById('targetTensionBasis')?.value || '',
                  level: window.ToolReportUI?.getPageReportReadinessLevel(document) || ''
                };
              })()`);
              assert.equal(exampleReadinessState.level, 'blocked', `${interactionLabel} cable example values remain blocked after assumption confirmation`);
              assert.ok(exampleReadinessState.readiness.includes('暫勿作附件'), `${interactionLabel} cable example values cannot become an attachment`);
              assert.ok(exampleReadinessState.checks.includes('專案資料與依據覆寫') && exampleReadinessState.checks.includes('不通過'), `${interactionLabel} cable example provenance check fails closed`);
              assert.ok(exampleReadinessState.banner.includes('尚未可追溯'), `${interactionLabel} cable example banner explains the blocker`);
              assert.equal(exampleReadinessState.targetTensionKn, '', `${interactionLabel} cable default target remains blank`);
              assert.equal(exampleReadinessState.targetTensionBasis, '', `${interactionLabel} cable default target basis remains optional and blank`);
              const readyTargetState = await evaluate(client, sessionId, cableTensionReadyTargetExpression());
              assert.equal(readyTargetState.level, 'ready', `${interactionLabel} cable traceable target case reaches attachment readiness`);
              assert.ok(readyTargetState.readiness.includes('可作附件'), `${interactionLabel} cable traceable target case exposes ready badge`);
              assert.ok(readyTargetState.checks.includes('專案資料與依據覆寫｜通過'), `${interactionLabel} cable five project bases pass provenance`);
              assert.ok(readyTargetState.checks.includes('目標索力差異｜通過'), `${interactionLabel} cable target criterion passes`);
              assert.ok(readyTargetState.banner.includes('理想弦模型估算索力'), `${interactionLabel} cable ready banner retains finite tension result`);
              assert.ok(readyTargetState.metrics.includes('目標 120.00 kN ± 2.00 %'), `${interactionLabel} cable target metric discloses project tolerance`);
            }
            const exportState = await evaluate(client, sessionId, jsonExportExpression());
            const placeholderExportState = await evaluate(client, sessionId, jsonExportExpression('placeholder'));
            assertJsonExportState(exportState, tool, interactionLabel);
            assertPlaceholderJsonExportState(placeholderExportState, tool, `${interactionLabel} placeholder`);
            if (tool.jsonRoundTrip === true) {
              const importState = await evaluate(client, sessionId, jsonImportExpression(tool, exportState.payload));
              if (tool.key === 'foundation-local') assertFoundationJsonImportState(importState, interactionLabel);
              if (tool.key === 'equipment-load') assertEquipmentJsonImportState(importState, interactionLabel);
              if (tool.key === 'earth-pressure') assertEarthJsonImportState(importState, interactionLabel);
              if (tool.key === 'floor-slab-westergaard') assertFloorSlabJsonImportState(importState, interactionLabel);
              if (tool.key === 'rc-column-cover-deviation') assertColumnCoverJsonImportState(importState, interactionLabel);
              if (tool.key === 'cable-tension-frequency') assertCableTensionJsonImportState(importState, interactionLabel);
              if (tool.key === 'concrete-strength-ndt') {
                assertNdtJsonImportState(importState, interactionLabel);
                for (const mutation of ['fingerprint', 'input-tamper', 'engine', 'project-number']) {
                  const rejectedImportState = await evaluate(client, sessionId, ndtRejectedJsonImportExpression(exportState.payload, mutation));
                  assertNdtRejectedImportState(rejectedImportState, interactionLabel, mutation);
                }
              }
              if (tool.key === 'rc-column-cover-deviation') {
                const wrongVersionState = await evaluate(client, sessionId, columnCoverRejectedJsonImportExpression(exportState.payload, 'version'));
                assert.equal(wrongVersionState.sectionWidthMm, '777', `${interactionLabel} ${tool.key} wrong-version import preserves section width`);
                assert.equal(wrongVersionState.measuredTopMm, '177', `${interactionLabel} ${tool.key} wrong-version import preserves measured position`);
                assert.equal(wrongVersionState.projectName, '拒絕前保留案', `${interactionLabel} ${tool.key} wrong-version import preserves project`);
                assert.ok(wrongVersionState.jsonStatus.includes('工具版本不符'), `${interactionLabel} ${tool.key} wrong-version import is rejected`);
                const wrongFingerprintState = await evaluate(client, sessionId, columnCoverRejectedJsonImportExpression(exportState.payload, 'fingerprint'));
                assert.equal(wrongFingerprintState.sectionWidthMm, '777', `${interactionLabel} ${tool.key} wrong-fingerprint import rolls back section width`);
                assert.equal(wrongFingerprintState.measuredTopMm, '177', `${interactionLabel} ${tool.key} wrong-fingerprint import rolls back measured position`);
                assert.equal(wrongFingerprintState.projectName, '拒絕前保留案', `${interactionLabel} ${tool.key} wrong-fingerprint import rolls back project`);
                assert.ok(wrongFingerprintState.jsonStatus.includes('重現失敗') && wrongFingerprintState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} wrong-fingerprint import is rejected and rolled back`);
                const missingIdentityState = await evaluate(client, sessionId, columnCoverRejectedJsonImportExpression(exportState.payload, 'identity-missing', 'invalid'));
                assert.equal(missingIdentityState.sectionWidthMm, '', `${interactionLabel} ${tool.key} missing-identity import preserves invalid raw width`);
                assert.equal(missingIdentityState.measuredTopMm, '', `${interactionLabel} ${tool.key} missing-identity import preserves invalid raw measurement`);
                assert.equal(missingIdentityState.projectName, '  拒絕前保留案  ', `${interactionLabel} ${tool.key} missing-identity import preserves raw project text`);
                assert.ok(missingIdentityState.jsonStatus.includes('缺少案件 schema') && missingIdentityState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} missing schema/tool identity is rejected`);
                const tamperedInputState = await evaluate(client, sessionId, columnCoverRejectedJsonImportExpression(exportState.payload, 'input-tamper', 'invalid'));
                assert.equal(tamperedInputState.sectionWidthMm, '', `${interactionLabel} ${tool.key} stale-fingerprint input tamper restores invalid raw width`);
                assert.equal(tamperedInputState.measuredTopMm, '', `${interactionLabel} ${tool.key} stale-fingerprint input tamper restores invalid raw measurement`);
                assert.equal(tamperedInputState.projectName, '  拒絕前保留案  ', `${interactionLabel} ${tool.key} stale-fingerprint input tamper restores raw project text`);
                assert.ok(tamperedInputState.jsonStatus.includes('重現失敗') && tamperedInputState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} tampered input with stale fingerprint is rejected and rolled back`);
                const missingEngineState = await evaluate(client, sessionId, columnCoverRejectedJsonImportExpression(exportState.payload, 'engine-missing', 'invalid'));
                assert.equal(missingEngineState.sectionWidthMm, '', `${interactionLabel} ${tool.key} missing-engine import preserves invalid raw width`);
                assert.equal(missingEngineState.projectName, '  拒絕前保留案  ', `${interactionLabel} ${tool.key} missing-engine import preserves raw project text`);
                assert.ok(missingEngineState.jsonStatus.includes('缺少計算引擎版本') && missingEngineState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} missing engine identity is rejected`);
                const mismatchedEngineState = await evaluate(client, sessionId, columnCoverRejectedJsonImportExpression(exportState.payload, 'engine', 'invalid'));
                assert.equal(mismatchedEngineState.sectionWidthMm, '', `${interactionLabel} ${tool.key} mismatched-engine import preserves invalid raw width`);
                assert.equal(mismatchedEngineState.projectName, '  拒絕前保留案  ', `${interactionLabel} ${tool.key} mismatched-engine import preserves raw project text`);
                assert.ok(mismatchedEngineState.jsonStatus.includes('計算引擎版本不符') && mismatchedEngineState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} mismatched engine identity is rejected`);
              }
              if (tool.key === 'cable-tension-frequency') {
                const wrongVersionState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'version'));
                assert.equal(wrongVersionState.effectiveLengthM, '77', `${interactionLabel} ${tool.key} wrong-version import preserves effective length`);
                assert.equal(wrongVersionState.massPerLengthKgM, '17', `${interactionLabel} ${tool.key} wrong-version import preserves mass`);
                assert.equal(wrongVersionState.projectName, '鋼索拒絕前保留案', `${interactionLabel} ${tool.key} wrong-version import preserves project`);
                assert.ok(wrongVersionState.jsonStatus.includes('工具版本不符'), `${interactionLabel} ${tool.key} wrong-version import is rejected`);
                const wrongFingerprintState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'fingerprint'));
                assert.equal(wrongFingerprintState.effectiveLengthM, '77', `${interactionLabel} ${tool.key} wrong-fingerprint import rolls back effective length`);
                assert.equal(wrongFingerprintState.projectName, '鋼索拒絕前保留案', `${interactionLabel} ${tool.key} wrong-fingerprint import rolls back project`);
                assert.ok(wrongFingerprintState.jsonStatus.includes('重現失敗') && wrongFingerprintState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} wrong-fingerprint import is rejected and rolled back`);
                const missingIdentityState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'identity-missing', 'invalid'));
                assert.equal(missingIdentityState.effectiveLengthM, '', `${interactionLabel} ${tool.key} missing-identity import preserves invalid raw length`);
                assert.equal(missingIdentityState.massPerLengthKgM, '', `${interactionLabel} ${tool.key} missing-identity import preserves invalid raw mass`);
                assert.equal(missingIdentityState.projectName, '  鋼索拒絕前保留案  ', `${interactionLabel} ${tool.key} missing-identity import preserves raw project text`);
                assert.ok(missingIdentityState.jsonStatus.includes('缺少案件 schema') && missingIdentityState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} missing schema/tool identity is rejected`);
                const tamperedInputState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'input-tamper', 'invalid'));
                assert.equal(tamperedInputState.effectiveLengthM, '', `${interactionLabel} ${tool.key} stale-fingerprint input tamper restores invalid raw length`);
                assert.equal(tamperedInputState.massPerLengthKgM, '', `${interactionLabel} ${tool.key} stale-fingerprint input tamper restores invalid raw mass`);
                assert.equal(tamperedInputState.projectName, '  鋼索拒絕前保留案  ', `${interactionLabel} ${tool.key} stale-fingerprint input tamper restores raw project text`);
                assert.ok(tamperedInputState.jsonStatus.includes('重現失敗') && tamperedInputState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} tampered input with stale fingerprint is rejected and rolled back`);
                const booleanInputState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'input-boolean', 'invalid'));
                assert.equal(booleanInputState.effectiveLengthM, '', `${interactionLabel} ${tool.key} boolean input replay restores invalid raw length`);
                assert.equal(booleanInputState.massPerLengthKgM, '', `${interactionLabel} ${tool.key} boolean input replay restores invalid raw mass`);
                assert.equal(booleanInputState.projectName, '  鋼索拒絕前保留案  ', `${interactionLabel} ${tool.key} boolean input replay restores raw project text`);
                assert.ok(booleanInputState.jsonStatus.includes('effectiveLengthM') && booleanInputState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} boolean numeric replay fails closed and rolls back`);
                const objectInputState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'input-object', 'invalid'));
                assert.equal(objectInputState.effectiveLengthM, '', `${interactionLabel} ${tool.key} object input replay restores invalid raw length`);
                assert.equal(objectInputState.massPerLengthKgM, '', `${interactionLabel} ${tool.key} object input replay restores invalid raw mass`);
                assert.equal(objectInputState.projectName, '  鋼索拒絕前保留案  ', `${interactionLabel} ${tool.key} object input replay restores raw project text`);
                assert.ok(objectInputState.jsonStatus.includes('massPerLengthKgM') && objectInputState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} object numeric replay fails closed and rolls back`);
                const nonintegerModeState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'mode-noninteger', 'invalid'));
                assert.equal(nonintegerModeState.effectiveLengthM, '', `${interactionLabel} ${tool.key} noninteger mode replay restores invalid raw length`);
                assert.equal(nonintegerModeState.massPerLengthKgM, '', `${interactionLabel} ${tool.key} noninteger mode replay restores invalid raw mass`);
                assert.equal(nonintegerModeState.firstMode, '1', `${interactionLabel} ${tool.key} noninteger mode replay preserves prior mode`);
                assert.equal(nonintegerModeState.projectName, '  鋼索拒絕前保留案  ', `${interactionLabel} ${tool.key} noninteger mode replay restores raw project text`);
                assert.ok(nonintegerModeState.jsonStatus.includes('正安全整數') && nonintegerModeState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} noninteger mode replay fails closed and rolls back`);
                const missingEngineState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'engine-missing', 'invalid'));
                assert.equal(missingEngineState.effectiveLengthM, '', `${interactionLabel} ${tool.key} missing-engine import preserves invalid raw length`);
                assert.equal(missingEngineState.projectName, '  鋼索拒絕前保留案  ', `${interactionLabel} ${tool.key} missing-engine import preserves raw project text`);
                assert.ok(missingEngineState.jsonStatus.includes('缺少計算引擎版本') && missingEngineState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} missing engine identity is rejected`);
                const mismatchedEngineState = await evaluate(client, sessionId, cableTensionRejectedJsonImportExpression(exportState.payload, 'engine', 'invalid'));
                assert.equal(mismatchedEngineState.effectiveLengthM, '', `${interactionLabel} ${tool.key} mismatched-engine import preserves invalid raw length`);
                assert.equal(mismatchedEngineState.projectName, '  鋼索拒絕前保留案  ', `${interactionLabel} ${tool.key} mismatched-engine import preserves raw project text`);
                assert.ok(mismatchedEngineState.jsonStatus.includes('計算引擎版本不符') && mismatchedEngineState.jsonStatus.includes('已保留原輸入'), `${interactionLabel} ${tool.key} mismatched engine identity is rejected`);
              }
            }
            if (tool.key === 'earth-pressure') {
              const wallTypeState = await evaluate(client, sessionId, earthWallTypeExpression());
              assert.equal(wallTypeState.value, 'gravity', `${interactionLabel} ${tool.key} gravity wall type selection`);
              assert.ok(wallTypeState.outputText.includes('重力式工作輸出'), `${interactionLabel} ${tool.key} gravity output`);
              assert.ok(wallTypeState.outputText.includes('自重與抗傾覆'), `${interactionLabel} ${tool.key} gravity output groups`);
              assert.ok(wallTypeState.diagramText.includes('重力式擋土牆'), `${interactionLabel} ${tool.key} gravity diagram label`);
              assert.ok(wallTypeState.diagramText.includes('重力式塊體'), `${interactionLabel} ${tool.key} gravity wall body`);
              assert.ok(wallTypeState.modelSummary.includes('重力式擋土牆'), `${interactionLabel} ${tool.key} gravity model summary`);
            }
            if (tool.reportMode === true) {
              const replayImportState = await evaluate(client, sessionId, jsonImportExpression(tool, exportState.payload));
              if (tool.key === 'foundation-local') assertFoundationJsonImportState(replayImportState, `${interactionLabel} report replay`);
              if (tool.key === 'equipment-load') assertEquipmentJsonImportState(replayImportState, `${interactionLabel} report replay`);
              if (tool.key === 'earth-pressure') assertEarthJsonImportState(replayImportState, `${interactionLabel} report replay`);
              if (tool.key === 'floor-slab-westergaard') assertFloorSlabJsonImportState(replayImportState, `${interactionLabel} report replay`);
              if (tool.key === 'rc-column-cover-deviation') assertColumnCoverJsonImportState(replayImportState, `${interactionLabel} report replay`);
              if (tool.key === 'cable-tension-frequency') assertCableTensionJsonImportState(replayImportState, `${interactionLabel} report replay`);
              if (tool.key === 'concrete-strength-ndt') {
                const resetState = await evaluate(client, sessionId, ndtRestoreOriginalExportImportExpression(exportState.payload));
                assert.equal(resetState.ok, true, interactionLabel + ' NDT original export re-import recalculates');
                assert.ok(resetState.jsonStatus.trim().length > 0, interactionLabel + ' NDT original export re-import reports fresh JSON status');
                assert.equal(resetState.projectName, exportState.payload?.project?.name || '', interactionLabel + ' NDT original export re-import restores source project name');
                assert.deepStrictEqual(
                  canonicalizeJson(resetState.input),
                  canonicalizeJson(exportState.payload?.input),
                  interactionLabel + ' NDT original export re-import restores every original input'
                );
              }
              const replayExportState = await evaluate(client, sessionId, jsonExportExpression('preserve'));
              assert.equal(replayExportState.downloadCount, 1, `${interactionLabel} ${tool.key} report replay JSON click count`);
              assert.equal(replayExportState.blobCount, 1, `${interactionLabel} ${tool.key} report replay JSON blob count`);
              assert.equal(replayExportState.payload?.tool?.id, tool.key, `${interactionLabel} ${tool.key} report replay JSON tool identity`);
              const expectedReplayProjectName = tool.key === 'concrete-strength-ndt'
                ? (exportState.payload?.project?.name || '')
                : '\u56de\u8b80\u6e2c\u8a66\u6848';
              assert.equal(replayExportState.payload?.project?.name, expectedReplayProjectName, interactionLabel + ' ' + tool.key + ' report replay JSON project identity');
              if (tool.key === 'cable-tension-frequency') {
                assert.equal(replayExportState.payload?.input?.effectiveLengthBasis, '現場量測紀錄 CT-E2E-01：兩端有效振動固定點間距', `${interactionLabel} ${tool.key} replay keeps effective-length basis`);
                assert.equal(replayExportState.payload?.input?.massBasis, '製造商型錄 CT-E2E-01：含護套整體單位長質量', `${interactionLabel} ${tool.key} replay keeps mass basis`);
                assert.equal(replayExportState.payload?.input?.frequencyBasis, '現場量測計畫 CT-E2E-01：FFT 與振型節點辨識紀錄', `${interactionLabel} ${tool.key} replay keeps frequency basis`);
                assert.equal(replayExportState.payload?.input?.harmonicToleranceBasis, '量測計畫 CT-E2E-01：諧波偏差容許值 3%', `${interactionLabel} ${tool.key} replay keeps harmonic criterion basis`);
                assert.equal(replayExportState.payload?.input?.targetTensionBasis, '張拉計畫 CT-E2E-01：目標索力 120 kN 與容許差 2%', `${interactionLabel} ${tool.key} replay keeps target criterion basis`);
                assert.equal(replayExportState.payload?.result?.target?.tolerancePct, 2, `${interactionLabel} ${tool.key} replay target tolerance`);
                assert.ok(Math.abs(replayExportState.payload.result.target.lowerKn - 117.6) <= 1e-9, `${interactionLabel} ${tool.key} replay target lower bound`);
                assert.ok(Math.abs(replayExportState.payload.result.target.upperKn - 122.4) <= 1e-9, `${interactionLabel} ${tool.key} replay target upper bound`);
                assert.equal(replayExportState.payload?.result?.target?.passed, true, `${interactionLabel} ${tool.key} replay target branch passes`);
              }
              const replayComparison = assertLocalQuickReplayPayload(
                exportState.payload,
                replayExportState.payload,
                tool,
                `${interactionLabel} report replay`
              );
              const sourceJsonName = `${tool.key}-replay-source.json`;
              const sourceJsonPath = path.join(renderedEvidenceDir, sourceJsonName);
              const sourceJsonText = `${JSON.stringify(exportState.payload, null, 2)}\n`;
              fs.mkdirSync(renderedEvidenceDir, { recursive: true });
              fs.writeFileSync(sourceJsonPath, sourceJsonText, 'utf8');
              const sourceJsonSha256 = crypto.createHash('sha256').update(sourceJsonText, 'utf8').digest('hex');
              const detailedReportState = await evaluate(client, sessionId, reportExpression('detailed'));
              const detailedPlaceholderReportState = await evaluate(client, sessionId, reportExpression('detailed', 'placeholder'));
              assertReportState(detailedReportState, tool, interactionLabel, 'detailed');
              assertPlaceholderReportState(detailedPlaceholderReportState, tool, `${interactionLabel} placeholder`, 'detailed');
              const summaryReportState = await evaluate(client, sessionId, reportExpression('summary'));
              const summaryPlaceholderReportState = await evaluate(client, sessionId, reportExpression('summary', 'placeholder'));
              assertReportState(summaryReportState, tool, interactionLabel, 'summary');
              assertPlaceholderReportState(summaryPlaceholderReportState, tool, `${interactionLabel} placeholder`, 'summary');
              textExportRecords.push(await verifyGovernedTextExport(client, {
                html: detailedReportState.html,
                outputDir: textExportOutputDir,
                tool,
                label: `${interactionLabel} ${tool.key}`,
                requiredNeedles: tool.key === 'cable-tension-frequency'
                  ? ['容許差 ±2.00%', '上下限 117.600–122.400 kN', '張拉計畫 CT-E2E-01：目標索力 120 kN 與容許差 2%']
                  : tool.key === 'concrete-strength-ndt'
                    ? ['預設值為假設，需技師確認', '回彈法', '超音波法', '鑽心法', '內部審閱 assist']
                    : [],
              }));
              if (tool.key === 'equipment-load') {
                const eccentricState = await evaluate(client, sessionId, equipmentEccentricReactionExpression(0.2, -0.1));
                assert.equal(eccentricState.mode, 'eccentric-rectangular-4', `${interactionLabel} equipment eccentric mode selected`);
                assert.equal(eccentricState.eccentricFieldsHidden, false, `${interactionLabel} equipment eccentric fields visible`);
                assert.equal(eccentricState.supportCount, '4', `${interactionLabel} equipment eccentric mode fixes four supports`);
                assert.equal(eccentricState.supportCountReadOnly, true, `${interactionLabel} equipment eccentric support count locked`);
                assert.ok(eccentricState.banner.includes('檢核通過'), `${interactionLabel} equipment eccentric passing banner`);
                assert.ok(eccentricState.metrics.includes('5.78') && eccentricState.metrics.includes('2.47'), `${interactionLabel} equipment eccentric maximum/minimum reactions: ${eccentricState.metrics}`);
                assert.ok(eccentricState.checks.includes('無拉力') && eccentricState.checks.includes('0.200'), `${interactionLabel} equipment eccentric no-uplift check`);
                ['R1=', 'R2=', 'R3=', 'R4=', 'CG'].forEach(needle => {
                  assert.ok(eccentricState.diagram.includes(needle), `${interactionLabel} equipment eccentric diagram includes ${needle}`);
                });
                assert.ok(eccentricState.steps.includes('Ri = W/n') && eccentricState.steps.includes('Rmax'), `${interactionLabel} equipment eccentric calculation steps`);
                const eccentricReportState = await evaluate(client, sessionId, reportExpression('detailed'));
                assertReportState(eccentricReportState, tool, `${interactionLabel} eccentric reaction`, 'detailed');
                ['矩形四支點', 'R1', 'R2', 'R3', 'R4', 'Rmax', 'Rmin', 'ΣRi'].forEach(needle => {
                  assert.ok(eccentricReportState.html.includes(needle), `${interactionLabel} equipment eccentric report includes ${needle}`);
                });
                ['Ppoint', '設備局部荷重初步通過'].forEach(needle => {
                  assert.equal(eccentricReportState.html.includes(needle), false, `${interactionLabel} equipment eccentric report excludes stale ${needle}`);
                });
                const eccentricEvidence = await renderAndValidateReportPdf(client, {
                  html: eccentricReportState.html,
                  outputDir: renderedEvidenceDir,
                  artifactName: 'equipment-load-eccentric-reaction-report',
                  label: 'equipment-load eccentric reaction report',
                  renderer: 'local-quick-equipment-eccentric',
                  contentBoundaryProfile: 'traceable-calculation-book',
                  titleNeedle: tool.reportTitleNeedle,
                  projectNeedle: '計畫：',
                  requiredNeedles: [tool.reportTitleNeedle, '計畫：', '矩形四支點', 'Rmax', 'Rmin', '文件狀態：內部審閱', '計算指紋'],
                  forbiddenNeedles: ['DRAFT', 'Ppoint'],
                });
                renderedEvidenceRecords.push({
                  key: 'equipment-load-eccentric-reaction',
                  renderer: eccentricEvidence.renderer,
                  artifact: path.basename(eccentricEvidence.pdfPath),
                  evidence: path.basename(eccentricEvidence.evidencePath),
                  pageCount: eccentricEvidence.pdf.pageCount,
                  textLength: eccentricEvidence.pdf.textLength,
                });
                const upliftState = await evaluate(client, sessionId, equipmentEccentricReactionExpression(0.8, 0.2));
                assert.ok(upliftState.banner.includes('檢核不通過'), `${interactionLabel} equipment uplift banner fails`);
                assert.ok(upliftState.metrics.includes('-0.83'), `${interactionLabel} equipment uplift shows negative reaction`);
                assert.ok(upliftState.checks.includes('0.600') && upliftState.checks.includes('> 0.500'), `${interactionLabel} equipment uplift check exceeds no-tension envelope: ${upliftState.checks}`);
                assert.ok(upliftState.bannerClass.includes('fail'), `${interactionLabel} equipment uplift uses failure state`);
                assert.ok(upliftState.readiness.includes('僅可產生內部檢討版') && upliftState.readiness.includes('暫勿作附件'), `${interactionLabel} equipment uplift blocks approval readiness`);
                const restoredEquipmentState = await evaluate(client, sessionId, jsonImportExpression(tool, exportState.payload));
                assertEquipmentJsonImportState(restoredEquipmentState, `${interactionLabel} eccentric restore`);
              }
              const blockedReportState = await evaluate(client, sessionId, reportExpression('detailed', 'complete', 'failed', tool.key));
              if (tool.key === 'concrete-strength-ndt') {
                assert.equal(blockedReportState.calculationOk, false, `${interactionLabel} NDT rejects L/D below one`);
                assert.equal(blockedReportState.formalAttachmentEligible, false, `${interactionLabel} NDT failed data never gains attachment eligibility`);
                assert.equal(blockedReportState.openCount, 0, `${interactionLabel} NDT refuses to generate a report for invalid inputs`);
                assert.equal(blockedReportState.pageReadinessLevel, 'blocked', `${interactionLabel} NDT invalid inputs block readiness`);
                assert.ok(blockedReportState.banner.includes('拒絕計算') || blockedReportState.banner.includes('待確認'), `${interactionLabel} NDT failure is stated on the page`);
              } else {
                assertReportState(blockedReportState, tool, `${interactionLabel} failed calculation`, 'detailed');
              }
              assert.equal(blockedReportState.pageReadinessLevel, 'blocked', `${interactionLabel} ${tool.key} failed calculation blocks attachment readiness`);
              assert.equal(blockedReportState.documentClass, 'internal-review', `${interactionLabel} ${tool.key} failed calculation remains printable internal review`);
              const detailedEvidence = await renderAndValidateReportPdf(client, {
                html: detailedReportState.html,
                outputDir: renderedEvidenceDir,
                artifactName: `${tool.key}-detailed-report`,
                label: `${tool.key} detailed report`,
                renderer: 'local-quick-detailed',
                contentBoundaryProfile: 'traceable-calculation-book',
                titleNeedle: tool.reportTitleNeedle,
                projectNeedle: '計畫：',
                requiredNeedles: [
                  tool.reportTitleNeedle,
                  '計畫：',
                  ...(tool.reportNeedles || []),
                  ...(tool.key === 'cable-tension-frequency'
                    ? ['容許差 ±2.00%', '上下限 117.600–122.400 kN', '張拉計畫 CT-E2E-01：目標索力 120 kN 與容許差 2%']
                    : []),
                  ...(tool.key === 'concrete-strength-ndt'
                    ? ['回彈法', '超音波法', '鑽心法', '預設值為假設，需技師確認', '數值彙整，非獨立試體母體']
                    : []),
                  '文件狀態：內部審閱',
                  '計算指紋',
                ],
                forbiddenNeedles: tool.key === 'concrete-strength-ndt' ? ['DRAFT', '核可作為正式附件'] : ['DRAFT'],
              });
              const calculationFingerprint = calculationFingerprintFromReport(
                detailedReportState.html,
                `${interactionLabel} ${tool.key}`
              );
              assert.ok(
                detailedEvidence.pdf.visibleText.text.includes(calculationFingerprint),
                `${interactionLabel} ${tool.key} rendered PDF contains replay calculation fingerprint`
              );
              if (tool.key === 'concrete-strength-ndt') {
                for (const needle of ['回彈法', '超音波法', '鑽心法', '預設值為假設，需技師確認']) {
                  assert.ok(detailedEvidence.pdf.visibleText.text.includes(needle), `${interactionLabel} NDT rendered PDF reconciles ${needle}`);
                }
                assert.equal(detailedEvidence.pdf.visibleText.text.includes('核可作為正式附件'), false, `${interactionLabel} NDT rendered PDF never grants attachment approval`);
                assert.ok(replayComparison.verifiedAssertionCount > 80, `${interactionLabel} NDT JSON-to-PDF reconciliation covers the full input and result`);
              }
              renderedEvidenceRecords.push({
                key: tool.key,
                renderer: detailedEvidence.renderer,
                artifact: path.basename(detailedEvidence.pdfPath),
                evidence: path.basename(detailedEvidence.evidencePath),
                pageCount: detailedEvidence.pdf.pageCount,
                textLength: detailedEvidence.pdf.textLength,
                calculationFingerprint,
                resultReconciliation: {
                  schemaVersion: 1,
                  strategy: 'local-quick-json-replay-to-pdf-hash',
                  caseId: tool.key,
                  sourceJson: sourceJsonName,
                  sourceJsonSha256,
                  ...replayComparison,
                  calculationFingerprint,
                  pdfSha256: detailedEvidence.artifactSha256,
                  pass: true,
                },
              });
              const internalEvidence = await renderAndValidateReportPdf(client, {
                html: detailedPlaceholderReportState.html,
                outputDir: renderedEvidenceDir,
                artifactName: `${tool.key}-internal-review-report`,
                label: `${tool.key} placeholder internal-review report`,
                renderer: 'local-quick-internal-review',
                contentBoundaryProfile: 'traceable-calculation-book',
                titleNeedle: tool.reportTitleNeedle,
                requiredNeedles: [tool.reportTitleNeedle, '文件狀態：內部審閱', '計算指紋', ...(tool.reportNeedles || [])],
                forbiddenNeedles: tool.key === 'concrete-strength-ndt' ? ['DRAFT', '核可作為正式附件'] : ['DRAFT'],
              });
              renderedEvidenceRecords.push({
                key: `${tool.key}-internal-review-boundary`,
                renderer: internalEvidence.renderer,
                artifact: path.basename(internalEvidence.pdfPath),
                evidence: path.basename(internalEvidence.evidencePath),
                pageCount: internalEvidence.pdf.pageCount,
                textLength: internalEvidence.pdf.textLength,
              });
              if (tool.key === 'concrete-strength-ndt') {
                assert.equal(blockedReportState.html, '', `${interactionLabel} NDT invalid values produce no report HTML or PDF evidence`);
              } else {
                const blockedEvidence = await renderAndValidateReportPdf(client, {
                  html: blockedReportState.html,
                  outputDir: renderedEvidenceDir,
                  artifactName: `${tool.key}-blocked-internal-review-report`,
                  label: `${tool.key} failed-check internal-review report`,
                  renderer: 'local-quick-blocked',
                  contentBoundaryProfile: 'traceable-calculation-book',
                  titleNeedle: tool.reportTitleNeedle,
                  projectNeedle: '計畫：',
                  requiredNeedles: [tool.reportTitleNeedle, '計畫：', '文件狀態：內部審閱', '計算指紋', ...(tool.reportNeedles || [])],
                  forbiddenNeedles: ['DRAFT'],
                });
                renderedEvidenceRecords.push({
                  key: `${tool.key}-blocked-boundary`,
                  renderer: blockedEvidence.renderer,
                  artifact: path.basename(blockedEvidence.pdfPath),
                  evidence: path.basename(blockedEvidence.evidencePath),
                  pageCount: blockedEvidence.pdf.pageCount,
                  textLength: blockedEvidence.pdf.textLength,
                });
              }
              if (tool.key === 'foundation-local') {
                const summaryEvidence = await renderAndValidateReportPdf(client, {
                  html: summaryReportState.html,
                  outputDir: renderedEvidenceDir,
                  artifactName: 'shared-summary-layout',
                  label: 'shared local quick summary layout',
                  renderer: 'local-quick-summary',
                  contentBoundaryProfile: 'traceable-calculation-summary',
                  titleNeedle: tool.reportTitleNeedle,
                  projectNeedle: '計畫：',
                  requiredNeedles: [tool.reportTitleNeedle, '計畫：', '文件狀態：內部審閱', '計算指紋', ...(tool.reportNeedles || [])],
                });
                renderedEvidenceRecords.push({
                  key: 'shared-summary-layout',
                  renderer: summaryEvidence.renderer,
                  artifact: path.basename(summaryEvidence.pdfPath),
                  evidence: path.basename(summaryEvidence.evidencePath),
                  pageCount: summaryEvidence.pdf.pageCount,
                  textLength: summaryEvidence.pdf.textLength,
                });
                renderedEvidenceRecords.push({
                  key: 'shared-detailed-layout',
                  renderer: detailedEvidence.renderer,
                  artifact: path.basename(detailedEvidence.pdfPath),
                  evidence: path.basename(detailedEvidence.evidencePath),
                  pageCount: detailedEvidence.pdf.pageCount,
                  textLength: detailedEvidence.pdf.textLength,
                });
              }
              if (tool.key === 'foundation-local' || tool.key === 'earth-pressure') {
                const advancedState = await evaluate(client, sessionId, advancedCapabilityExpression(tool.key));
                const advancedReportState = await evaluate(client, sessionId, reportExpression('detailed'));
                if (tool.key === 'foundation-local') {
                  assert.equal(advancedState.hasSettlement, true, `${interactionLabel} foundation advanced settlement calculation`);
                  const conversion = reportHtmlText(advancedReportState.html)
                    .match(/Se = ([\d.]+) m × 100 cm\/m = ([\d.]+) cm/);
                  assert.ok(conversion, `${interactionLabel} foundation report states the m-to-cm conversion`);
                  assert.ok(Math.abs(Number(conversion[1]) * 100 - Number(conversion[2])) <= 0.006,
                    `${interactionLabel} foundation printed settlement converts consistently within display rounding`);
                  assert.ok(advancedReportState.html.includes('本次計算採用：底壓／偏心、抗滑、抗傾覆、彈性沉陷初估'), `${interactionLabel} foundation report lists selected settlement capability`);
                  assert.equal(advancedReportState.html.includes('沉陷、液化、樁基與土壤互制不在本頁範圍'), false, `${interactionLabel} foundation report does not exclude selected settlement capability`);
                } else {
                  assert.equal(advancedState.useCoulomb, true, `${interactionLabel} earth advanced Coulomb route selected`);
                  assert.equal(advancedState.coulombValid, true, `${interactionLabel} earth advanced Coulomb route valid`);
                  assert.ok(advancedReportState.html.includes('本次每公尺牆長計算採用 Coulomb 主動土壓'), `${interactionLabel} earth report lists selected Coulomb route`);
                  assert.equal(advancedReportState.html.includes('背填坡度、牆背摩擦不在本頁範圍'), false, `${interactionLabel} earth report does not exclude selected Coulomb route`);
                }
              }
            } else {
              const reportState = await evaluate(client, sessionId, reportExpression());
              const placeholderReportState = await evaluate(client, sessionId, reportExpression(null, 'placeholder'));
              assertReportState(reportState, tool, interactionLabel);
              assertPlaceholderReportState(placeholderReportState, tool, `${interactionLabel} placeholder`);
            }
          }
        }
      }
    }

    const expectedRenderedEvidence = [
      ...manifest.tools.map(tool => tool.key),
      'equipment-load-eccentric-reaction',
      'shared-summary-layout',
      'shared-detailed-layout',
    ];
    const renderedSummary = writeEvidenceSummary(
      renderedEvidenceDir,
      'local-quick-tools',
      renderedEvidenceRecords,
      expectedRenderedEvidence
    );
    assert.equal(directPrintRecords.length, manifest.tools.length, 'local quick direct-print PDF coverage');
    assert.equal(textExportRecords.length, manifest.tools.length, 'local quick governed TXT download coverage');
    const directPrintSummaryPath = path.join(directPrintOutputDir, 'local-quick-direct-print-block-summary.json');
    fs.writeFileSync(directPrintSummaryPath, `${JSON.stringify({
      generatedAt: new Date().toISOString(),
      required: manifest.tools.map(tool => tool.key),
      complete: directPrintRecords.map(record => record.key),
      records: directPrintRecords,
      pass: directPrintRecords.length === manifest.tools.length,
    }, null, 2)}\n`, 'utf8');
    const textExportSummaryPath = path.join(textExportOutputDir, 'local-quick-text-export-summary.json');
    fs.writeFileSync(textExportSummaryPath, `${JSON.stringify({
      generatedAt: new Date().toISOString(),
      required: manifest.tools.map(tool => tool.key),
      complete: textExportRecords.map(record => record.key),
      records: textExportRecords,
      pass: textExportRecords.length === manifest.tools.length,
    }, null, 2)}\n`, 'utf8');
    await client.send('Browser.close').catch(() => {});
    await waitForProcessExit(edge, 5000);
    console.log(`local quick browser smoke OK (${manifest.tools.length} tools, ${viewports.length} viewports, clean routes, renderedEvidence=${renderedEvidenceRecords.length}, directPrintBlocks=${directPrintRecords.length}, textExports=${textExportRecords.length}, summary=${renderedSummary.summaryPath})`);
  } finally {
    if (client) client.close();
    if (edge && edge.exitCode === null) {
      edge.kill();
      await waitForProcessExit(edge, 5000);
    }
    if (server) await new Promise(resolve => server.close(resolve));
    await removeDirectoryBestEffort(userDataDir);
  }
}

main().catch(err => {
  console.error(err.stack || err.message || err);
  process.exit(1);
});
