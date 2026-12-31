param(
  [switch]$Quiet,
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$outputDir = Join-Path $root "output\preflight"
$decisionPath = Join-Path $outputDir "platform-audit-decision.json"
$decisionLogPath = "output\preflight\platform-audit-decision.json"

if (-not (Test-Path -LiteralPath $outputDir)) {
  New-Item -Path $outputDir -ItemType Directory -Force | Out-Null
}

function Write-Status {
  param(
    [string]$Message,
    [string]$Color = "Gray"
  )
  if ($Quiet) { return }
  Write-Host $Message -ForegroundColor $Color
}

function Test-ChildPath {
  param(
    [string]$BasePath,
    [string]$RelativePath
  )
  return (Test-Path -LiteralPath (Join-Path $BasePath $RelativePath))
}

function Resolve-RequiredDirectory {
  param(
    [string]$Key,
    [scriptblock]$Predicate
  )

  $matches = @(Get-ChildItem -LiteralPath $root -Directory | Where-Object {
    & $Predicate $_.FullName
  })

  if ($matches.Count -eq 0) {
    throw "Unable to resolve component directory: $Key"
  }
  if ($matches.Count -gt 1) {
    $names = ($matches | ForEach-Object { $_.FullName }) -join "; "
    throw "Ambiguous component directory for ${Key}: $names"
  }
  return $matches[0].FullName
}

function Read-Json {
  param([string]$Path)
  return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json)
}

function Write-JsonFile {
  param(
    [string]$Path,
    [object]$Value,
    [int]$Depth = 8
  )
  $json = $Value | ConvertTo-Json -Depth $Depth
  [System.IO.File]::WriteAllText($Path, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Get-TextHash {
  param([string]$Text)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
    return ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Get-FileText {
  param([string]$Path)
  if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return '' }
  return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8).TrimStart([char]0xFEFF)
}

function Get-FileHashSha256 {
  param([string]$Path)
  $text = Get-FileText -Path $Path
  if ([string]::IsNullOrEmpty($text)) { return '' }
  return Get-TextHash $text
}

function Get-FileMtimeIso {
  param([string]$Path)
  if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return '' }
  $file = Get-Item -LiteralPath $Path
  return $file.LastWriteTimeUtc.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
}

$auditAllScript = Join-Path $root 'audit-all.ps1'
. $auditAllScript -Quiet:$Quiet

