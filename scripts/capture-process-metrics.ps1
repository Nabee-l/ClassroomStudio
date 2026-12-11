param(
  [Parameter(Mandatory = $true)]
  [int]$RootProcessId,
  [int]$DurationSeconds = 60,
  [int]$IntervalMilliseconds = 1000,
  [string]$OutputPath = "work/benchmarks/process-$RootProcessId.csv"
)

$ErrorActionPreference = 'Stop'
$outputDirectory = Split-Path -Parent $OutputPath
if ($outputDirectory) { New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null }
$previousCpu = @{}
$previousSampleAt = $null
$startedAt = Get-Date
$rows = [System.Collections.Generic.List[object]]::new()

function Get-ProcessTreeIds([int]$RootId) {
  $processes = Get-CimInstance -ClassName Win32_Process
  $children = @{}
  foreach ($process in $processes) {
    $parent = [int]$process.ParentProcessId
    if (-not $children.ContainsKey($parent)) { $children[$parent] = [System.Collections.Generic.List[int]]::new() }
    $children[$parent].Add([int]$process.ProcessId)
  }
  $ids = [System.Collections.Generic.HashSet[int]]::new()
  $pending = [System.Collections.Generic.Queue[int]]::new()
  $pending.Enqueue($RootId)
  while ($pending.Count -gt 0) {
    $current = $pending.Dequeue()
    if (-not $ids.Add($current)) { continue }
    if ($children.ContainsKey($current)) {
      foreach ($child in $children[$current]) { $pending.Enqueue($child) }
    }
  }
  return $ids
}

while (((Get-Date) - $startedAt).TotalSeconds -lt $DurationSeconds) {
  $sampleAt = Get-Date
  $ids = Get-ProcessTreeIds -RootId $RootProcessId
  $processIdArray = @($ids | ForEach-Object { $_ })
  $processes = @(Get-Process -Id $processIdArray -ErrorAction SilentlyContinue)
  $privateBytes = [double](($processes | Measure-Object -Property PrivateMemorySize64 -Sum).Sum)
  $workingSetBytes = [double](($processes | Measure-Object -Property WorkingSet64 -Sum).Sum)
  $cpuSeconds = 0.0
  foreach ($process in $processes) {
    $currentCpu = [double]$process.CPU
    if ($previousCpu.ContainsKey($process.Id)) { $cpuSeconds += [Math]::Max(0, $currentCpu - $previousCpu[$process.Id]) }
    $previousCpu[$process.Id] = $currentCpu
  }
  $elapsedSeconds = if ($previousSampleAt) { [Math]::Max(.001, ($sampleAt - $previousSampleAt).TotalSeconds) } else { $IntervalMilliseconds / 1000.0 }
  $cpuPercent = 100.0 * $cpuSeconds / ($elapsedSeconds * [Environment]::ProcessorCount)
  $rows.Add([pscustomobject]@{
    Timestamp = $sampleAt.ToString('o')
    RootProcessId = $RootProcessId
    ProcessCount = $processes.Count
    SampleDurationMs = [Math]::Round($elapsedSeconds * 1000, 1)
    PrivateBytes = [long]$privateBytes
    WorkingSetBytes = [long]$workingSetBytes
    CpuPercentOfTotalMachine = [Math]::Round($cpuPercent, 3)
  })
  $previousSampleAt = $sampleAt
  Start-Sleep -Milliseconds $IntervalMilliseconds
}

$rows | Export-Csv -LiteralPath $OutputPath -NoTypeInformation -Encoding utf8
Write-Output "Wrote $($rows.Count) samples to $OutputPath"
Write-Output 'This captures process-tree memory and CPU only. Use ETW/WPA or equivalent for GPU and frame pacing.'
