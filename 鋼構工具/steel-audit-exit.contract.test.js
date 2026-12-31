'use strict';
// 獨立於鋼構稽核執行。複製原腳本至隔離資料夾，不讀寫真實稽核狀態。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const cases = ['success', 'warning', '41', '42', '43', '44', '45', 'missing-file', 'missing-summary', 'browser-failure'];
const files = ['app.js', 'calculator.js', 'calculator.smoke-test.js', 'steel-formal.regression-test.js', 'steel-traceability.contract.test.js'];
const labels = ['syntax-app', 'syntax-calculator', 'smoke-test', 'steel-formal-regression-test', 'steel-traceability-contract'];
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const json = file => JSON.parse(read(file));
const write = (file, data) => fs.writeFileSync(file, (file.endsWith('.ps1') ? '\uFEFF' : '') + data);
const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];
const output = path.join(root, 'output/contract/steel-audit-exit');
fs.mkdirSync(output, { recursive: true });
const scratch = fs.mkdtempSync(path.join(output, 'run-'));
const evidence = [];
const platformSource = read(path.join(root, 'audit-all.ps1'));
const verdict = platformSource.match(/^    \$status = \$null\r?\n    if \(Test-Path \$job\.statusPath\)[\s\S]*?^    \$pass = [^\r\n]+/m);
assert.ok(verdict, '須執行現行平台判讀區段');
const caller = path.join(scratch, 'caller.ps1');
write(caller, [
  "$ErrorActionPreference = 'Stop'",
  '$job = @{statusPath = $args[0]}',
  '$record = @{exitCode = [int]$args[1]}',
  verdict[0],
  'if ($pass) { exit 0 } else { exit 1 }'
].join('\n'));

async function invoke(script, more = []) {
  try {
    const result = await run(ps, [...args, script, ...more], { cwd: scratch, timeout: 45000, windowsHide: true });
    return { ...result, code: 0 };
  } catch (error) {
    if (error.killed || !Number.isInteger(error.code)) throw error;
    return error;
  }
}

