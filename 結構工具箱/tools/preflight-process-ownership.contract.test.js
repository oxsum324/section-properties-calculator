'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const helperPath='結構工具箱/tools/preflight-process-ownership.ps1';
const fixturePath='結構工具箱/tools/preflight-process-ownership.fixture.ps1';
const preflight=read('preflight-tools.ps1'),audit=read('audit-all.ps1'),helper=read(helperPath);
// Pin the complete declarations at de0b092c. Only the checkout's CRLF/LF
// representation may vary. Commands, indentation and trailing spaces matter.
const checksDeclarationSha256 = '533bd95c2bc5cd14235699ff770ef63b532492e7cdb7c7438dcfa3f4f798e9e6';
const auditJobsSha256 = '395755c34f3cce3d10eca34a8a5e695f02cdf79ac6cfd372d17230b909feb303';
const runnerSelector = "$excavationBackendQuickRunner = if ($CI) { 'backend.tests.ci_reference_inputs' } else { 'unittest' }";

function assertDeclarations(preflightText, auditText) {
  const source = preflightText.replace(/\r\n/g, '\n');
  const checks = source.match(/^\$checks = @\(\n  \[pscustomobject\]@\{[\s\S]*?^\)$/gm);
  assert.equal(checks?.length, 1, 'Exactly one formal check declaration');
  assert.equal(hash(checks[0]), checksDeclarationSha256, 'Formal check keys, order, commands and budgets');
  assert.equal([...checks[0].matchAll(/key = "[^"]+"/g)].length, 71);

  // The selector is outside the hashed array. Guard both branches and its position.
  const assignments = source.match(/^[ \t]*\$excavationBackendQuickRunner\s*=.*$/gim);
  assert.deepEqual(assignments, [runnerSelector], 'CI uses synthetic inputs and local runs use unittest');
  assert.ok(source.indexOf(runnerSelector) < source.indexOf(checks[0]), 'Select the runner before building the checks');

  const jobs = auditText.replace(/\r\n/g, '\n').match(/^  \$jobs = @\([\s\S]*?^  \)$/gm);
  assert.equal(jobs?.length, 1, 'Exactly one platform audit declaration');
  assert.equal(hash(jobs[0]), auditJobsSha256, 'Platform audit items, order, commands and budgets');
  assert.deepEqual([...jobs[0].matchAll(/timeoutSeconds = (\d+)/g)].map(m => Number(m[1])), [540, 1200, 240]);
  const post = source.split('\n').filter(line => /Invoke-PreflightCheck -Key "audit-dashboard-(?:contract|browser-smoke|live-output-smoke)-final"/.test(line));
  assert.equal(post.length, 3);
  assert.equal(hash(post.join('\n')), 'd863670787a1f2c5913e75eef959c830ac3452f068f50205a77d2cb31053bcb8', 'All three original post-check invocation literals stay identical');
}

function testDeclarationGuards() {
  const lf = preflight.replace(/\r\n/g, '\n');
  const jobs = audit.replace(/\r\n/g, '\n');
  assertDeclarations(lf, jobs);
  assertDeclarations(lf.replace(/\n/g, '\r\n'), jobs.replace(/\n/g, '\r\n'));
  assertDeclarations(lf, jobs.replace(/timeoutSeconds = 540\n/, 'timeoutSeconds = 540\r\n'));
  for (const [needle, replacement] of [
    [runnerSelector, runnerSelector.replace('$CI', '-not $CI')],
    [runnerSelector, runnerSelector + "\n$excavationBackendQuickRunner = 'unittest'"],
    [' backend.tests.test_staged_wall ', ' '],
    ['key = "platform-audit"', 'key = "wind-report-paths"'],
    ['timeoutSeconds = 2100', 'timeoutSeconds = 2101'],
    ['Invoke-PreflightCheck -Key "audit-dashboard-contract-final"', 'Invoke-PreflightCheck -Key "skipped"'],
  ]) {
    assert.throws(() => assertDeclarations(lf.replace(needle, replacement), jobs), assert.AssertionError, needle);
  }
  for (const [needle, replacement] of [
    ['timeoutSeconds = 540', 'timeoutSeconds = 541'],
    ['key = "steel"', 'key = "rc"'],
    ['label = "RC audit"', 'label = "RC audit" '],
    ["'$coreAuditScript' -Quiet", "'$coreAuditScript' -Quick"],
  ]) {
    assert.throws(() => assertDeclarations(lf, jobs.replace(needle, replacement)), assert.AssertionError, needle);
  }
}
function assertOwnershipMechanism(source){
  for(const token of ['JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE','limits.Basic.Flags = 0x00002000','AssignProcessToJobObject','IsProcessInJob','TerminateJobObject(handle,1)','SafeHandleZeroOrMinusOneIsInvalid','Get-OwnedProcessGateBootstrap','OpenExisting($ownershipGateName)','WaitOne(30000)','$job.Assign($process)','[void]$gate.Set()','not-in-owned-job'])assert.ok(source.includes(token),'Ownership mechanism missing: '+token);
  assert.ok(source.indexOf('$job.Assign($process)')<source.indexOf('[void]$gate.Set()'),'Assign must precede gate release');
  assert.ok(!/Stop-Process|taskkill\s+\/IM/i.test(source),'Helper must not kill through name-based commands');
  assert.ok(!/CommandLine|\.MainModule|ExecutablePath/.test(source),'Helper never reads command lines or executable paths');
  const writer=source.slice(source.indexOf('function Write-OwnedProcessRecord'),source.indexOf('function Get-OwnedProcessGateBootstrap'));
  for(const field of ['action=','name=','pid=','startTimeUtc=','checkKey=','reason='])assert.ok(writer.includes(field),'Closed cleanup schema missing '+field);
}
function staticContract(){
  assertOwnershipMechanism(helper);
  for(const [source,name,context]of[[preflight,'Preflight','preflightOwnership'],[audit,'Audit','auditOwnership']]){
    const clear=source.match(new RegExp('function Clear-'+name+'RuntimeProcesses \\{[\\s\\S]*?\\n\\}'));
    assert.ok(clear,'Cleanup entry point remains present');
    assert.ok(clear[0].includes('Clear-OwnedProcessJobs -Context $script:'+context),'Cleanup must delegate to its own context');
    assert.ok(!/Get-Process|Stop-Process|\$Since|AddHours/.test(clear[0]),'Cleanup must not recover broad name/time semantics');
    assert.ok(source.includes('(Get-OwnedProcessGateBootstrap),'),'Actual generated check script must block at the gate');
    assert.ok(source.includes('Start-OwnedProcess -Context $script:'+context),'Actual check launcher must register a job');
    assert.ok(source.includes('Complete-OwnedProcessCheck -Context $script:'+context),'Check finally must close only its own job');
    assert.ok(source.includes('taskkill.exe /PID $process.Id /T /F | Out-Null'),'Original PID-tree timeout command remains exact');
    assert.ok(!/Clear-(?:Preflight|Audit)RuntimeProcesses -Since/.test(source),'Old startup and retry selectors are removed');
  }
  assertDeclarations(preflight, audit);
  testDeclarationGuards();
  for(const bad of [helper.replace('limits.Basic.Flags = 0x00002000','limits.Basic.Flags = 0'),helper.replace('TerminateJobObject(handle,1)','CloseEverything()'),helper.replace('$job.Assign($process)','$job.AssignNothing()'),helper.replaceAll('IsProcessInJob','TrustPidOnly')])assert.throws(()=>assertOwnershipMechanism(bad),'A weakened mechanism must fail before real processes are created');
}
function verifyNativeExitCode(native, destination) {
  const footer = preflight.match(/^\$checkExitFooter = '([^']+)'/m)?.[1];
  assert.ok(footer && preflight.includes('$Command + [Environment]::NewLine + $checkExitFooter'));
  assert.ok(preflight.includes('exitPolicy = $checkExitFooter'), 'Slow receipts include the exit policy');
  for (const [name, command, expected] of [
    ['failure', 'cmd.exe /d /c exit 37', 37],
    ['success', 'cmd.exe /d /c exit 0', 0],
    ['recovered', 'cmd.exe /d /c exit 37\r\nWrite-Output recovered', 0],
  ]) {
    const file = path.join(destination, 'native-' + name + '.ps1');
    fs.writeFileSync(file, command + '\r\n' + footer + '\r\n');
    const run = cp.spawnSync(native, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true });
    assert.equal(run.status, expected, 'Generated preflight native exit condition: ' + name);
  }
}
function main(){
  staticContract();
  if(process.platform!=='win32')throw new Error('Real Windows ownership fixture is required; this test cannot silently skip.');
  const relative=path.join('output','preflight','process-ownership-fixtures',new Date().toISOString().replace(/[-:.TZ]/g,'')+'-'+process.pid);
  const destination=path.join(root,relative);fs.mkdirSync(destination,{recursive:true});
  const native=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  verifyNativeExitCode(native, destination);
  const result=cp.spawnSync(native,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,fixturePath),'-WorkspaceRoot',root,'-FixtureRoot',destination],{cwd:root,env:process.env,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024,timeout:180000});
  fs.writeFileSync(path.join(destination,'stdout.log'),result.stdout||'');fs.writeFileSync(path.join(destination,'stderr.log'),result.stderr||'');
  fs.writeFileSync(path.join(destination,'process-result.json'),JSON.stringify({exitCode:result.status,signal:result.signal,error:result.error?.code||null},null,2));
  const summaryFile=path.join(destination,'summary.json');
  assert.ok(fs.existsSync(summaryFile),'Fixture must retain cleanup evidence even on assertion failure');
  const summary=JSON.parse(fs.readFileSync(summaryFile,'utf8'));
  assert.equal(result.error,undefined,result.error?.message);assert.equal(result.status,0,summary.failure||'PowerShell fixture failed');
  assert.equal(summary.pass,true,summary.failure);assert.match(summary.powerShellVersion,/^5\.1\./);assert.equal(summary.scenarios.length,12);assert.ok(summary.scenarios.every(s=>s.pass));assert.deepEqual(summary.remaining,[]);assert.equal(summary.fullFormalPreflightRun,false);
  for(const scenario of summary.scenarios.filter(s=>/-(?:eperm|timeout)$/.test(s.name))){assert.equal(scenario.ownedBefore.length,2);assert.deepEqual(scenario.ownedBefore.map(p=>p.Name).sort(),['msedge','node']);assert.ok(scenario.ownedBefore.every(p=>p.StartTimeUtc));assert.ok(scenario.ownedAfter.every(p=>p.alive===false));assert.equal(scenario.decoysAlive,true);}
  for(const file of fs.readdirSync(destination).filter(f=>f.endsWith('.jsonl'))){for(const line of fs.readFileSync(path.join(destination,file),'utf8').trim().split(/\r?\n/).filter(Boolean)){const row=JSON.parse(line);assert.deepEqual(Object.keys(row).sort(),['action','checkKey','name','pid','reason','startTimeUtc']);assert.ok(!JSON.stringify(row).includes(root));}}
  for(const kind of ['preflight','audit']){const rows=fs.readFileSync(path.join(destination,kind+'.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);assert.ok(rows.some(r=>r.action==='skipped'&&r.name==='node'));assert.ok(rows.some(r=>r.action==='skipped'&&r.name==='msedge'));assert.ok(rows.some(r=>r.action==='stopped'&&r.name==='node'));assert.ok(rows.some(r=>r.action==='stopped'&&r.name==='msedge'));}
  const gateRows=fs.readFileSync(path.join(destination,'gate.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
  assert.ok(gateRows.some(row=>row.checkKey==='assign-denied'&&row.action==='stopped'&&row.reason==='launch-not-completed'),'Assignment failure retains its own child cleanup record');
  for(const name of ['log-failure-closes-owned-job','snapshot-failure-closes-owned-job']){const scenario=summary.scenarios.find(s=>s.name===name);assert.ok(scenario?.failurePropagated);assert.ok(scenario.ownedAfter.every(p=>p.alive===false));assert.equal(scenario.decoysAlive,true);}
  console.log('Owned process contract passed: 12 scenarios, unrelated decoys survived, all fixture processes exited.');
  console.log('Receipt: '+relative.replace(/\\/g,'/')+'/summary.json');
}
if(require.main===module){try{main();}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={staticContract,assertOwnershipMechanism,checksDeclarationSha256};