function Test-ComponentStatusFresh {
  param([string]$Key, [string]$Label, [string]$Workdir)
  $StatusPath = Join-Path $Workdir 'output\audit\audit-status.json'
  if (-not (Test-Path -LiteralPath $StatusPath)) {
    return [pscustomobject]@{
      key = $Key
      label = $Label
      pass = $false
      fresh = $false
      statusPath = $StatusPath
      statusHash = ''
      statusMtime = ''
      summaryPath = ''
      summaryHash = ''
      summaryMtime = ''
      historySummaryPath = ''
      historySummaryHash = ''
      historySummaryMtime = ''
      runId = ''
      generatedAt = ''
      failureCount = 1
      reason = 'missing status'
      newerFiles = @()
    }
  }

  $statusFile = Get-Item -LiteralPath $StatusPath
  $reasonParts = New-Object System.Collections.Generic.List[string]
  $status = $null
  try {
    $status = Read-Json -Path $StatusPath
    Assert-ComponentEvidence $status $Workdir
  } catch { $reasonParts.Add($_.Exception.Message) }
  $statusPass = $reasonParts.Count -eq 0
  $failureCount = if ($null -ne $status.failureCount) { $status.failureCount } else { 1 }
  $summaryPath = ''
  $historySummaryPath = ''
  $newer = @()
  $sourceHash = ''
  if ($statusPass) {
    $summaryPath = [string]$status.lastSummary
    $historySummaryPath = [string]$status.lastHistorySummary
    $sourceHash = Get-TextHash (Get-ComponentSourceHashes @{ key = $Key; workdir = $Workdir })
    $historyTime = (Get-Item -LiteralPath $historySummaryPath).LastWriteTime
    $auditTime = if ($historyTime -lt $statusFile.LastWriteTime) { $historyTime } else { $statusFile.LastWriteTime }
    $newer = @(Get-ComponentSources $Key $Workdir | Where-Object {
      $_.LastWriteTime -gt $auditTime
    } | Sort-Object LastWriteTime -Descending)
    if ($newer.Count) { $reasonParts.Add('source newer than status') }
  }

  return [pscustomobject]@{
    key = $Key
    label = $Label
    pass = $statusPass
    sourceHash = $sourceHash
    fresh = ($reasonParts.Count -eq 0)
    statusPath = $StatusPath
    statusHash = Get-FileHashSha256 -Path $StatusPath
    statusMtime = Get-FileMtimeIso -Path $StatusPath
    summaryPath = $summaryPath
    summaryHash = Get-FileHashSha256 -Path $summaryPath
    summaryMtime = Get-FileMtimeIso -Path $summaryPath
    historySummaryPath = $historySummaryPath
    historySummaryHash = Get-FileHashSha256 -Path $historySummaryPath
    historySummaryMtime = Get-FileMtimeIso -Path $historySummaryPath
    runId = [string]$status.runId
    generatedAt = [string]$status.generatedAt
    failureCount = $failureCount
    reason = if ($reasonParts.Count) { ($reasonParts -join '; ') } else { 'fresh' }
    newerFiles = @($newer | Select-Object -First 8 | ForEach-Object {
      [pscustomobject]@{
        path = $_.FullName
        lastWriteTime = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')
      }
    })
  }
}

function Get-DecisionSourceTrace {
  param([object[]]$Components)

  return [ordered]@{
    componentStatusFiles = @($Components | ForEach-Object {
      [pscustomobject]@{
        key = $_.key
        statusPath = $_.statusPath
        statusHash = $_.statusHash
        statusMtime = $_.statusMtime
        summaryPath = $_.summaryPath
        summaryHash = $_.summaryHash
        summaryMtime = $_.summaryMtime
      }
    })
  }
}

function Write-Decision {
  param([object]$Decision)
  Write-JsonFile -Path $decisionPath -Value $Decision -Depth 10
}

$steelDir = Resolve-RequiredDirectory -Key 'steel' -Predicate {
  param($dir)
  (Test-ChildPath -BasePath $dir -RelativePath 'plate-check.html') -and
    (Test-ChildPath -BasePath $dir -RelativePath 'audit-tool.ps1')
}
$rcDir = Resolve-RequiredDirectory -Key 'rc' -Predicate {
  param($dir)
  (Test-ChildPath -BasePath $dir -RelativePath 'shared\common.js') -and
    (Test-ChildPath -BasePath $dir -RelativePath 'audit-tool.ps1')
}
$coreDir = Resolve-RequiredDirectory -Key 'core' -Predicate {
  param($dir)
  (Test-ChildPath -BasePath $dir -RelativePath 'core\wind-report.js') -and
    (Test-ChildPath -BasePath $dir -RelativePath 'audit-core.ps1')
}

function Get-PlatformComponentResults {
  Test-ComponentStatusFresh 'steel' 'Steel formal audit' $steelDir
  Test-ComponentStatusFresh 'rc' 'RC audit' $rcDir
  Test-ComponentStatusFresh 'core' 'Structural core audit' $coreDir
}