async function check(id) {
  const dir = path.join(scratch, id, '鋼構工具');
  fs.mkdirSync(dir, { recursive: true });
  const audit = path.join(dir, 'audit-tool.ps1');
  fs.copyFileSync(path.join(__dirname, 'audit-tool.ps1'), audit);
  for (const file of files) {
    if (file === files[2] && id === 'missing-file') continue;
    write(path.join(dir, file), file === files[2] && id === 'warning' ? "console.error('warning-only');" : "console.log('ok');");
  }
  write(path.join(dir, 'sync-formal-core.ps1'), 'param([switch]$Check,[switch]$Quiet)\nif (!$Check) { throw "missing -Check" }');
  write(path.join(dir, 'steel-audit-browser-runner.js'), [
    "const target = process.argv[process.argv.indexOf('--summary-json') + 1];",
    id === 'missing-summary' ? '' : "require('node:fs').writeFileSync(target, JSON.stringify({ summaryLines: ['browser'], records: [{label:'browser'}], failures: [] }));",
    id === 'browser-failure' ? 'process.exit(46);' : ''
  ].join('\n'));
  const wrapper = path.join(dir, 'test.ps1');
  const position = Number(id) - 41;
  // 僅在此子程序攔截指定檔名。每次都執行真正的 node.exe，含 --check 的兩個反例。
  write(wrapper, [
    "$ErrorActionPreference = 'Stop'",
    "if ($PSVersionTable.PSVersion.ToString(2) -ne '5.1') { throw 'Windows PowerShell 5.1 required' }",
    'function node {',
    '  $file = Split-Path -Leaf $args[0]',
    "  if ($args[0] -eq '--check') { $file = Split-Path -Leaf $args[1] }",
    '  Add-Content -LiteralPath "$PSScriptRoot/calls.txt" -Value $file -Encoding UTF8',
    files[position] ? "  if ($file -eq '" + files[position] + "') { & node.exe -e \"console.log('injected-" + id + "');process.exit(" + id + ")\"; return }" : '',
    '  & node.exe @args',
    '}',
    '& "$PSScriptRoot/audit-tool.ps1" -Quiet'
  ].join('\n'));
  const child = await invoke(wrapper);
  write(path.join(dir, 'process.log'), child.stdout + child.stderr);
  const folder = path.join(dir, 'output/audit');
  const statusFile = path.join(folder, 'audit-status.json');
  const status = json(statusFile);
  const summary = json(path.join(folder, 'audit-summary.json'));
  const history = path.join(folder, 'history', status.runId);
  const calls = read(path.join(dir, 'calls.txt')).trim().split(/\r?\n/);
  assert.equal(status.runId, summary.runId);
  assert.deepEqual(json(path.join(history, 'audit-summary.json')), summary);
  assert.equal(read(status.lastSummary), read(status.lastHistorySummary));
  assert.equal(fs.existsSync(path.join(folder, 'audit.lock.json')), false);
  const result = { id, code: child.code, pass: status.pass, calls, runId: status.runId, failures: summary.failures, records: summary.records };
  evidence.push(result);
  console.log(id, child.code, status.pass, calls.length);
  const success = id === 'success' || id === 'warning';
  assert.equal(child.code === 0, success, child.stdout + child.stderr);
  assert.equal(status.pass, success);
  assert.equal(status.failureCount, success ? 0 : 1);
  assert.equal(summary.failures.length, status.failureCount);
  const index = id === 'missing-file' ? 2 : position;
  if (Number.isInteger(index)) {
    assert.deepEqual(calls, files.slice(0, index + 1));
    const failure = summary.records.find(r => r.label === labels[index]);
    assert.equal(failure.status, 'fail');
    assert.equal(failure.exitCode, id === 'missing-file' ? 1 : Number(id));
    assert.ok(failure.command.includes(files[index]));
    assert.equal(path.dirname(failure.log), history);
    const log = read(failure.log);
    assert.ok(log.includes('exitCode=' + failure.exitCode));
    if (id !== 'missing-file') assert.ok(log.includes('injected-' + id));
    assert.ok(summary.failures[0].includes(failure.label) && summary.failures[0].includes('exitCode=' + failure.exitCode));
    assert.ok(!summary.records.some(r => r.label === failure.label && r.status === 'pass'));
    assert.ok(!read(status.lastSummary).includes('- ' + failure.label + ': pass'));
  } else {
    assert.deepEqual(calls, [...files, 'steel-audit-browser-runner.js']);
    for (const label of [...labels.slice(2), 'formal-core-sync-check']) {
      assert.ok(summary.records.some(r => r.label === label && r.status === 'pass'));
    }
    if (id === 'missing-summary') assert.match(summary.failures[0], /did not write summary/);
    if (id === 'browser-failure') assert.match(summary.failures[0], /exitCode=46/);
    if (id === 'warning') assert.match(read(path.join(history, 'smoke-test.log')), /warning-only/);
  }
  if (id === 'success' || id === '45') {
    const response = await invoke(caller, [statusFile, String(child.code)]);
    result.platformExit = response.code;
    assert.equal(response.stderr, '');
    assert.equal(response.code, success ? 0 : 1);
    const opposite = await invoke(caller, [statusFile, success ? '1' : '0']);
    assert.equal(opposite.stderr, '');
    assert.equal(opposite.code, 1, '非零配原成功或零配失敗，平台均應拒絕');
  }
}

