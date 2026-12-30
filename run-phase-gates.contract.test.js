const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname);
const runnerPath = path.join(root, 'run-phase-gates.ps1');
const dispatchPath = path.join(root, '_tmp', '派工', '小工具優化派工指示-20261008-V3.md');
const manifestPath = path.join(root, 'phase-gates.commands.json');

assert.ok(fs.existsSync(runnerPath), 'run-phase-gates.ps1 must exist');
assert.ok(fs.existsSync(manifestPath), 'phase-gates.commands.json must exist');

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.schemaVersion, 1, 'phase gate manifest schemaVersion must be 1');
assert.ok(Array.isArray(manifest.commands) && manifest.commands.every((command) => typeof command === 'string' && command.trim()), 'manifest commands must be non-empty strings');
const expectedCommands = manifest.commands;
assert.equal(expectedCommands.length, 37, 'phase gate manifest must contain 37 commands');
assert.deepEqual(expectedCommands.slice(29, 32), [
  'node 結構工具箱/tools/nav/tool-chrome-build.contract.test.js',
  'node 結構工具箱/tools/nav/family-pages.contract.test.js',
  'node 結構工具箱/tools/design/design-tokens.contract.test.js',
], 'commands 30-32 must be the round-1 navigation and design contracts in order');
assert.deepEqual(expectedCommands.slice(32, 34), [
  'node 結構工具箱/tools/design/tool-shell.contract.test.js',
  'node 鋼筋混凝土/tools/column-app-extraction.contract.test.js',
], 'commands 33-34 must be the round-2 first-screen and column extraction contracts in order');
assert.deepEqual(expectedCommands.slice(26, 29), [
  'node 結構工具箱/tools/regulatory-data.contract.test.js',
  'node 結構工具箱/tools/sync-home-update-dates.js --check',
  'node tool-page-a11y-build.contract.test.js',
], 'commands 27-29 must preserve the regulatory, homepage-date and generated a11y checks in order');
assert.deepEqual(expectedCommands.slice(34, 36), [
  'node 結構工具箱/tools/delivery-artifacts.contract.test.js',
  'node 結構工具箱/tools/release-readiness.contract.test.js',
], 'commands 35-36 must preserve delivery-artifacts and release-readiness in order');
assert.equal(expectedCommands[36], 'node 鋼構工具/steel-audit-exit.contract.test.js', 'command 37 must verify native steel audit exits');

if (fs.existsSync(dispatchPath)) {
  const dispatch = fs.readFileSync(dispatchPath, 'utf8');
  const section = dispatch.match(/^## 0\.[\s\S]*?^```(?:bash|sh)?\s*\r?\n([\s\S]*?)^```/m);
  assert.ok(section, 'V3 section 0 command block must exist when the legacy dispatch is present');
  const legacyCommands = section[1].split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  assert.equal(legacyCommands.length, 29, 'V3 section 0 must contain the original 29 commands');
  assert.deepEqual(expectedCommands.slice(0, 29), legacyCommands, 'manifest first 29 commands must exactly match V3 section 0 when available');
} else {
  console.log('V3 dispatch absent; skipped legacy parity');
}

const invokePowerShell = (args) => spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
  '-NoLogo',
  '-NoProfile',
  '-ExecutionPolicy', 'Bypass',
  '-File', runnerPath,
  ...args,
], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 2 * 1024 * 1024 });

const listed = invokePowerShell(['-ListCommands']);
assert.equal(listed.error, undefined, `command extraction process should start: ${listed.error?.message}`);
assert.equal(listed.status, 0, `command extraction should pass: ${listed.stderr}`);
assert.deepEqual(JSON.parse(listed.stdout), expectedCommands, 'runner commands must exactly match the tracked manifest in order');

const timestampFor = (value) => {
  const pad = (part) => String(part).padStart(2, '0');
  return `${value.getFullYear()}${pad(value.getMonth() + 1)}${pad(value.getDate())}-${pad(value.getHours())}${pad(value.getMinutes())}${pad(value.getSeconds())}`;
};
let timestampDate = new Date();
let timestamp = timestampFor(timestampDate);
while (fs.existsSync(path.join(root, 'output', 'phase-gates', timestamp))) {
  timestampDate = new Date(timestampDate.getTime() + 1000);
  timestamp = timestampFor(timestampDate);
}
const failedProbe = invokePowerShell(['-SelfTestFailure', '-RunTimestamp', timestamp]);
assert.equal(failedProbe.error, undefined, `failure probe process should start: ${failedProbe.error?.message}`);
assert.equal(failedProbe.status, 1, 'a failing injected command must make the runner exit 1');

const summaryPath = path.join(root, 'output', 'phase-gates', timestamp, 'summary.json');
assert.ok(fs.existsSync(summaryPath), 'failure probe must write summary.json');
const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
assert.equal(summary.passed, false, 'a nonzero command must set passed=false');
assert.equal(summary.commandCount, 1, 'the isolated failure probe must contain one injected command');
assert.equal(summary.results.length, 1);
assert.equal(summary.results[0].command, "node -e process.stderr.write('phase-gate-injected-failure');process.exit(23)");
assert.equal(summary.results[0].exitCode, 23);
assert.equal(summary.results[0].error, null);
assert.equal(summary.sourceFile, 'phase-gates.commands.json');
assert.ok(Number.isFinite(summary.results[0].durationMilliseconds));
assert.ok(Array.isArray(summary.results[0].stdoutTail));
assert.ok(Array.isArray(summary.results[0].stderrTail));
assert.ok(summary.results[0].stdoutTail.length <= 20);
assert.ok(summary.results[0].stderrTail.length <= 20);
assert.ok(summary.results[0].stdoutTail.every((line) => typeof line === 'string'));
assert.ok(summary.results[0].stderrTail.every((line) => typeof line === 'string'));
assert.match(summary.results[0].stderrTail.join('\n'), /phase-gate-injected-failure/);
assert.match(summary.headSha, /^[0-9a-f]{40}$/);
assert.equal(typeof summary.dirty, 'boolean');

console.log('run-phase-gates contract passed: tracked command manifest and failure recording');
