param(
    [Parameter(Mandatory)][string]$PluginDirectory,
    [Parameter(Mandatory)][string]$BackupDirectory,
    [Parameter(Mandatory)]$Plan
)
$ErrorActionPreference = 'Stop'

function Get-FileOpenHash([string]$File) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash
}

function Assert-FileOpenClientStopped {
    if (Get-Process -Name Antigravity -ErrorAction SilentlyContinue) {
        throw [OperationCanceledException]::new('Antigravity is running. File-open repair is deferred.')
    }
}

function Assert-FileOpenInputs {
    if ((Get-FileOpenHash (Join-Path $root 'plugin.json')) -ine $Plan.manifestHash) {
        throw 'Starlight plugin version changed after file-open validation.'
    }
    foreach ($entry in $Plan.files) {
        if ((Get-FileOpenHash (Join-Path $root $entry.path)) -ine $entry.originalHash) {
            throw "Starlight plugin changed after file-open validation: $($entry.path)"
        }
    }
}

$changes = @($Plan.files | Where-Object { $_.replacementHash })
if (-not $changes.Count) { return }
$root = (Resolve-Path -LiteralPath $PluginDirectory).ProviderPath
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $lockId = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))).Replace('-', '')
} finally { $sha.Dispose() }
$mutex = [Threading.Mutex]::new($false, "Local\AntigravityFileOpen-$lockId")
$locked = $false
$nonce = [guid]::NewGuid().ToString('N')
$backupRoot = Join-Path $BackupDirectory $lockId
$operations = @(foreach ($entry in $changes) {
    $file = Join-Path $root $entry.path
    $backup = Join-Path $backupRoot "$($entry.path).multi-window-$($entry.originalHash.Substring(0, 12)).bak"
    [pscustomobject]@{
        Entry = $entry
        File = $file
        Backup = $backup
        BackupTemp = "$backup.$nonce.tmp"
        Incoming = "$file.$nonce.tmp"
        Previous = "$file.$nonce.old"
    }
})

try {
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'Another file-open repair is already in progress.' }
    Assert-FileOpenClientStopped
    Assert-FileOpenInputs
    foreach ($op in $operations) {
        if (-not [IO.File]::Exists($op.Backup)) {
            [IO.Directory]::CreateDirectory((Split-Path -Parent $op.Backup)) | Out-Null
            [IO.File]::Copy($op.File, $op.BackupTemp, $false)
            if ((Get-FileOpenHash $op.BackupTemp) -ine $op.Entry.originalHash) { throw 'File-open backup copy failed verification.' }
            [IO.File]::Move($op.BackupTemp, $op.Backup)
        }
        if ((Get-FileOpenHash $op.Backup) -ine $op.Entry.originalHash) { throw "Invalid file-open backup: $($op.Backup)" }
        [IO.File]::WriteAllBytes($op.Incoming, [Convert]::FromBase64String($op.Entry.data))
        if ((Get-FileOpenHash $op.Incoming) -ine $op.Entry.replacementHash) { throw 'File-open candidate failed verification.' }
    }

    Assert-FileOpenInputs
    Assert-FileOpenClientStopped
    try {
        foreach ($op in $operations) {
            if ((Get-FileOpenHash $op.File) -ine $op.Entry.originalHash) { throw "Plugin changed before replacement: $($op.File)" }
            [IO.File]::Replace($op.Incoming, $op.File, $op.Previous, $false)
            if ((Get-FileOpenHash $op.File) -ine $op.Entry.replacementHash -or
                (Get-FileOpenHash $op.Previous) -ine $op.Entry.originalHash) {
                throw "File-open replacement failed verification: $($op.File)"
            }
        }
    } catch {
        $failure = $_
        $unverified = @()
        for ($i = $operations.Count - 1; $i -ge 0; $i--) {
            $op = $operations[$i]
            if (-not [IO.File]::Exists($op.Previous)) { continue }
            try {
                $previousHash = Get-FileOpenHash $op.Previous
                [IO.File]::Copy($op.Previous, $op.Incoming, $true)
                if ((Get-FileOpenHash $op.Incoming) -ine $previousHash) { throw 'Recovery copy failed verification.' }
                if ([IO.File]::Exists($op.File)) {
                    [IO.File]::Replace($op.Incoming, $op.File, "$($op.File).$nonce.rejected", $false)
                } else {
                    [IO.File]::Move($op.Incoming, $op.File)
                }
                if ((Get-FileOpenHash $op.File) -ine $previousHash) { throw 'Restored file failed verification.' }
                [IO.File]::Delete($op.Previous)
            } catch { $unverified += $op.Previous }
        }
        if ($unverified.Count) { throw "File-open rollback could not be verified. Recovery copies: $($unverified -join ', '). $failure" }
        throw "File-open repair failed. Replaced files were restored and verified. $failure"
    }
    foreach ($op in $operations) { [IO.File]::Delete($op.Previous) }
    Write-Output 'Installed and verified the Starlight file-open repair.'
} finally {
    if ($locked) {
        try {
            foreach ($op in $operations) {
                [IO.File]::Delete($op.Incoming)
                if ([IO.File]::Exists($op.BackupTemp)) { [IO.File]::Delete($op.BackupTemp) }
            }
        }
        finally { $mutex.ReleaseMutex() }
    }
    $mutex.Dispose()
}
