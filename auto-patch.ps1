[CmdletBinding(DefaultParameterSetName = 'Repair')]
param(
    [Parameter(ParameterSetName = 'Repair')][switch]$Watch,
    [Parameter(Mandatory, ParameterSetName = 'Restore')][switch]$Restore,
    [string]$AppDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\Antigravity'),
    [Parameter(ParameterSetName = 'Repair')][string]$PluginsDirectory = (Join-Path $env:USERPROFILE '.gemini\config\plugins'),
    [ValidateRange(1, 3600)][int]$PollSeconds = 5
)
$ErrorActionPreference = 'Stop'

function Get-ArchiveHash([string]$File) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash
}

$app = (Resolve-Path -LiteralPath $AppDirectory).ProviderPath
$exe = Join-Path $app 'Antigravity.exe'
$archive = Join-Path $app 'resources\app.asar'
$profiles = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $PSScriptRoot 'auto-compatibility.json') | ConvertFrom-Json
$node = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$stage = Join-Path $PSScriptRoot 'stage.cjs'
$install = Join-Path $PSScriptRoot 'install.ps1'
$fileOpen = Join-Path $PSScriptRoot 'file-open-patch.cjs'
$installFileOpen = Join-Path $PSScriptRoot 'install-file-open.ps1'
$starlight = Join-Path $PluginsDirectory 'antigravity-custom-wallpaper'
$buildRoot = Join-Path $PSScriptRoot 'build'
$lastVerified = $null
$waiting = $false

while ($true) {
    if (Get-Process -Name Antigravity -ErrorAction SilentlyContinue) {
        if (-not $waiting) {
            Write-Output 'Antigravity is running. Waiting for a normal exit (including the system tray).'
            $waiting = $true
        }
        Start-Sleep -Seconds $PollSeconds
        continue
    }
    $waiting = $false

    $version = [string](Get-Item -LiteralPath $exe).VersionInfo.FileVersion
    $profile = $profiles.PSObject.Properties[$version]
    if (-not $profile -or $profile.Value -notmatch '^[0-9a-f]{64}$') {
        throw "Antigravity $version has no verified auto-patch profile. No archive was changed."
    }
    $trustedHash = $profile.Value.ToLowerInvariant()
    $backup = "$archive.multi-window-$($trustedHash.Substring(0, 12)).bak"
    $currentHash = Get-ArchiveHash $archive
    $backupHash = if ([IO.File]::Exists($backup)) { Get-ArchiveHash $backup }
    if ($backupHash -and $backupHash -ine $trustedHash) {
        throw "Original backup failed SHA-256 verification: $backup"
    }
    $observation = "$version|$currentHash|$backupHash"
    $candidate = $null
    try {
        $filePlan = $null
        if (-not $Restore -and (Test-Path -LiteralPath $starlight)) {
            $planJson = & $node $fileOpen $starlight
            if ($LASTEXITCODE -ne 0) { throw 'File-open compatibility verification failed. No repair was installed.' }
            $filePlan = $planJson | ConvertFrom-Json
        }

        if (-not $Watch -or $observation -ne $lastVerified) {
            $isOriginal = $currentHash -ieq $trustedHash
            if (-not $isOriginal -and -not $backupHash) {
                throw "Antigravity $version archive is unknown and no verified backup exists. Current SHA-256: $currentHash"
            }
            [IO.Directory]::CreateDirectory($buildRoot) | Out-Null
            $candidate = Join-Path $buildRoot ('auto-' + [guid]::NewGuid().ToString('N'))
            $source = if ($isOriginal) { $archive } else { $backup }
            & $node $stage $source $candidate $version $trustedHash
            if ($LASTEXITCODE -ne 0) { throw 'Build or anchor verification failed. No archive was changed.' }
            $manifest = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $candidate 'manifest.json') | ConvertFrom-Json
            if ($manifest.antigravityVersion -ne $version -or $manifest.originalHash -ine $trustedHash) {
                throw 'The executable version, ASAR version or original SHA-256 does not match the verified profile.'
            }
            if (-not $isOriginal -and $currentHash -ine $manifest.stagedHash) {
                throw "Archive matches neither the trusted original nor this patch build. Current SHA-256: $currentHash"
            }

            & $install -Restore:$Restore -AppDirectory $app -BuildDirectory $candidate -ExpectedVersion $version
            $activeHash = if ($Restore) { $trustedHash } else { $manifest.stagedHash }
            $lastVerified = "$version|$activeHash|$trustedHash"
        }
        if ($filePlan) {
            & $installFileOpen -PluginDirectory $starlight -BackupDirectory (Join-Path $buildRoot 'file-open-backups') -Plan $filePlan
        }
    } catch [OperationCanceledException] {
        Write-Output 'Antigravity opened during verification. Waiting for a normal exit.'
        $waiting = $true
        continue
    } finally {
        if ($candidate -and [IO.Directory]::Exists($candidate)) {
            [IO.File]::Delete((Join-Path $candidate 'manifest.json'))
            [IO.File]::Delete((Join-Path $candidate 'app.asar'))
            [IO.Directory]::Delete($candidate)
        }
    }

    if (-not $Watch) { break }
    Start-Sleep -Seconds $PollSeconds
}