// 只替換三個子工具。保留平台鎖、執行器、冷卻、重試及摘要判讀。
function checkPlatform(extended) {
  const scratch = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'platform-check-'));
  const hash = f => require('node:crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
  const tools = ['steel', 'rc', 'core'];
  const script = key => key === 'core' ? 'audit-core.ps1' : 'audit-tool.ps1';
  const dir = key => path.join(scratch, key);
  const statusPath = key => path.join(dir(key), 'output/audit/audit-status.json');
  const snap = f => fs.existsSync(f) ? { sha256: hash(f), mtime: fs.statSync(f).mtimeMs } : null;
  const calls = key => path.join(dir(key), 'output/audit/attempts.txt');
  const source = key => path.join(dir(key), { steel: 'plate-check.html', rc: 'shared/common.js', core: 'core/wind-report.js' }[key]);
  const log = { scratch, synthetic: true, results: [] };
  for (const f of ['audit-all.ps1', 'platform-audit-preflight.ps1', 'refresh-platform-status.ps1', '結構工具箱/tools/preflight-process-ownership.ps1']) {
    put(path.join(scratch, f), fs.readFileSync(path.join(root, f)));
  }
  const child = String.raw`param([switch]$Quiet)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$key = Split-Path $root -Leaf
$base = Join-Path $root 'output\audit'
[void][IO.Directory]::CreateDirectory($base)
$calls = Join-Path $base 'attempts.txt'
$mode = [Environment]::GetEnvironmentVariable("TEST_$key")
Add-Content $calls $mode
$statusPath = Join-Path $base 'audit-status.json'
if ($mode -eq 'silent') { return }
if ($mode -eq 'touch') { (Get-Item $statusPath).LastWriteTime = Get-Date; return }
$count = @(Get-Content $calls | Where-Object { $_ -eq $mode }).Count
if ($mode -eq 'retry-ok' -and $count -eq 1) { throw 'spawn EPERM' }
if ($mode -eq 'retry-fail') { throw 'spawn EPERM' }
if ($mode -eq 'changed') { Add-Content $PSCommandPath '# source changed' }
if ($mode -eq 'retry-stale' -and $count -gt 1) { return }
$id = Get-Date -Format 'yyyyMMdd-HHmmss'
$hist = Join-Path $base "history\$id"
[void][IO.Directory]::CreateDirectory($hist)
$date = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
$md = Join-Path $base 'audit-summary.md'
$hm = Join-Path $hist 'audit-summary.md'
$summary = [ordered]@{generatedAt=$date;root=$root;runId=$id;failures=@();records=@(@{label='synthetic';exitCode=0})}
$status = [ordered]@{generatedAt=$date;root=$root;runId=$id;pass=$true;failureCount=0;lastSummary=$md;lastHistorySummary=$hm}
if ($mode -eq 'mismatch') { $summary.runId = '20000101-000000' }
if ($mode -eq 'failure') { $status.failureCount = 1 }
if ($mode -eq 'bad-summary') { $summary.failures = @('failed') }
if ($mode -eq 'foreign') { $status.lastHistorySummary = Join-Path (Split-Path $root) "$(if ($key -eq 'steel') { 'rc' } else { 'steel' })\output\audit\audit-summary.md" }
foreach ($folder in @($base, $hist)) {
  $summary | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $folder 'audit-summary.json') -Encoding UTF8
  @('# Synthetic audit', "- generatedAt: $date", "- root: $root", "- runId: $id") | Set-Content (Join-Path $folder 'audit-summary.md') -Encoding UTF8
}
if ($mode -eq 'missing') { Remove-Item -LiteralPath (Join-Path $hist 'audit-summary.json') }
$status | ConvertTo-Json -Depth 6 | Set-Content $statusPath -Encoding UTF8
if ($mode -eq 'nonzero') { exit 37 }
if ($mode -eq 'retry-stale') { throw 'spawn EPERM' }
`;
  for (const key of tools) {
    put(source(key), 'fixture');
    put(path.join(dir(key), script(key)), '\uFEFF' + child);
  }
  put(path.join(dir('rc'), 'shared/report.js'), 'fixture');

  function snapshots() {
    return tools.map(key => {
      const f = statusPath(key);
      const status = fs.existsSync(f) && json(f);
      return { key, source: snap(source(key)), status: snap(f), id: status.runId,
        current: status && snap(status.lastSummary), history: status && snap(status.lastHistorySummary),
        historyJson: status && snap(path.join(dir(key), 'output/audit/history', status.runId, 'audit-summary.json')),
        calls: fs.existsSync(calls(key)) ? read(calls(key)).trim().split(/\r?\n/).length : 0 };
    });
  }
  function run(name, entry, modes) {
    const before = snapshots();
    const start = new Date().toISOString();
    const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(scratch, entry === 'direct' ? 'audit-all.ps1' : 'platform-audit-preflight.ps1'), '-Quiet'];
    if (entry === 'forced') args.push('-Force');
    const env = { ...process.env };
    for (const [i, key] of tools.entries()) env['TEST_' + key] = modes[i] || 'new';
    const result = require('node:child_process').spawnSync(ps, args, { cwd: scratch, windowsHide: true, env, encoding: 'utf8' });
    if (result.error) throw result.error;
    put(path.join(scratch, name + '.stdout'), result.stdout);
    put(path.join(scratch, name + '.stderr'), result.stderr);
    const summary = json(path.join(scratch, 'output/audit/platform-summary.json'));
    const decision = entry !== 'direct' && json(path.join(scratch, 'output/preflight/platform-audit-decision.json'));
    const x = { name, entry, modes, start, end: new Date().toISOString(), exit: result.status, pass: summary.pass, runId: summary.runId,
      mode: decision.mode, reused: decision.reused, error: decision.error, reasons: decision.reasons, before, after: snapshots(),
      components: summary.records.map(r => ({ key: r.key, id: r.runId, pass: r.pass, code: r.exitCode, reason: r.reason })),
      failures: summary.failures };
    log.results.push(x);
    put(path.join(scratch, 'results.json'), JSON.stringify(log, null, 2));
    console.log(name, x.exit, x.pass, x.components.map(r => r.pass), x.runId);
    if (entry !== 'direct') {
      assert.equal(x.reused, entry === 'reuse', result.stderr);
      if (x.exit) assert.ok(decision.error, result.stderr);
    }
    assert(!fs.existsSync(path.join(scratch, 'output/audit/platform-audit.lock.json')));
    return x;
  }
  console.log('platform evidence:', scratch);
  function checkRun(name, entry, modes = []) {
    const result = run(name, entry, modes);
    const pass = modes.every(mode => ['new', 'retry-ok'].includes(mode));
    assert.equal(result.pass, pass, name);
    assert.equal(result.exit, pass ? 0 : 1, name);
    assert.equal(result.components.length, 3);
    for (const [i, key] of tools.entries()) {
      const mode = modes[i] || 'new';
      const row = result.components[i], old = result.before[i], next = result.after[i];
      const expected = ['new', 'retry-ok'].includes(mode);
      assert.equal(row.key, key);
      assert.equal(row.pass, expected, key + ' ' + mode);
      if (!expected) assert.ok(row.reason && result.failures.some(f => f.startsWith(key + ':') && f.includes(row.reason)));
      if (entry === 'reuse') { assert.deepEqual(next, old); continue; }
      assert.equal(next.calls - old.calls, mode === 'retry-fail' ? 3 : mode.startsWith('retry-') ? 2 : 1);
      if (expected) assert.notEqual(next.id, old.id);
      if (mode === 'nonzero') assert.equal(row.code, 37);
      if (mode === 'silent' || mode === 'touch') {
        assert.equal(row.code, 0);
        assert.equal(next.status.sha256, old.status.sha256);
        assert.equal(next.id, old.id);
        assert.deepEqual(next.historyJson, old.historyJson);
        assert.equal(next.status.mtime === old.status.mtime, mode === 'silent');
      }
    }
  }
  checkRun('fresh', 'forced');
  checkRun('reuse', 'reuse');
  checkRun('stale', 'direct', ['silent']);
  checkRun('forced-stale', 'forced', ['new', 'silent', 'touch']);
  if (extended) {
    for (const mode of ['touch', 'silent', 'mismatch', 'missing', 'failure', 'foreign', 'bad-summary', 'changed', 'nonzero']) {
      checkRun(mode, 'forced', tools.map(() => mode));
    }
    checkRun('restore', 'forced');
    const refresh = path.join(scratch, 'refresh-platform-status.ps1');
    const original = fs.readFileSync(refresh);
    put(refresh, 'param([switch]$Quiet)\nexit 13\n');
    const failed = run('failed-refresh', 'refresh-error', []);
    assert.equal(failed.exit, 1);
    assert.equal(failed.mode, 'reuse-status');
    assert.match(failed.error, /refresh failed/);
    assert.deepEqual(failed.before, failed.after);
    put(refresh, original);
    checkRun('recover', 'auto');
    for (const [i, key] of tools.entries()) {
      fs.appendFileSync(source(key), ' changed');
      checkRun('invalidated-' + key, 'auto', tools.map((_, j) => i === j ? 'silent' : 'new'));
      checkRun('refresh-' + key, 'auto');
    }
    const stamp = fs.statSync(source('steel'));
    fs.appendFileSync(source('steel'), ' preserved time');
    fs.utimesSync(source('steel'), stamp.atime, stamp.mtime);
    checkRun('restored-mtime', 'auto', ['silent']);
    assert.ok(log.results.at(-1).reasons.includes('steel: source hash changed'));
    checkRun('retry', 'forced', ['retry-ok', 'retry-stale', 'retry-fail']);
  }
}

async function main() {
  if (process.argv.includes('--platform-matrix')) return checkPlatform(true);
  // audit-tool.ps1 固定查詢 8123。只提供本測試的回應，遇占用即失敗。
  const server = http.createServer((req, res) => res.end('fixture'));
  await new Promise((resolve, reject) => server.once('error', reject).listen(8123, '127.0.0.1', resolve));
  try {
    for (const id of cases) await check(id);
  } finally {
    await new Promise(resolve => server.close(resolve));
    write(path.join(scratch, 'evidence.json'), JSON.stringify(evidence, null, 2));
    console.log('evidence:', scratch);
  }
  checkPlatform(false);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
