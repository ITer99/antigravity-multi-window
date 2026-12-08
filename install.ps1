param(
    [switch]$Restore,
    [string]$AppDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\Antigravity'),
    [string]$BuildDirectory = (Join-Path $PSScriptRoot 'build')
)
$ErrorActionPreference = 'Stop'

function Get-ArchiveHash([string]$File) {
    return (Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash
}

$archive = Join-Path $AppDirectory 'resources\app.asar'
$manifest = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $BuildDirectory 'manifest.json') | ConvertFrom-Json
if ($manifest.originalHash -notmatch '^[0-9a-f]{64}$' -or $manifest.stagedHash -notmatch '^[0-9a-f]{64}$') {
    throw 'Invalid build manifest.'
}
if (Get-Process -Name Antigravity -ErrorAction SilentlyContinue) {
    throw 'Quit every Antigravity window and the tray application before continuing.'
}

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
if ((Test-Path -LiteralPath $backup) -and (Get-ArchiveHash $backup) -ine $manifest.originalHash) {
    throw 'Existing backup SHA-256 mismatch.'
}

$nonce = [guid]::NewGuid().ToString('N')
$incoming = "$archive.$nonce.tmp"
$displaced = "$archive.$nonce.old"
$saveOriginal = -not $Restore -and -not (Test-Path -LiteralPath $backup)
$swapBackup = if ($saveOriginal) { $backup } else { $displaced }

try {
    [IO.File]::Copy($replacement, $incoming, $false)
    if ((Get-ArchiveHash $incoming) -ine $expectedHash) { throw 'Temporary archive SHA-256 mismatch.' }
    if ((Get-ArchiveHash $archive) -ine $current) { throw 'Installed archive changed during installation.' }
    if (Get-Process -Name Antigravity -ErrorAction SilentlyContinue) { throw 'Antigravity started during installation.' }
    [IO.File]::Replace($incoming, $archive, $swapBackup, $false)
    if ((Get-ArchiveHash $archive) -ine $expectedHash) {
        [IO.File]::Copy($swapBackup, $incoming, $false)
        [IO.File]::Replace($incoming, $archive, "$archive.$nonce.rejected", $false)
        throw 'Post-install SHA-256 mismatch. Reinstated the previous archive.'
    }
    if (Test-Path -LiteralPath $displaced) { [IO.File]::Delete($displaced) }
} finally {
    if (Test-Path -LiteralPath $incoming) { [IO.File]::Delete($incoming) }
}

if ($Restore) { Write-Output 'Original archive restored.' }
else { Write-Output "Installed. Original backup: $backup" }
