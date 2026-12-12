[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Start','Status','Stop','StopWorker','RestartWorker')][string]$Action,
    [ValidateRange(1,3)][int]$Worker,
    [ValidateSet('Standard','LowMemory')][string]$MemoryProfile = 'Standard',
    [switch]$Onboarding,
    [switch]$Collections,
    [switch]$ReadOnly,
    [Parameter(DontShow)][switch]$SupervisorChild,
    [string]$ProfilePath
)

$ErrorActionPreference = 'Stop'
if (!$ProfilePath) { $ProfilePath = Join-Path $PSScriptRoot 'profiles/dev-lite-190.json' }
$ProfilePath = (Resolve-Path -LiteralPath $ProfilePath).Path
$definition = Get-Content -Raw -LiteralPath $ProfilePath | ConvertFrom-Json
$root = if ($definition.repoRoot) { $definition.repoRoot } else { Split-Path -Parent $PSScriptRoot }
$state = Join-Path $root 'data/dev-lite'
$logs = Join-Path $state 'logs/r2-demo'
$runPath = Join-Path $logs 'run.json'
$appScript = Join-Path $PSScriptRoot 'dev-lite-app.ps1'
$project = 'block-insure-dev-lite'
$peers = 'insurer','hospital','auditor','bank','oracle'
$baseServices = @('orderer') + @($peers | ForEach-Object { "peer-$_" })
$requiredServices = $baseServices + @('insurance-chaincode')
$knownServices = $requiredServices + @('ca-insurer')
$directPorts = $definition.r2Demo.directAdapterPorts
$mirrorPorts = $definition.r2Demo.mirrorAdapterPorts
$memoryProfileId = if ($MemoryProfile -eq 'LowMemory') { 'low-memory' } else { 'standard' }
$activeProfileSpec = $definition.r2Demo.memoryProfiles.$memoryProfileId
if (-not $activeProfileSpec) { throw "Memory profile '$memoryProfileId' is missing from $ProfilePath." }
$businessFloor = [int]$activeProfileSpec.writeMemoryFloorMiB
$v3Runtime = $definition.chaincodeVersion -in '1.10.0-ml','1.11.0-ml'
$paymentPort = 3414

if (($Action -in @('StopWorker','RestartWorker')) -ne [bool]$Worker) { throw 'Specify -Worker only with StopWorker or RestartWorker.' }
if ($PSBoundParameters.ContainsKey('MemoryProfile') -and $Action -ne 'Start') { throw '-MemoryProfile applies only to Start.' }
if (($Onboarding -or $Collections -or $ReadOnly) -and $Action -ne 'Start') { throw '-Onboarding, -Collections and -ReadOnly apply only to Start.' }
if ($ReadOnly -and ($Onboarding -or $Collections)) { throw '-ReadOnly cannot be used with -Onboarding or -Collections.' }
if ($SupervisorChild -and $Action -ne 'Start') { throw 'The supervisor child only starts the demo.' }

if ($Action -eq 'Start' -and -not $SupervisorChild) {
    New-Item -ItemType Directory -Path $logs -Force | Out-Null
    $stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-ffff') + "-$PID"
    $stdout = Join-Path $logs "$stamp-start.out.log"
    $stderr = Join-Path $logs "$stamp-start.err.log"
    $shell = if ($PSVersionTable.PSEdition -eq 'Desktop') { 'powershell.exe' } else { 'pwsh.exe' }
    $arguments = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        ('"{0}"' -f $PSCommandPath), 'Start', '-SupervisorChild', '-MemoryProfile', $MemoryProfile, '-ProfilePath', ('"{0}"' -f $ProfilePath))
    if ($Onboarding) { $arguments += '-Onboarding' }
    if ($Collections) { $arguments += '-Collections' }
    if ($ReadOnly) { $arguments += '-ReadOnly' }
    # Wait for the supervisor itself rather than detached workers or a caller's output pipe.
    $child = Start-Process -FilePath (Join-Path $PSHOME $shell) -ArgumentList $arguments -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    try {
        # Windows PowerShell must retain the process handle to read the exit code.
        $null = $child.Handle
        if (-not $child.WaitForExit(300000)) {
            throw "Demo startup did not return within five minutes. Check Status and the retained startup logs at $stdout and $stderr."
        }
        Get-Content -LiteralPath $stdout
        if ($child.ExitCode -ne 0) { throw "Demo startup failed (exit $($child.ExitCode)). Diagnostics: $stderr" }
    } finally { $child.Dispose() }
    return
}

