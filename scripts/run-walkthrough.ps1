[CmdletBinding()]
param(
    [ValidateSet('rehearsal', 'presentation')][string]$Profile = 'rehearsal',
    [ValidateSet('fast', 'presentation')][string]$Pace = 'fast',
    [ValidateSet('full', 'scenario', 'resume', 'validation', 'defence')][string]$Mode = 'full',
    [string]$Scenario = '',
    [string]$RunId = '',
    [string]$Date = '',
    [ValidateSet('Standard', 'LowMemory')][string]$MemoryProfile = 'Standard',
    [bool]$RestartAfterOnboarding = $true,
    [ValidateSet('auto', 'on', 'off')][string]$Choreography = 'auto',
    [switch]$NoChoreography,
    [switch]$NoOverlay,
    [switch]$NoCursor,
    [switch]$NoTerminalWindow,
    [switch]$RecordVideo,
    [switch]$AllowAfterHours,
    [switch]$NoForegroundSwitch
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$cliPath = Join-Path $PSScriptRoot 'walkthrough/cli.mjs'

if (-not (Test-Path -LiteralPath $cliPath)) {
    throw "Walkthrough CLI entrypoint is missing: $cliPath"
}

if ($Mode -eq 'scenario' -and -not $Scenario) {
    throw 'Specify -Scenario <segment-id> when -Mode is scenario.'
}
if ($Mode -eq 'resume' -and -not $RunId) {
    throw 'Specify -RunId <run-id> when -Mode is resume.'
}
if ($Mode -eq 'validation' -and $Profile -eq 'presentation') {
    throw 'Mode validation requires -Profile rehearsal (synthetic identities only).'
}

$effectivePace = if ($PSBoundParameters.ContainsKey('Pace')) {
    $Pace
} elseif ($Profile -eq 'presentation' -or $Mode -eq 'validation') {
    'presentation'
} else {
    $Pace
}

$nodeArgs = @(
    $cliPath,
    '--profile', $Profile,
    '--pace', $effectivePace,
    '--mode', $Mode,
    '--choreography', $Choreography
)
if ($Scenario) { $nodeArgs += @('--scenario', $Scenario) }
if ($RunId) { $nodeArgs += @('--run-id', $RunId) }
if ($Date) { $nodeArgs += @('--date', $Date) }
$cliMemProfile = if ($MemoryProfile -eq 'LowMemory') { 'low-memory' } else { 'standard' }
$nodeArgs += @('--memory-profile', $cliMemProfile)
$nodeArgs += @('--restart-after-onboarding', ($RestartAfterOnboarding.ToString().ToLowerInvariant()))
if ($NoChoreography) { $nodeArgs += '--no-choreography' }
if ($NoOverlay) { $nodeArgs += '--no-overlay' }
if ($NoCursor) { $nodeArgs += '--no-cursor' }
if ($NoTerminalWindow) { $nodeArgs += '--no-terminal-window' }
if ($RecordVideo) { $nodeArgs += '--record-video' }
if ($AllowAfterHours) { $nodeArgs += '--allow-after-hours' }
if ($NoForegroundSwitch) { $nodeArgs += '--no-foreground-switch' }

Push-Location -LiteralPath $repoRoot
try {
    & node @nodeArgs
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
} finally {
    Pop-Location
}
