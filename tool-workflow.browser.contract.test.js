'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sourceProbe, probeSourceFile } = require('./tool-workflow.browser.test.js');
const manifest = require('./結構工具箱/tools/tool-workflow.manifest.json');

let verified = 0;
for (const tool of manifest.tools.filter(tool => tool.adapter !== 'native-react')) {
  const file = probeSourceFile(tool);
  const original = fs.readFileSync(path.join(__dirname, file), 'utf8');
  const transformed = sourceProbe(tool, file, original);
  assert.ok(transformed.edits.length > 0, `${tool.key}: real calculation function is instrumented`);
  if (file.endsWith('.js')) new vm.Script(transformed.source, { filename: file });
  else for (const match of transformed.source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (match[2].trim() && !/\b(?:module|application\/json)\b/.test(match[1])) new vm.Script(match[2], { filename: file });
  }
  assert.equal(fs.readFileSync(path.join(__dirname, file), 'utf8'), original, 'probe never changes working files');
  verified++;
}
assert.equal(verified, 41, '40 existing probes plus the new NDT calculation entrypoint');
const ndt = manifest.tools.find(tool => tool.key === '/concrete-strength-ndt');
const ndtHtml = fs.readFileSync(path.join(__dirname, ndt.file), 'utf8');
const ndtSelector = '#ndtInputErrors:not([hidden]), #bannerStatus';
assert.equal(ndt.resultSelector, ndtSelector, 'NDT locator prefers visible input errors and falls back to status');
assert.ok(ndtHtml.includes(`data-workflow-result="${ndtSelector}"`), 'NDT page and manifest use the same locator');
const ndtErrorsIndex = ndtHtml.search(/<section\b[^>]*\bid="ndtInputErrors"[^>]*\bhidden\b/);
const ndtStatusIndex = ndtHtml.search(/<div\b[^>]*\bid="bannerStatus"/);
assert.ok(ndtErrorsIndex >= 0 && ndtStatusIndex > ndtErrorsIndex, 'hidden-by-default error summary precedes status in DOM query order');
assert.match(ndtHtml, /summary\.hidden\s*=\s*result\.ok/, 'successful calculation hides the error summary');
const beam = manifest.tools.find(tool => tool.key === '/rc-beam');
assert.throws(() => sourceProbe(beam, beam.file, '<script>/* missing */</script>'), /探針應唯一/);
assert.throws(() => sourceProbe(beam, beam.file, 'function calcBeam() { }\nfunction calcBeam() { }'), /探針應唯一/);
const fixture = sourceProbe(beam, beam.file, 'function calcBeam() { return 7; }').source;
const names = [], context = { __hyWorkflowBrowserProbe: { hit: name => names.push(name) } };
vm.createContext(context); vm.runInContext(fixture, context);
assert.equal(context.calcBeam(), 7); context.calcBeam();
assert.deepEqual(names, ['calcBeam', 'calcBeam'], 'probe catches duplicate actual calls, not merely keyboard events');
const srcBeam = manifest.tools.find(tool => tool.key === '/src-beam');
const srcFixture = '/* generated from SRC工具/src/src-beam.source.js */ const a=globalThis;function q(x={}){return 7}a.runSrcBeamCalculation=()=>q({});';
const srcProbed = sourceProbe(srcBeam, probeSourceFile(srcBeam), srcFixture);
vm.runInContext(srcProbed.source, context);
assert.equal(context.runSrcBeamCalculation(), 7);
assert.equal(names.at(-1), 'calculate', 'compiled SRC probe enters the actual calculation function body');
assert.throws(() => sourceProbe(srcBeam, probeSourceFile(srcBeam), srcFixture.replace('function q(x={}){return 7}', 'function q(x={}){return 7}function q(y){return y}')), /探針應唯一/);
assert.throws(() => sourceProbe(srcBeam, probeSourceFile(srcBeam), srcFixture.replace('a.runSrcBeamCalculation=()=>q({});', '')), /綁定應唯一/);
for (const key of ['/steel-formal', '/steel-plate']) {
  const tool = manifest.tools.find(t => t.key === key);
  const file = probeSourceFile(tool);
  assert.equal(file, '鋼構工具/app.js');
  assert.match(fs.readFileSync(path.join(__dirname, tool.file), 'utf8'), /<script\b[^>]*src=["']\.\/app\.js(?:\?[^"']*)?["']/);
  const fixture = '/* generated from 鋼構工具/src/app.source.js */ !function(){function q(x){return x}window.HYToolWorkflow.install({calculate:()=>q(!0)})}();';
  const hits = [];
  const window = { HYToolWorkflow: { install: options => { window.calculate = options.calculate; } } };
  vm.runInNewContext(sourceProbe(tool, file, fixture).source, { window, __hyWorkflowBrowserProbe: { hit: name => hits.push(name) } });
  assert.equal(window.calculate(), true);
  window.calculate();
  assert.deepEqual(hits, ['update', 'update']);
  assert.throws(() => sourceProbe(tool, file, fixture.replace('install(', 'unused(')), /綁定應唯一/);
  assert.throws(() => sourceProbe(tool, file, fixture.replace('function q(x)', 'function q(){}function q(x)')), /探針應唯一/);
}
const anchor = manifest.tools.find(tool => tool.key === '/anchor');
const native = sourceProbe(anchor, 'anchor/assets/qa.js', 'const deps={calculateAndShowResults:()=>{return 7}};globalThis.run=deps.calculateAndShowResults;');
assert.deepEqual(native.edits, ['calculateAndShowResults']);
vm.runInContext(native.source, context); assert.equal(context.run(), 7);
assert.equal(names.at(-1), 'calculateAndShowResults');
const nativeHtml = fs.readFileSync(path.join(__dirname, anchor.file), 'utf8');
const nativeScripts = Array.from(nativeHtml.matchAll(/<script\b[^>]*src="([^\"]+\.js)"/g), match => path.posix.join(path.posix.dirname(anchor.file), match[1]));
let nativeEntries = 0;
for (const file of nativeScripts) {
  const built = fs.readFileSync(path.join(__dirname, file), 'utf8');
  const probed = sourceProbe(anchor, file, built);
  nativeEntries += probed.edits.length;
  if (probed.edits.length) execFileSync(process.execPath, ['--input-type=module', '--check'], { input: probed.source, stdio: ['pipe', 'pipe', 'pipe'] });
}
assert.equal(nativeEntries, 1, 'currently deployed anchor build contains exactly one real calculation action probe');
console.log('workflow browser harness: 41 real-source probes and the current native build compile, duplicate calls are counted, missing probes fail closed; browser not started');
