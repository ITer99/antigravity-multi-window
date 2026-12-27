param(
    [switch]$Restore,
    [string]$AppDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\Antigravity'),
    [string]$BuildDirectory = (Join-Path $PSScriptRoot 'build'),
    [string]$ExpectedVersion
)
$ErrorActionPreference = 'Stop'

function Get-ArchiveHash([string]$File) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash
}

function Assert-ClientStopped {
    if (Get-Process -Name Antigravity -ErrorAction SilentlyContinue) {
        throw [OperationCanceledException]::new('Antigravity is running. Wait for all windows and the tray application to exit.')
    }
}

function Assert-ExpectedVersion {
    if (-not $ExpectedVersion) { return }
    $exe = Get-Item -LiteralPath (Join-Path $AppDirectory 'Antigravity.exe')
    if ($exe.VersionInfo.FileVersion -ne $ExpectedVersion -or $manifest.antigravityVersion -ne $ExpectedVersion) {
        throw 'Antigravity version changed before replacement.'
    }
}

$archive = (Resolve-Path -LiteralPath (Join-Path $AppDirectory 'resources\app.asar')).ProviderPath
$manifest = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $BuildDirectory 'manifest.json') | ConvertFrom-Json
if ($manifest.originalHash -notmatch '^[0-9a-f]{64}$' -or $manifest.stagedHash -notmatch '^[0-9a-f]{64}$' -or
    $manifest.originalHash -ieq $manifest.stagedHash) {
    throw 'Invalid build manifest.'
}

$sha = [Security.Cryptography.SHA256]::Create()
try {
    $lockId = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($archive.ToLowerInvariant()))).Replace('-', '')
} finally { $sha.Dispose() }
$mutex = [Threading.Mutex]::new($false, "Local\AntigravityMultiWindow-$lockId")
$locked = $false

try {
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'Another multi-window install or rollback is in progress.' }
    Assert-ClientStopped
    Assert-ExpectedVersion

    $backup = "$archive.multi-window-$($manifest.originalHash.Substring(0, 12)).bak"
    $current = Get-ArchiveHash $archive
    if ($Restore) {
        if ($current -ieq $manifest.originalHash) { Write-Output 'Original archive already active.'; return }
        if ($current -ine $manifest.stagedHash) { throw 'Current archive is not this build. Restore cancelled.' }
        $expectedHash = $manifest.originalHash
        $replacement = $backup
    } else {
        if ($current -ieq $manifest.stagedHash) {
            if ((Get-ArchiveHash $backup) -ine $manifest.originalHash) { throw 'Original backup SHA-256 mismatch.' }
            Write-Output "Already installed. Backup: $backup"
            return
        }
        if ($current -ine $manifest.originalHash) { throw 'Current archive differs from the build source. Installation cancelled.' }
        $expectedHash = $manifest.stagedHash
        $replacement = Join-Path $BuildDirectory 'app.asar'
    }
    if ((Get-ArchiveHash $replacement) -ine $expectedHash) { throw 'Replacement archive SHA-256 mismatch.' }

    $nonce = [guid]::NewGuid().ToString('N')
    $incoming = "$archive.$nonce.tmp"
    $previous = "$archive.$nonce.old"
    $backupTemp = "$backup.$nonce.tmp"
    try {
        if (-not $Restore -and -not [IO.File]::Exists($backup)) {
            [IO.File]::Copy($archive, $backupTemp, $false)
            if ((Get-ArchiveHash $backupTemp) -ine $manifest.originalHash) { throw 'Original archive changed while backing it up.' }
            [IO.File]::Move($backupTemp, $backup)
        }
        if ((Get-ArchiveHash $backup) -ine $manifest.originalHash) { throw 'Existing backup SHA-256 mismatch.' }

        [IO.File]::Copy($replacement, $incoming, $false)
        if ((Get-ArchiveHash $incoming) -ine $expectedHash) { throw 'Temporary archive SHA-256 mismatch.' }
        Assert-ExpectedVersion
        if ((Get-ArchiveHash $archive) -ine $current) { throw 'Installed archive changed during installation.' }
        Assert-ClientStopped

        try {
            [IO.File]::Replace($incoming, $archive, $previous, $false)
            if ((Get-ArchiveHash $archive) -ine $expectedHash) { throw 'Post-install SHA-256 mismatch.' }
            if ((Get-ArchiveHash $previous) -ine $current) { throw 'Pre-replacement archive changed during installation.' }
        } catch {
            $failure = $_
            if ([IO.File]::Exists($previous)) {
                try {
                    $previousHash = Get-ArchiveHash $previous
                    [IO.File]::Copy($previous, $incoming, $true)
                    if ((Get-ArchiveHash $incoming) -ine $previousHash) { throw 'Rollback archive copy failed verification.' }
                    if ([IO.File]::Exists($archive)) {
                        [IO.File]::Replace($incoming, $archive, "$archive.$nonce.rejected", $false)
                    } else {
                        [IO.File]::Move($incoming, $archive)
                    }
                    if ((Get-ArchiveHash $archive) -ine $previousHash) { throw 'Restored archive failed verification.' }
                    [IO.File]::Delete($previous)
                } catch {
                    throw "Replacement failed. Automatic rollback could not be verified. Recovery copy: $previous. $($_.Exception.Message)"
                }
                throw "$($failure.Exception.Message) The previous archive was restored and verified."
            }
            throw $failure
        }
        [IO.File]::Delete($previous)
    } finally {
        [IO.File]::Delete($incoming)
        [IO.File]::Delete($backupTemp)
    }

    if ($Restore) { Write-Output 'Original archive restored.' }
    else { Write-Output "Installed. Original backup: $backup" }
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