function Get-Containers {
    $lines = @(& docker ps --all --no-trunc --filter "label=com.docker.compose.project=$project" --format '{{.ID}}|{{.Names}}|{{.State}}')
    if ($LASTEXITCODE) { throw 'Could not inspect the local Docker engine.' }
    $containers = @{}
    foreach ($line in $lines) {
        if ($line -match '^([a-f0-9]{64})\|block-insure-dev-lite-([a-z-]+)-1\|([a-z]+)$' -and $Matches[2] -in $knownServices) {
            $containers[$Matches[2]] = @{ Id = $Matches[1]; State = $Matches[3] }
        }
    }
    return $containers
}

function Get-AvailableMemory {
    return [int][math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024)
}

function Write-RunReceipt($Record) {
    $Record | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $runPath -Encoding Ascii
}

function Assert-RunProfile($Record) {
    if ($Record.PackageId -and ($Record.ChaincodeVersion -cne $definition.chaincodeVersion -or
        -not $Record.PackageId.EndsWith(":$($definition.r2CandidateRuntime.packageSha256)", [StringComparison]::Ordinal))) {
        throw 'Select the profile for the recorded R2 runtime.'
    }
}

function Start-OwnedContainer([string]$Service, $Record) {
    $container = (Get-Containers)[$Service]
    if (-not $container -or $container.State -notin @('created','exited')) { throw "Expected the stopped retained dev-lite $Service container." }
    $Record.Containers += [pscustomobject]@{ Service = $Service; Id = $container.Id }
    Write-RunReceipt $Record
    & docker start $container.Id | Out-Null
    if ($LASTEXITCODE) { throw "Could not start dev-lite $Service." }
}