function Assert-PlatformResults {
  param($Components, $Previous, [switch]$Reuse)
  $summary = Read-Json (Join-Path $root 'output\audit\platform-summary.json')
  if (!$summary.pass -or $summary.failureCount -ne 0) { throw 'platform audit failed' }
  foreach ($item in $Components) {
    $key = $item.key
    if (!$item.fresh) { throw "$($key): $($item.reason)" }
    $prior = $Previous | Where-Object key -eq $key
    $row = @($summary.records | Where-Object key -eq $key)
    if ($row.Count -ne 1 -or !$row[0].pass -or $row[0].runId -ne $item.runId) { throw "$($key): platform record mismatch" }
    if ($Reuse) {
      if ($prior.sourceHash -ne $item.sourceHash -or $prior.statusHash -ne $item.statusHash -or $prior.summaryHash -ne $item.summaryHash) {
        throw "$($key): component changed during refresh"
      }
    } elseif ($prior.runId -eq $item.runId) { throw "$($key): component did not produce a new run" }
  }
}

$refreshScript = Join-Path $root 'refresh-platform-status.ps1'
$componentResults = @()
$reasons = @()
$reuse = $false
try {
  $componentResults = Get-PlatformComponentResults
  $previousResults = $componentResults
  $reasons = @($componentResults | Where-Object { -not $_.fresh } | ForEach-Object {
    "$($_.key): $($_.reason)"
  })
  if ($Force) { $reasons = @('force requested') + $reasons }

  # Older component receipts remain usable. Where we have a source snapshot for
  # this exact run, also reject changed content with preserved file timestamps.
  if (!$reasons.Count -and (Test-Path -LiteralPath $decisionPath)) {
    $last = Read-Json $decisionPath
    if ($last.error) { $reasons += 'previous platform attempt failed' }
    foreach ($item in $componentResults) {
      $prior = $last.components | Where-Object { $_.key -eq $item.key -and $_.runId -eq $item.runId }
      if ($prior.sourceHash -and $prior.sourceHash -ne $item.sourceHash) {
        $reasons += "$($item.key): source hash changed"
      }
    }
  }

  $reuse = !$reasons.Count
  if ($reuse) {
    Write-Status 'Reusing fresh component audit statuses.' 'Green'
    & $refreshScript -Quiet
    if (!$?) { throw 'platform refresh failed' }
  } else {
    Write-Status 'Running full platform audit.' 'Yellow'
    & $auditAllScript -Quiet
    if (!$?) { throw 'platform audit did not complete' }
  }
  $componentResults = Get-PlatformComponentResults
  Assert-PlatformResults $componentResults $previousResults -Reuse:$reuse
  $decision = [ordered]@{
    generatedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    root = $root
    mode = if ($reuse) { 'reuse-status' } else { 'run-audit-all' }
    reused = $reuse
    force = [bool]$Force
    decisionPath = $decisionPath
    reasons = @($reasons)
    sourceTrace = Get-DecisionSourceTrace -Components $componentResults
    components = @($componentResults)
  }
  Write-Decision -Decision $decision
  if ($reuse) {
    Write-Output "platform audit preflight mode=reuse-status reused=True force=$([bool]$Force)"
    foreach ($component in $componentResults) {
      $statusHashShort = $component.statusHash.Substring(0, 12)
      Write-Output "component $($component.key): fresh=$($component.fresh), runId=$($component.runId), generatedAt=$($component.generatedAt), statusHash=$statusHashShort"
    }
  } else {
    Write-Output "platform audit preflight mode=run-audit-all reused=False force=$([bool]$Force)"
  }
  foreach ($reason in $reasons) {
    Write-Output "reason=$reason"
  }
  Write-Output "decision=$decisionLogPath"
  exit 0
} catch {
  $failure = $_.Exception.Message
  try { $componentResults = Get-PlatformComponentResults }
  catch { $failure += " (status read failed: $($_.Exception.Message))" }
  $decision = [ordered]@{
    generatedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    root = $root
    mode = if ($reuse) { 'reuse-status' } else { 'run-audit-all' }
    reused = $false
    force = [bool]$Force
    decisionPath = $decisionPath
    reasons = @($reasons)
    error = $failure
    sourceTrace = Get-DecisionSourceTrace -Components $componentResults
    components = @($componentResults)
  }
  Write-Decision -Decision $decision
  Write-Error $failure
  exit 1
}