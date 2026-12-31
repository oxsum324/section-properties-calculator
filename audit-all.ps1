param(
  [switch]$Quiet,
  [switch]$Loop,
  [int]$IntervalSeconds = 60,
  [int]$MaxRuns = 0
)

# Shared with the cache check. History belongs to one component, not to the platform run.
function Assert-ComponentEvidence {
  param($Status, [string]$Workdir, [string[]]$PreviousIds = @())

  $id = [string]$Status.runId
  if ($id -notmatch '^[0-9]{8}-[0-9]{6}$') { throw 'missing or invalid runId' }
  if ($PreviousIds -contains $id) { throw "runId already existed before this attempt: $id" }
  if ($Status.pass -isnot [bool] -or !$Status.pass -or $Status.failureCount -ne 0 -or
      ($Status.failureCount -isnot [int] -and $Status.failureCount -isnot [long])) { throw 'invalid pass or failureCount' }

  $current = Join-Path $Workdir 'output\audit'
  $history = Join-Path $current "history\$id"
  if ($Status.root -ne $Workdir -or $Status.lastSummary -ne (Join-Path $current 'audit-summary.md') -or
      $Status.lastHistorySummary -ne (Join-Path $history 'audit-summary.md')) { throw 'unexpected component root or summary path' }
  foreach ($file in @('audit-summary.md', 'audit-summary.json')) {
    $latest = Join-Path $current $file
    $archived = Join-Path $history $file
    if (!(Test-Path -LiteralPath $latest -PathType Leaf) -or !(Test-Path -LiteralPath $archived -PathType Leaf)) {
      throw "missing $file for $id"
    }
    if ((Get-FileHash -LiteralPath $latest).Hash -ne (Get-FileHash -LiteralPath $archived).Hash) {
      throw "history mismatch for $file"
    }
  }
  $lines = Get-Content -LiteralPath $Status.lastSummary -Encoding UTF8
  $report = Get-Content -LiteralPath (Join-Path $current 'audit-summary.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($lines -notcontains "- runId: $id" -or $lines -notcontains "- root: $Workdir" -or
      $report.runId -ne $id -or $report.root -ne $Workdir) { throw 'summary runId or root mismatch' }
  if ($report.failures -isnot [array] -or $report.failures.Count -ne 0 -or
      $report.records -isnot [array] -or !$report.records.Count) { throw 'failed or incomplete summary' }
  foreach ($item in $report.records) {
    if (!$item.label -or ($null -ne $item.exitCode -and $item.exitCode -ne 0) -or
        ($item.status -and $item.status -ne 'pass')) { throw 'invalid or failed summary record' }
  }
}

function Get-ComponentSources {
  param([string]$Key, [string]$Workdir)
  $roots = @($Workdir)
  $extensions = @('.html', '.js', '.json', '.ps1', '.bat', '.md')
  $excluded = '\\output\\audit\\|\\node_modules\\'
  if ($Key -eq 'rc') { $excluded += '|\\tools\\\.[^\\]+-testdeps\\' }
  else { $extensions += '.css' }
  if ($Key -eq 'core') {
    $roots = @((Join-Path $Workdir 'core'), (Join-Path $Workdir 'tests'))
    Get-Item -LiteralPath (Join-Path $Workdir 'audit-core.ps1')
  }
  foreach ($dir in $roots) {
    if (Test-Path -LiteralPath $dir) {
      Get-ChildItem -LiteralPath $dir -Recurse -File | Where-Object {
        $_.FullName -notmatch $excluded -and $extensions -contains $_.Extension
      }
    }
  }
}

function Get-ComponentSnapshot {
  param($Job)
  # A retry must not consume even a successful receipt left by its failed predecessor.
  $ids = @()
  $history = Join-Path $Job.workdir 'output\audit\history'
  if (Test-Path -LiteralPath $history) {
    $ids = @(Get-ChildItem -LiteralPath $history -Force -Directory -Name)
  }
  if (Test-Path -LiteralPath $Job.statusPath) {
    $raw = Get-Content -LiteralPath $Job.statusPath -Raw -Encoding UTF8
    try { $ids += [string]($raw | ConvertFrom-Json).runId }
    catch { throw "unreadable previous status for $($Job.key)" }
  }
  $sources = Get-ComponentSourceHashes $Job
  return @{ ids = $ids; sources = $sources }
}