function Start-Ccaas($Runtime, $Record) {
    $imageId = & docker image inspect $Runtime.image --format '{{.Id}}'
    if ($LASTEXITCODE -or $imageId -notmatch '^sha256:[a-f0-9]{64}$') { throw 'The pinned ccaas image is absent from the local cache.' }
    $create = {
        param([string]$Mode)
        $savedId = $env:DEV_LITE_CCAAS_PACKAGE_ID
        $savedData = $env:DEV_LITE_DATA_DIR
        $savedArtifacts = $env:DEV_LITE_CCAAS_ARTIFACT_DIRECTORY
        $savedProject = $env:DEV_LITE_COMPOSE_PROJECT
        try {
            $env:DEV_LITE_CCAAS_PACKAGE_ID = $Runtime.packageId
            $env:DEV_LITE_DATA_DIR = 'dev-lite'
            $env:DEV_LITE_CCAAS_ARTIFACT_DIRECTORY = if ($Runtime.artifactDirectory) { $Runtime.artifactDirectory } else { 'r2' }
            $env:DEV_LITE_COMPOSE_PROJECT = $project
            & docker compose --project-name $project --file (Join-Path $root 'network/compose/compose-dev-lite.yaml') --profile ccaas `
                create --no-build $Mode --pull never $Runtime.service | Out-Null
            if ($LASTEXITCODE) { throw 'Could not create the pinned ccaas service from the cached image.' }
        } finally {
            $env:DEV_LITE_CCAAS_PACKAGE_ID = $savedId
            $env:DEV_LITE_DATA_DIR = $savedData
            $env:DEV_LITE_CCAAS_ARTIFACT_DIRECTORY = $savedArtifacts
            $env:DEV_LITE_COMPOSE_PROJECT = $savedProject
        }
    }
    if (-not (Get-Containers)[$Runtime.service]) { & $create '--no-recreate' }
    $existing = (Get-Containers)[$Runtime.service]
    if (-not $existing) { throw 'The ccaas service container is missing.' }
    $environment = @(& docker inspect --type container --format '{{range .Config.Env}}{{println .}}{{end}}' $existing.Id)
    if ($LASTEXITCODE) { throw 'Could not inspect the ccaas service container.' }
    if ("CHAINCODE_ID=$($Runtime.packageId)" -notin $environment) {
        # After a lifecycle upgrade the stopped chaincode server still carries the
        # previous package ID. It is stateless (one read-only binary mount, no
        # volumes), so recreate it only while stopped; never replace a running one.
        $running = & docker inspect --type container --format '{{.State.Running}}' $existing.Id
        if ($LASTEXITCODE -or $running -ne 'false') { throw 'The retained ccaas container is bound to a different package ID.' }
        & $create '--force-recreate'
        $existing = (Get-Containers)[$Runtime.service]
        $environment = @(& docker inspect --type container --format '{{range .Config.Env}}{{println .}}{{end}}' $existing.Id)
        if ($LASTEXITCODE -or "CHAINCODE_ID=$($Runtime.packageId)" -notin $environment) {
            throw 'The recreated ccaas container is bound to a different package ID.'
        }
    }
    $containerImage = & docker inspect --type container --format '{{.Image}}' $existing.Id
    if ($LASTEXITCODE -or $containerImage -ne $imageId) { throw 'The retained ccaas container uses a different image.' }
    Start-OwnedContainer $Runtime.service $Record
}

function Start-Adapter([ValidateSet('publisher','mirror','bank')][string]$Name, $Record, $Secrets) {
    $arguments = @('services/integrations/source-adapters/server.mjs','--r1-only','--serve-existing')
    $direct = Join-Path $state 'source-adapters'
    if ($Name -eq 'mirror') {
        $ports = $mirrorPorts
        $arguments += @('--root',(Join-Path $state 'source-adapters-mirror'),'--mirror-from',$direct)
    } elseif ($Name -eq 'publisher') {
        $ports = $directPorts
        $arguments += @('--root',$direct)
        if (-not $Record.ReadOnly) { $arguments += '--publish-medical' }
    }
    $tokenNames = @('ORACLE_ADAPTER_TOKEN_ORACLE1','ORACLE_ADAPTER_TOKEN_ORACLE2','ORACLE_ADAPTER_TOKEN_ORACLE3','ORACLE_REGISTRY_API_TOKEN')
    $healthPath = '/health'
    if ($Name -eq 'bank') {
        $arguments = @('services/integrations/source-adapters/server.mjs','--v3-payment','--root',(Join-Path $state 'source-adapters-bank'),'--port-payment',"$paymentPort")
        $ports = @($paymentPort)
        $tokenNames += 'ORACLE_PAYMENT_PUBLISHER_TOKEN'
        $healthPath = '/v3/health'
    } else {
        $arguments += @('--port-his',"$($ports[0])",'--port-regulator',"$($ports[1])",'--port-receipt',"$($ports[2])")
        if ($v3Runtime) { $arguments += '--v3' }
    }
    $saved = @{}
    $savedMemoryEnv = [Environment]::GetEnvironmentVariable('FABRIC_MEMORY_PROFILE', 'Process')
    try {
        foreach ($setting in $tokenNames) {
            $saved[$setting] = [Environment]::GetEnvironmentVariable($setting, 'Process')
            [Environment]::SetEnvironmentVariable($setting, $Secrets.$setting, 'Process')
        }
        [Environment]::SetEnvironmentVariable('FABRIC_MEMORY_PROFILE', $memoryProfileId, 'Process')
        $stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-ffff')
        $childJson = & node (Join-Path $PSScriptRoot 'start-background-node.mjs') --directory $root `
            --stdout (Join-Path $logs "$stamp-$name.out.log") --stderr (Join-Path $logs "$stamp-$name.err.log") -- @arguments
        if ($LASTEXITCODE) { throw "Could not start the R2 $name process." }
        $child = Get-Process -Id ($childJson | ConvertFrom-Json).id
        $Record.Adapters += [pscustomobject]@{ Name = $name; Id = $child.Id; Started = $child.StartTime.ToUniversalTime().Ticks.ToString() }
        Write-RunReceipt $Record
    } finally {
        foreach ($setting in $saved.Keys) { [Environment]::SetEnvironmentVariable($setting, $saved[$setting], 'Process') }
        [Environment]::SetEnvironmentVariable('FABRIC_MEMORY_PROFILE', $savedMemoryEnv, 'Process')
    }
    $wait = [Diagnostics.Stopwatch]::StartNew()
    while ($wait.Elapsed.TotalSeconds -lt 30 -and -not $child.HasExited) {
        if (@($ports | Where-Object { Get-HttpHealth "http://127.0.0.1:$_$healthPath" }).Count -eq $ports.Count) { return }
        Start-Sleep -Seconds 1
    }
    throw "R2 $name health is unavailable. Inspect its local log."
}

function Get-HttpHealth([string]$Url) {
    try { return Invoke-RestMethod $Url -TimeoutSec 2 } catch { return $null }
}

function Read-TimingProfile {
    $result = & node (Join-Path $PSScriptRoot 'dev-lite-peer-preflight.mjs') --timing-profile-only
    if ($LASTEXITCODE -eq 0) { return $result | ConvertFrom-Json }
    return $null
}

function Stop-Run($Record) {
    $failed = $false
    if ($Record.AppStarted) {
        try { & $appScript -R2Demo -Stop -ProfilePath $ProfilePath } catch { $failed = $true; Write-Warning 'Could not stop every tracked web or Oracle process.' }
    }
    foreach ($item in $Record.Adapters) {
        if ($item.Id -notmatch '^\d+$' -or $item.Started -notmatch '^\d+$') { $failed = $true; continue }
        $process = Get-Process -Id ([int]$item.Id) -ErrorAction SilentlyContinue
        if ($process -and $process.ProcessName -eq 'node' -and $process.StartTime.ToUniversalTime().Ticks -eq [long]$item.Started) {
            try { Stop-Process -InputObject $process } catch { $failed = $true; Write-Warning "Could not stop the tracked R2 $($item.Name)." }
        }
    }
    $containers = Get-Containers
    for ($index = $Record.Containers.Count - 1; $index -ge 0; $index--) {
        $item = $Record.Containers[$index]
        if ($item.Service -notin $knownServices -or $item.Id -notmatch '^[a-f0-9]{64}$') { $failed = $true; continue }
        $current = $containers[$item.Service]
        if ($current -and $current.Id -eq $item.Id -and $current.State -in @('running','restarting','paused')) {
            & docker stop --timeout 10 $item.Id | Out-Null
            if ($LASTEXITCODE) { $failed = $true; Write-Warning "Could not stop tracked dev-lite $($item.Service)." }
        }
    }
    if ($failed) { throw 'Some R2 resources still need cleanup. The run receipt is retained.' }
    Remove-Item -LiteralPath $runPath
}

function Show-Status {
    $run = if (Test-Path -LiteralPath $runPath) { Get-Content -Raw -LiteralPath $runPath | ConvertFrom-Json }
    Assert-RunProfile $run
    $statusProfileId = if ($run -and $run.MemoryProfile) { [string]$run.MemoryProfile } else { 'standard' }
    $statusProfileSpec = $definition.r2Demo.memoryProfiles.$statusProfileId
    if (-not $statusProfileSpec) { throw "Invalid persisted MemoryProfile '$statusProfileId' in $runPath." }
    $statusWriteFloor = [int]$statusProfileSpec.writeMemoryFloorMiB
    $containers = Get-Containers
    $running = @($knownServices | Where-Object { $containers[$_] -and $containers[$_].State -eq 'running' })
    $ports = @($definition.webPort,3311,3312,3313) + @($directPorts) + @($mirrorPorts)
    if ($v3Runtime) { $ports += $paymentPort }
    $listening = @(Get-NetTCPConnection -LocalPort $ports -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort -Unique)
    $syncMismatches = [Collections.Generic.List[string]]::new()
    $web = if ($definition.webPort -in $listening) { Get-HttpHealth "http://127.0.0.1:$($definition.webPort)/api/fabric/health" }
    if ($web -and $web.memoryProfile -ne $statusProfileId) {
        $syncMismatches.Add("web=$($web.memoryProfile)")
    }
    $workers = @(1..3 | Where-Object {
        $port = 3310 + $_
        $health = if ($port -in $listening) { Get-HttpHealth "http://127.0.0.1:$port/health" }
        $isUp = $health.status -in @('ONLINE','PROCESSING') -and $health.oracleId -eq "oracle$_"
        if ($isUp -and $health.memoryProfile -ne $statusProfileId) {
            $syncMismatches.Add("oracle$_=$($health.memoryProfile)")
        }
        $isUp
    } | ForEach-Object { "oracle$_" })
    $adapters = @((@($directPorts) + @($mirrorPorts)) | Where-Object {
        if ($_ -notin $listening) { return $false }
        $health = Get-HttpHealth "http://127.0.0.1:$_/health"
        $isUp = $health.status -eq 'ONLINE'
        if ($isUp -and $health.memoryProfile -ne $statusProfileId) {
            $syncMismatches.Add("adapter_${_}=$($health.memoryProfile)")
        }
        $isUp
    })
    if ($v3Runtime -and $paymentPort -in $listening) {
        $bankHealth = Get-HttpHealth "http://127.0.0.1:$paymentPort/v3/health"
        if ($bankHealth.status -eq 'ONLINE') {
            if ($bankHealth.memoryProfile -ne $statusProfileId) {
                $syncMismatches.Add("adapter_${paymentPort}=$($bankHealth.memoryProfile)")
            }
            $adapters += $paymentPort
        }
    }
    $timing = if ('insurance-chaincode' -in $running -and 'peer-insurer' -in $running) { Read-TimingProfile }
    $available = Get-AvailableMemory
    $expectedAdapters = if ($v3Runtime -and -not $run.ReadOnly) { 7 } else { 6 }
    $missing = @($requiredServices | Where-Object { $_ -notin $running })
    $profileSynced = $syncMismatches.Count -eq 0
    $healthy = -not $missing.Count -and $web.channel -eq $definition.channel -and $web.schemaVersion -eq $definition.schemaVersion -and
        $workers.Count -eq 3 -and $adapters.Count -eq $expectedAdapters -and $timing -and $run -and $profileSynced
    $syncDisplay = if ($syncMismatches.Count) { "MISMATCH ($($syncMismatches -join '; '))" } elseif ($run -and $web -and $workers.Count -gt 0) { 'OK' } else { 'unavailable' }
    [pscustomobject]@{
        Status = if ($healthy) { 'HEALTHY' } elseif ($running.Count -or $workers.Count -or $adapters.Count -or $web) { 'PARTIAL' } else { 'STOPPED' }
        Channel = $definition.channel
        ExpectedSequence = $definition.expectedSequence
        TimingProfile = if ($timing) { "$($timing.profile) (revision $($timing.revision))" } else { 'unavailable' }
        Containers = $running -join ', '
        Workers = $workers -join ', '
        AdapterListeners = "$($adapters.Count)/$expectedAdapters"
        Web = if ($web.channel -eq $definition.channel -and $web.schemaVersion -eq $definition.schemaVersion) { "http://127.0.0.1:$($definition.webPort)" } else { 'unavailable' }
        MemoryProfile = $statusProfileId
        MemoryProfileSync = $syncDisplay
        AvailableMemoryMiB = $available
        LifecycleFloorMiB = [int]$statusProfileSpec.lifecycleMemoryFloorMiB
        BusinessWriteFloorMiB = $statusWriteFloor
        ScreenshotFloorMiB = [int]$statusProfileSpec.screenshotMemoryFloorMiB
        BusinessMemoryReady = $available -ge $statusWriteFloor
    } | Format-List
}

if ($Action -eq 'Status') { Show-Status; return }
if ($Action -eq 'Stop' -and -not (Test-Path -LiteralPath $runPath)) { Write-Output 'No R2 demo run is recorded.'; return }

New-Item -ItemType Directory -Path $logs -Force | Out-Null
$operationLock = [IO.File]::Open((Join-Path $logs 'operation.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
    if ($Action -ne 'Start') {
        if (-not (Test-Path -LiteralPath $runPath)) { throw 'No R2 demo run is recorded.' }
        $record = Get-Content -Raw -LiteralPath $runPath | ConvertFrom-Json
        if ($Action -eq 'Stop') { Stop-Run $record; Write-Output 'Stopped the tracked R2 demo.'; return }
        if (-not $record.AppStarted) { throw 'The R2 application did not reach its startup stage.' }
        Assert-RunProfile $record
        & $appScript -R2Demo -Stop -Worker $Worker -ProfilePath $ProfilePath
        if ($Action -eq 'RestartWorker') {
            $persistedProfileId = if ($record.MemoryProfile) { [string]$record.MemoryProfile } else { 'standard' }
            $restartProfile = switch ($persistedProfileId) {
                'standard' { 'Standard' }
                'low-memory' { 'LowMemory' }
                default { throw "Invalid persisted MemoryProfile '$persistedProfileId' in run receipt." }
            }
            & $appScript -R2Demo -Production -Worker $Worker -MemoryProfile $restartProfile -ProfilePath $ProfilePath -ReadOnly:([bool]$record.ReadOnly)
        }
        return
    }

    if (Test-Path -LiteralPath $runPath) { throw 'An R2 demo run is already recorded. Use Status or Stop.' }
    if (@(Get-ChildItem -LiteralPath (Join-Path $logs 'apps') -Filter '*.pid.json' -File -ErrorAction SilentlyContinue).Count) {
        throw 'Application PID receipts exist without an R2 demo run receipt.'
    }
    $runtimeJson = & node (Join-Path $PSScriptRoot 'r2-demo-runtime.mjs') --profile $ProfilePath
    if ($LASTEXITCODE) { throw 'The active R2 profile or package did not pass its identity check.' }
    $runtime = $runtimeJson | ConvertFrom-Json
    & $appScript -R2Demo -Production -CheckProduction -ProfilePath $ProfilePath
    $foreign = @(& docker ps --filter 'label=com.docker.compose.service=orderer' --format '{{.Names}}')
    if ($LASTEXITCODE -or $foreign.Count) { throw 'The R2 demo needs exclusive use of Fabric. Check running orderers and the Docker engine.' }
    $existing = Get-Containers
    $requested = if ($Onboarding) { $knownServices } else { $requiredServices }
    if (@($requested | Where-Object { $existing[$_] -and $existing[$_].State -notin @('exited','created') }).Count) {
        throw 'A required dev-lite service is already running outside this R2 demo.'
    }
    $ports = @($definition.webPort,3311,3312,3313) + @($directPorts) + @($mirrorPorts)
    if ($v3Runtime) { $ports += $paymentPort }
    if (@(Get-NetTCPConnection -LocalPort $ports -State Listen -ErrorAction SilentlyContinue).Count) { throw 'An R2 application or adapter port is occupied.' }
    $secrets = Get-Content -Raw -LiteralPath (Join-Path $state 'app-secrets.json') | ConvertFrom-Json
    foreach ($name in 'ORACLE_ADAPTER_TOKEN_ORACLE1','ORACLE_ADAPTER_TOKEN_ORACLE2','ORACLE_ADAPTER_TOKEN_ORACLE3','ORACLE_REGISTRY_API_TOKEN') {
        if (-not $secrets.$name) { throw "The retained adapter setting $name is missing." }
    }
    if ($v3Runtime -and -not $ReadOnly -and -not $secrets.ORACLE_PAYMENT_PUBLISHER_TOKEN) {
        throw 'The Oracle v3 Bank publication credential is missing.'
    }
    $availAtStart = Get-AvailableMemory
    if ($availAtStart -lt $businessFloor) { throw "Full R2 startup requires $businessFloor MiB available (profile: $memoryProfileId; observed $availAtStart MiB)." }
    $record = [pscustomobject]@{ Containers = @(); Adapters = @(); AppStarted = $false; ReadOnly = [bool]$ReadOnly;
        PackageId = $runtime.packageId; ChaincodeVersion = $definition.chaincodeVersion;
        MemoryProfile = $memoryProfileId; MemoryProfileCli = $MemoryProfile; BusinessWriteFloorMiB = $businessFloor }
    Write-RunReceipt $record
    try {
        foreach ($service in $baseServices) { Start-OwnedContainer $service $record }
        $gossipWait = [Diagnostics.Stopwatch]::StartNew()
        do {
            & wsl.exe -d Ubuntu --cd $root --exec bash network/scripts/read-dev-lite-gossip.sh $definition.channel
            if ($LASTEXITCODE -eq 0) {
                & wsl.exe -d Ubuntu --cd $root --exec bash network/scripts/read-dev-lite-gossip.sh $definition.channel insurer auditor
            }
            if ($LASTEXITCODE -eq 0) { break }
            if ($LASTEXITCODE -eq 2) { throw 'The retained discovery configuration is incomplete.' }
            if ($gossipWait.Elapsed.TotalSeconds -ge 60) { throw 'Private-data peers did not converge within the gossip wait.' }
            Start-Sleep -Seconds 2
        } while ($true)
        if ((Get-AvailableMemory) -lt [int]$activeProfileSpec.lifecycleMemoryFloorMiB) { throw "Available memory is below the $([int]$activeProfileSpec.lifecycleMemoryFloorMiB) MiB lifecycle readback floor." }
        & wsl.exe -d Ubuntu --cd $root --exec bash network/scripts/read-dev-lite-sequence.sh $definition.channel $definition.chaincodeName `
            $runtime.packageId "$($runtime.sequence)" $definition.chaincodeVersion
        if ($LASTEXITCODE) { throw 'Five-peer committed definition and package readback failed.' }
        Start-Ccaas $runtime $record
        $runtimeWait = [Diagnostics.Stopwatch]::StartNew()
        do {
            $timing = Read-TimingProfile
            if ($timing) { break }
            if ($runtimeWait.Elapsed.TotalSeconds -ge 40) { throw 'The ccaas service did not answer the timing profile read.' }
            Start-Sleep -Seconds 2
        } while ($true)
        if ($Onboarding) { Start-OwnedContainer 'ca-insurer' $record }
        Start-Adapter 'publisher' $record $secrets
        Start-Adapter 'mirror' $record $secrets
        if ($v3Runtime -and -not $ReadOnly) { Start-Adapter 'bank' $record $secrets }
        $record.AppStarted = $true
        Write-RunReceipt $record
        & $appScript -R2Demo -Production -Collections:$Collections -ReadOnly:$ReadOnly -MemoryProfile $MemoryProfile -ProfilePath $ProfilePath
        Show-Status
    } catch {
        $startupError = $_
        try { Stop-Run $record } catch { Write-Warning 'Startup cleanup could not stop every tracked resource. Run Status and Stop.' }
        throw $startupError
    }
} finally {
    $operationLock.Dispose()
}
