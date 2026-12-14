#!/usr/bin/env node
'use strict';

// Cross-platform quick check: runs the node commands from phase-gates.commands.json.
// PowerShell-only gates stay with run-phase-gates.ps1 / the Windows preflight.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const repoRoot = __dirname;
const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'phase-gates.commands.json'), 'utf8'));
if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.commands) || manifest.commands.length === 0) {
  console.error('phase-gates.commands.json must have schemaVersion 1 and a non-empty commands array.');
  process.exit(2);
}

const seen = new Set();
const gates = [];
const skipped = [];
for (const command of manifest.commands) {
  const parts = String(command).trim().split(/\s+/);
  if (parts[0] !== 'node') {
    skipped.push(command);
    continue;
  }
  if (seen.has(command)) continue;
  seen.add(command);
  gates.push({ command, args: parts.slice(1) });
}

if (process.argv.includes('--list')) {
  for (const gate of gates) console.log(gate.command);
  process.exit(0);
}

const failures = [];
const startedAt = Date.now();
gates.forEach((gate, index) => {
  const label = `[${index + 1}/${gates.length}] ${gate.command}`;
  const t0 = Date.now();
  const result = spawnSync(process.execPath, gate.args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  if (result.status === 0) {
    console.log(`PASS ${seconds}s ${label}`);
    return;
  }
  failures.push(gate.command);
  console.log(`FAIL ${seconds}s ${label} (exit ${result.status ?? result.signal})`);
  const output = `${result.stdout || ''}${result.stderr || ''}`.trimEnd();
  if (output) console.log(output.split('\n').slice(-40).map((line) => `    ${line}`).join('\n'));
});

const total = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(`\n${gates.length - failures.length}/${gates.length} node gates passed in ${total}s.`);
if (skipped.length) console.log(`Skipped ${skipped.length} non-node gate(s) (run on Windows): ${skipped.join('; ')}`);
if (failures.length) {
  console.log('Failed:\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