function Get-ComponentSourceHashes {
  param($Job)
  return (Get-ComponentSources $Job.key $Job.workdir | Sort-Object FullName | ForEach-Object {
    "$($_.FullName)=$((Get-FileHash -LiteralPath $_.FullName).Hash)"
  }) -join "`n"
}

if ($MyInvocation.InvocationName -eq '.') { return }

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $root "結構工具箱/tools/preflight-process-ownership.ps1")
$script:auditOwnership = $null
$auditOutputDir = Join-Path $root "output\audit"
$historyDir = Join-Path $auditOutputDir "history"
$lockPath = Join-Path $auditOutputDir "platform-audit.lock.json"

if (-not (Test-Path $auditOutputDir)) {
  New-Item -Path $auditOutputDir -ItemType Directory | Out-Null
}

if (-not (Test-Path $historyDir)) {
  New-Item -Path $historyDir -ItemType Directory | Out-Null
}

function Write-Status {
  param(
    [string]$Message,
    [string]$Color = "Gray",
    [switch]$Force
  )

  if ($Quiet -and -not $Force) {
    return
  }
  Write-Host $Message -ForegroundColor $Color
}

function Test-AuditTransientRuntimeFailure {
  param([string]$LogPath)

  if ([string]::IsNullOrWhiteSpace($LogPath) -or -not (Test-Path -LiteralPath $LogPath)) { return $false }
  $text = Get-Content -LiteralPath $LogPath -Raw -Encoding UTF8
  return ($text -match 'spawn(?:Sync)? .*EPERM|spawn EPERM|WinError 5|access is denied|Permission denied|browserType\.launch: spawn EPERM')
}

function Clear-AuditRuntimeProcesses {
  param([string]$Reason, [string]$CheckKey = "startup", [switch]$Startup)
  # Prior-run jobs close with their owner; startup does not kill by name or age.
  Clear-OwnedProcessJobs -Context $script:auditOwnership -CheckKey $CheckKey -Startup:$Startup
}
function Acquire-Lock {
  if (Test-Path $lockPath) {
    try {
      $lockInfo = Get-Content -Encoding UTF8 -Path $lockPath -Raw | ConvertFrom-Json
      $lockingProcess = Get-Process -Id ([int]$lockInfo.pid) -ErrorAction SilentlyContinue
      if ($lockingProcess) {
        throw "Another platform audit is already active (PID $($lockInfo.pid))."
      }
    } catch {
      if ($_.Exception.Message -like "Another platform audit is already active*") {
        throw
      }
    }
    Remove-Item -Path $lockPath -Force -ErrorAction SilentlyContinue
  }

  [ordered]@{
    pid = $PID
    startedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    root = $root
    quiet = [bool]$Quiet
    loop = [bool]$Loop
  } | ConvertTo-Json -Depth 3 | Set-Content -Path $lockPath -Encoding UTF8
}

function Release-Lock {
  if (Test-Path $lockPath) {
    try {
      $lockInfo = Get-Content -Encoding UTF8 -Path $lockPath -Raw | ConvertFrom-Json
      if ([int]$lockInfo.pid -eq $PID) {
        Remove-Item -Path $lockPath -Force -ErrorAction SilentlyContinue
      }
    } catch {
      Remove-Item -Path $lockPath -Force -ErrorAction SilentlyContinue
    }
  }
}

