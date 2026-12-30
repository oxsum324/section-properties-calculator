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

async function main() {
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
}
main().catch(error => { console.error(error); process.exitCode = 1; });