function Invoke-Audit {
  param(
    [string]$Label,
    [string]$Workdir,
    [string]$Command,
    [string]$RunDir,
    [int]$TimeoutSeconds = 300
  )

  if (-not (Test-Path -LiteralPath $Workdir)) {
    throw "missing audit workdir: $Workdir"
  }

  $safeLabel = ($Label -replace '[^A-Za-z0-9\-]+', '-').Trim('-').ToLowerInvariant()
  $latestLog = Join-Path $auditOutputDir "$safeLabel.txt"
  $historyLog = Join-Path $RunDir "$safeLabel.txt"
  $stdoutPath = Join-Path $RunDir "$safeLabel.stdout.txt"
  $stderrPath = Join-Path $RunDir "$safeLabel.stderr.txt"
  $scriptPath = Join-Path $RunDir "$safeLabel.ps1"

  $escapedWorkdir = $Workdir.Replace("'", "''")
  $scriptLines = @(
    (Get-OwnedProcessGateBootstrap),
    '$ErrorActionPreference = "Stop"',
    '$utf8NoBom = [System.Text.UTF8Encoding]::new($false)',
    '[Console]::InputEncoding = $utf8NoBom',
    '[Console]::OutputEncoding = $utf8NoBom',
    '$OutputEncoding = $utf8NoBom',
    '$env:PYTHONUTF8 = "1"',
    '$env:PYTHONIOENCODING = "utf-8"',
    '$env:NO_COLOR = "1"',
    '$env:FORCE_COLOR = "0"',
    '$env:CI = "1"',
    "Set-Location -LiteralPath '$escapedWorkdir'",
    $Command,
    'if (!$?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }'
  )
  [System.IO.File]::WriteAllText($scriptPath, ($scriptLines -join [Environment]::NewLine) + [Environment]::NewLine, [System.Text.Encoding]::Unicode)

  Write-Status "=== $Label ===" "Cyan"
  $processInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $processInfo.FileName = "powershell"
  $processInfo.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`""
  $processInfo.WorkingDirectory = $Workdir
  $processInfo.UseShellExecute = $false
  $processInfo.RedirectStandardOutput = $true
  $processInfo.RedirectStandardError = $true
  $processInfo.CreateNoWindow = $true

  $startedAt = Get-Date
  $process = Start-OwnedProcess -Context $script:auditOwnership -CheckKey $safeLabel -StartInfo $processInfo
  try {
  $stdoutTask = $process.StandardOutput.ReadToEndAsync()
  $stderrTask = $process.StandardError.ReadToEndAsync()
  $timedOut = $false
  $timeoutMs = [Math]::Max(1, $TimeoutSeconds) * 1000
  if (-not $process.WaitForExit($timeoutMs)) {
    $timedOut = $true
    try {
      taskkill.exe /PID $process.Id /T /F | Out-Null
    } catch {
      try { $process.Kill() } catch {}
    }
    try { [void]$process.WaitForExit(5000) } catch {}
  }
  [void]$stdoutTask.Wait(5000)
  [void]$stderrTask.Wait(5000)
  $exitCode = if ($timedOut) { 124 } else { [int]$process.ExitCode }
  $stdout = if ($stdoutTask.IsCompleted) { [string]$stdoutTask.Result } else { "`n[platform-audit] stdout read timed out after process termination.`n" }
  $stderr = if ($stderrTask.IsCompleted) { [string]$stderrTask.Result } else { "`n[platform-audit] stderr read timed out after process termination.`n" }
  if ($timedOut) {
    $stderr = $stderr + "`n[platform-audit] command timed out after $TimeoutSeconds seconds; process tree was terminated. script=$scriptPath`n"
  }
  $seconds = [Math]::Round(((Get-Date) - $startedAt).TotalSeconds, 1)
  } finally {
    try { Complete-OwnedProcessCheck -Context $script:auditOwnership -RootPid $process.Id }
    finally { $process.Dispose() }
  }

  [System.IO.File]::WriteAllText($stdoutPath, $stdout, [System.Text.UTF8Encoding]::new($false))
  [System.IO.File]::WriteAllText($stderrPath, $stderr, [System.Text.UTF8Encoding]::new($false))
  $output = @($stdout, $stderr) -join [Environment]::NewLine

  Set-Content -Path $latestLog -Value $output -Encoding UTF8
  Set-Content -Path $historyLog -Value $output -Encoding UTF8

  return [pscustomobject]@{
    label = $Label
    log = $latestLog
    exitCode = $exitCode
    seconds = $seconds
  }
}

function Update-HistoryManifest {
  $historyManifestPath = Join-Path $auditOutputDir "platform-history.json"
  $historyItems = New-Object System.Collections.Generic.List[object]

  $runDirs = Get-ChildItem -Path $historyDir -Directory -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 12

  foreach ($dir in $runDirs) {
    $jsonPath = Join-Path $dir.FullName "platform-summary.json"
    if (-not (Test-Path $jsonPath)) {
      continue
    }
    try {
      $payload = Get-Content -Encoding UTF8 -Path $jsonPath -Raw | ConvertFrom-Json
      $historyItems.Add([pscustomobject]@{
        runId = $payload.runId
        generatedAt = $payload.generatedAt
        pass = [bool]$payload.pass
        failureCount = [int]$payload.failureCount
        failures = @($payload.failures)
        summaryPath = (Join-Path $dir.FullName "platform-summary.md")
        summaryJsonPath = $jsonPath
        records = @($payload.records)
      })
    } catch {
      continue
    }
  }

  $manifest = [ordered]@{
    generatedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    root = $root
    count = $historyItems.Count
    items = @($historyItems.ToArray())
  }
  $manifest | ConvertTo-Json -Depth 8 | Set-Content -Path $historyManifestPath -Encoding UTF8
}

function Run-PlatformAuditPass {
  $runStamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $auditPassStartedAt = Get-Date
  $runDir = Join-Path $historyDir $runStamp
  New-Item -Path $runDir -ItemType Directory -Force | Out-Null
  $script:auditOwnership = New-OwnedProcessContext -LogPath (Join-Path $runDir "process-ownership.jsonl")
  Clear-AuditRuntimeProcesses -Reason "platform audit startup owned job cleanup" -Startup

  $steelDir = (Get-ChildItem -Path $root -Directory | Where-Object {
    Test-Path (Join-Path $_.FullName "plate-check.html")
  } | Select-Object -First 1 -ExpandProperty FullName)
  $rcDir = (Get-ChildItem -Path $root -Directory | Where-Object {
    Test-Path (Join-Path $_.FullName "shared\report.js")
  } | Select-Object -First 1 -ExpandProperty FullName)
  $coreDir = (Get-ChildItem -Path $root -Directory | Where-Object {
    Test-Path (Join-Path $_.FullName "core\wind-report.js")
  } | Select-Object -First 1 -ExpandProperty FullName)

  if (-not $steelDir -or -not $rcDir -or -not $coreDir) {
    throw "Unable to resolve steel, RC, or core tool directories."
  }
  $steelAuditScript = Join-Path $steelDir "audit-tool.ps1"
  $rcAuditScript = Join-Path $rcDir "audit-tool.ps1"
  $coreAuditScript = Join-Path $coreDir "audit-core.ps1"

  $jobs = @(
    @{
      key = "steel"
      label = "Steel formal audit"
      workdir = $steelDir
      command = "& '$steelAuditScript' -Quiet"
      statusPath = (Join-Path $steelDir "output\audit\audit-status.json")
      summaryPath = (Join-Path $steelDir "output\audit\audit-summary.md")
      timeoutSeconds = 540
    },
    @{
      key = "rc"
      label = "RC audit"
      workdir = $rcDir
      command = "& '$rcAuditScript' -Quiet"
      statusPath = (Join-Path $rcDir "output\audit\audit-status.json")
      summaryPath = (Join-Path $rcDir "output\audit\audit-summary.md")
      timeoutSeconds = 1200
    },
    @{
      key = "core"
      label = "Structural core audit"
      workdir = $coreDir
      command = "& '$coreAuditScript' -Quiet"
      statusPath = (Join-Path $coreDir "output\audit\audit-status.json")
      summaryPath = (Join-Path $coreDir "output\audit\audit-summary.md")
      timeoutSeconds = 240
    }
  )

  $records = New-Object System.Collections.Generic.List[object]
  $summaryLines = New-Object System.Collections.Generic.List[string]
  $failures = New-Object System.Collections.Generic.List[string]

  foreach ($job in $jobs) {
    if ($records.Count -gt 0) {
      Write-Status "Cooling down 8s before next platform audit module..." "DarkGray"
      Start-Sleep -Seconds 8
    }
    $jobTimeoutSeconds = if ($job.ContainsKey('timeoutSeconds')) { [int]$job.timeoutSeconds } else { 300 }
    $before = Get-ComponentSnapshot $job
    $record = Invoke-Audit -Label $job.label -Workdir $job.workdir -Command $job.command -RunDir $runDir -TimeoutSeconds $jobTimeoutSeconds
    $auditRetryCount = 0
    while ($record.exitCode -ne 0 -and $auditRetryCount -lt 2 -and (Test-AuditTransientRuntimeFailure -LogPath ([string]$record.log))) {
      $auditRetryCount += 1
      Clear-AuditRuntimeProcesses -CheckKey $job.key -Reason "transient failure in $($job.key)"
      Write-Status "Retrying $($job.key) audit after transient runtime failure ($auditRetryCount/2)..." "DarkGray"
      Start-Sleep -Seconds 60
      $before = Get-ComponentSnapshot $job
      $record = Invoke-Audit -Label $job.label -Workdir $job.workdir -Command $job.command -RunDir $runDir -TimeoutSeconds $jobTimeoutSeconds
    }
    $reason = 'missing or failed status'
    $status = $null
    if (Test-Path $job.statusPath) {
      try { $status = Get-Content -Encoding UTF8 -LiteralPath $job.statusPath -Raw | ConvertFrom-Json }
      catch { $reason = 'unreadable status' }
    }
    $pass = [bool]($record.exitCode -eq 0 -and $status -and $status.pass)
    if ($record.exitCode -ne 0) { $reason = 'child process failed' }
    if ($pass) {
      try {
        Assert-ComponentEvidence $status $job.workdir $before.ids
        if ($before.sources -cne (Get-ComponentSourceHashes $job)) { throw 'source changed during audit' }
        $reason = 'fresh'
      } catch {
        $pass = $false
        $reason = $_.Exception.Message
      }
    }
    $statusRunId = if ($status) { $status.runId } else { "" }
    $statusFailureCount = if ($status) { $status.failureCount } else { -1 }
    if (-not $pass) {
      $failures.Add("$($job.key): exitCode=$($record.exitCode), $reason")
    }
    $records.Add([pscustomobject]@{
      key = $job.key
      label = $job.label
      exitCode = $record.exitCode
      pass = $pass
      reason = $reason
      log = $record.log
      statusPath = $job.statusPath
      summaryPath = $job.summaryPath
      runId = $statusRunId
      failureCount = $statusFailureCount
    })
    $summaryLines.Add("- $($job.label): pass=$pass, exitCode=$($record.exitCode), log=$($record.log)")
    if ($status) {
      $summaryLines.Add("  runId=$($status.runId), failureCount=$($status.failureCount)")
      $summaryLines.Add("  summary=$($job.summaryPath)")
    }
  }

  $overallPass = ($failures.Count -eq 0)
  $summaryPath = Join-Path $auditOutputDir "platform-summary.md"
  $summaryJsonPath = Join-Path $auditOutputDir "platform-summary.json"
  $statusPath = Join-Path $auditOutputDir "platform-status.json"
  $historySummaryPath = Join-Path $runDir "platform-summary.md"
  $historySummaryJsonPath = Join-Path $runDir "platform-summary.json"

  $summaryContent = @(
    "# Platform Audit Summary"
    ""
    "- generatedAt: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
    "- root: $root"
    "- runId: $runStamp"
    "- pass: $overallPass"
    ""
    $summaryLines
  )
  Set-Content -Path $summaryPath -Value $summaryContent -Encoding UTF8
  Set-Content -Path $historySummaryPath -Value $summaryContent -Encoding UTF8

  $payload = [ordered]@{
    generatedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    root = $root
    runId = $runStamp
    pass = $overallPass
    failureCount = $failures.Count
    failures = @($failures.ToArray())
    records = @($records.ToArray())
  }
  $payload | ConvertTo-Json -Depth 6 | Set-Content -Path $summaryJsonPath -Encoding UTF8
  $payload | ConvertTo-Json -Depth 6 | Set-Content -Path $historySummaryJsonPath -Encoding UTF8

  $statusPayload = [ordered]@{
    generatedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    root = $root
    runId = $runStamp
    quiet = [bool]$Quiet
    loop = [bool]$Loop
    pass = $overallPass
    failureCount = $failures.Count
    modules = @("steel", "rc", "core")
    lastSummary = $summaryPath
    lastHistorySummary = $historySummaryPath
  }
  $statusPayload | ConvertTo-Json -Depth 5 | Set-Content -Path $statusPath -Encoding UTF8
  Update-HistoryManifest

  return [pscustomobject]@{
    runId = $runStamp
    pass = $overallPass
    failureCount = $failures.Count
    failures = @($failures.ToArray())
    summaryPath = $summaryPath
    statusPath = $statusPath
  }
}

$runIndex = 0

try {
  Acquire-Lock

  do {
    $runIndex += 1
    $result = Run-PlatformAuditPass

    if ($result.pass) {
      Write-Status "Platform audit pass #$runIndex completed cleanly. runId=$($result.runId)" "Green" -Force
      Write-Status "Summary: $($result.summaryPath)" "DarkGreen" -Force
    } else {
      Write-Status "Platform audit pass #$runIndex found issues. runId=$($result.runId)" "Red" -Force
      Write-Status ("Failures: " + ($result.failures -join "; ")) "Red" -Force
      throw ("Platform audit found issues: " + ($result.failures -join "; "))
    }

    if ($Loop) {
      if ($MaxRuns -gt 0 -and $runIndex -ge $MaxRuns) {
        break
      }
      Write-Status "Sleeping ${IntervalSeconds}s before next platform audit pass..." "DarkGray"
      Start-Sleep -Seconds $IntervalSeconds
    }
  } while ($Loop)
} finally {
  try {
    if ($null -ne $script:auditOwnership) { Clear-OwnedProcessJobs -Context $script:auditOwnership }
  } finally { Release-Lock }
}
