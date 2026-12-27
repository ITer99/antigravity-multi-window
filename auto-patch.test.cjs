'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, before, after } = require('node:test');
const { readArchive, replacePackedFiles } = require('./asar.cjs');

const suite = process.platform === 'win32' ? test : test.skip;
const systemTemp = fs.realpathSync(os.tmpdir());
const fixtureFiles = ['asar.cjs', 'host.cjs', 'preload.cjs', 'stage.cjs', 'install.ps1', 'auto-patch.ps1'];
const oldVersion = '2.40.0';
const newVersion = '2.43.1';
const windowsPowerShellEnv = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
let root;

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hashFile = (file) => hash(fs.readFileSync(file));

function asarFixture(version, anchor = '    registerWindowWebContents(win, hubContents);') {
  const json = Buffer.from(JSON.stringify({ files: { dist: { files: {} } } }));
  const padding = Math.ceil(json.length / 4) * 4;
  const archive = Buffer.alloc(16 + padding);
  for (const [offset, value] of [[0, 4], [4, 8 + padding], [8, 4 + padding], [12, json.length]]) {
    archive.writeUInt32LE(value, offset);
  }
  json.copy(archive, 16);
  return replacePackedFiles(archive, {
    'package.json': Buffer.from(JSON.stringify({ name: 'antigravity', version })),
    'dist/utils.js': Buffer.from([
      'const electron_1 = require("electron");', 'const windowState_1 = require("./windowState");',
      'function isLocalHubTopFrame() {}', 'function resolveActiveLsBaseUrl() {}',
      'function createWindow(url, storageManager) {', anchor,
      '    return [electron_1.screen, windowState_1.MIN_WINDOW_WIDTH, windowState_1.MIN_WINDOW_HEIGHT];', '}',
    ].join('\n')),
    'dist/preload.js': Buffer.from('const electron_1 = require("electron");\nelectron_1.contextBridge.exposeInMainWorld("test", electron_1.ipcRenderer);'),
  });
}

before(() => {
  if (process.platform !== 'win32') return;
  root = fs.mkdtempSync(path.join(systemTemp, 'antigravity-auto-test-'));
  const compiler = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  for (const version of [oldVersion, newVersion, '9.0.0']) {
    const source = path.join(root, `${version}.cs`);
    fs.writeFileSync(source, `[assembly: System.Reflection.AssemblyFileVersion("${version}")] class Fixture { public static void Main() {} }`);
    const result = spawnSync(compiler, ['/nologo', `/out:${path.join(root, `${version}.exe`)}`, source], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.error?.message || result.stdout || result.stderr);
  }
});

after(() => {
  if (root && path.dirname(fs.realpathSync(root)) === systemTemp && path.basename(root).startsWith('antigravity-auto-test-')) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function fixture() {
  const repo = fs.mkdtempSync(path.join(root, 'repo-'));
  for (const name of fixtureFiles) fs.copyFileSync(path.join(__dirname, name), path.join(repo, name));
  const app = path.join(repo, 'app');
  const resources = path.join(app, 'resources');
  fs.mkdirSync(resources, { recursive: true });
  const archive = path.join(resources, 'app.asar');
  const running = path.join(repo, 'running');
  const originals = { [oldVersion]: asarFixture(oldVersion), [newVersion]: asarFixture(newVersion) };
  function writeProfiles() {
    fs.writeFileSync(path.join(repo, 'auto-compatibility.json'), JSON.stringify(Object.fromEntries(
      Object.entries(originals).map(([version, bytes]) => [version, hash(bytes)]),
    )));
  }
  function useVersion(version, bytes = originals[version] || asarFixture(version)) {
    fs.copyFileSync(path.join(root, `${version}.exe`), path.join(app, 'Antigravity.exe'));
    fs.writeFileSync(archive, bytes);
  }
  writeProfiles();
  useVersion(oldVersion);

  // Explicitly simulate process state and a single post-swap verification fault.
  // Both scripts still use the real Windows file replacement on this fixture.
  const runner = path.join(repo, 'run.ps1');
  fs.writeFileSync(runner, String.raw`param([switch]$Restore, [switch]$Watch, [switch]$FailAfterSwap, [switch]$OpenDuringInstall)
$ErrorActionPreference = 'Stop'
$app = Join-Path $PSScriptRoot 'app'
$global:fixtureArchive = Join-Path $app 'resources\app.asar'
$global:fixtureChecks = 0
$global:fixtureOpenDuringInstall = $OpenDuringInstall
function Get-Process {
    [CmdletBinding()]
    param([string]$Name)
    if ($Name -ne 'Antigravity') { throw 'Unexpected process check' }
    $global:fixtureChecks++
    if ([IO.File]::Exists((Join-Path $PSScriptRoot 'running')) -or ($global:fixtureOpenDuringInstall -and $global:fixtureChecks -eq 3)) { @{ Name = $Name } }
}
if ($FailAfterSwap) {
    $global:fixtureOriginal = (Get-FileHash -LiteralPath $global:fixtureArchive).Hash
    $global:fixtureFailAfterSwap = $true
    function Get-FileHash {
        param([string]$Algorithm = 'SHA256', [string]$LiteralPath)
        if ($Algorithm -ne 'SHA256') { throw 'Unexpected hash algorithm' }
        $sha = [Security.Cryptography.SHA256]::Create()
        try {
            $digest = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($LiteralPath))).Replace('-', '')
        } finally { $sha.Dispose() }
        if ($global:fixtureFailAfterSwap -and $LiteralPath -eq $global:fixtureArchive -and $digest -ne $global:fixtureOriginal) {
            $global:fixtureFailAfterSwap = $false
            throw 'Simulated post-swap verification failure'
        }
        @{ Hash = $digest }
    }
}
$parameters = @{ AppDirectory = $app; PollSeconds = 1 }
if ($Restore) { $parameters.Restore = $true }
if ($Watch) { $parameters.Watch = $true }
try { & (Join-Path $PSScriptRoot 'auto-patch.ps1') @parameters }
catch { [Console]::Error.WriteLine($_.ScriptStackTrace); throw }
`);
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runner];
  const backup = version => `${archive}.multi-window-${hash(originals[version]).slice(0, 12)}.bak`;
  const invoke = flags => spawnSync('powershell.exe', [...args, ...flags], {
    encoding: 'utf8', env: windowsPowerShellEnv, timeout: 15000,
  });
  return { archive, backup, invoke, args, originals, resources, running, useVersion, writeProfiles };
}

function output(result) {
  assert.ok(!result.error, `${result.error?.message}\n${result.stdout}\n${result.stderr}`);
  return result.stdout + result.stderr;
}

function assertInstalled(f, version) {
  assert.equal(hashFile(f.backup(version)), hash(f.originals[version]));
  const archive = readArchive(fs.readFileSync(f.archive));
  assert.equal(JSON.parse(archive.readFile('package.json')).version, version);
  assert.match(archive.readFile('dist/preload.js').toString(), /Antigravity Multi-Window/);
  assert.deepEqual(fs.readdirSync(f.resources).filter(name => /\.(tmp|old)$/.test(name)), []);
}

suite('installs from a trusted original and does not rewrite an already installed archive', () => {
  const f = fixture();
  const installed = f.invoke([]);
  assert.match(output(installed), /Installed\. Original backup/);
  assert.equal(installed.status, 0);
  assertInstalled(f, oldVersion);
  const timestamp = fs.statSync(f.archive).mtimeMs;
  const repeated = f.invoke([]);
  assert.match(output(repeated), /Already installed/);
  assert.equal(repeated.status, 0);
  assert.equal(fs.statSync(f.archive).mtimeMs, timestamp);
});

suite('rebuilds after a supported update and after an overwrite by the same original', () => {
  const f = fixture();
  assert.equal(f.invoke([]).status, 0);
  f.useVersion(newVersion);
  assert.equal(f.invoke([]).status, 0);
  assertInstalled(f, newVersion);
  assert.equal(hashFile(f.backup(oldVersion)), hash(f.originals[oldVersion]));
  const patched = hashFile(f.archive);
  f.useVersion(newVersion);
  assert.equal(f.invoke([]).status, 0);
  assert.equal(hashFile(f.archive), patched);
});

suite('rejects unsupported executable versions and conflicting package versions', () => {
  const f = fixture();
  f.useVersion('9.0.0');
  const originalHash = hashFile(f.archive);
  const unsupported = f.invoke([]);
  assert.notEqual(unsupported.status, 0);
  assert.match(output(unsupported), /no verified auto-patch profile/);
  assert.equal(hashFile(f.archive), originalHash);

  f.originals[oldVersion] = asarFixture(newVersion);
  f.writeProfiles();
  f.useVersion(oldVersion);
  const mismatch = f.invoke([]);
  assert.notEqual(mismatch.status, 0);
  assert.match(output(mismatch), /ASAR version/);
  assert.equal(hashFile(f.archive), hash(f.originals[oldVersion]));
  assert.equal(fs.existsSync(f.backup(oldVersion)), false);
});

suite('rejects unknown archive bytes even if a verified original backup exists', () => {
  const f = fixture();
  assert.equal(f.invoke([]).status, 0);
  const altered = Buffer.from('unknown update or other patch');
  f.useVersion(oldVersion, altered);
  const bad = f.invoke([]);
  assert.notEqual(bad.status, 0);
  assert.match(output(bad), /neither the trusted original nor this patch/);
  assert.equal(hashFile(f.archive), hash(altered));
  assert.equal(hashFile(f.backup(oldVersion)), hash(f.originals[oldVersion]));
});

suite('rejects a missing injection anchor before creating an installation backup', () => {
  const f = fixture();
  f.originals[oldVersion] = asarFixture(oldVersion, '    registerWindowWebContentsMoved(win, hubContents);');
  f.writeProfiles();
  f.useVersion(oldVersion);
  const result = f.invoke([]);
  assert.notEqual(result.status, 0);
  assert.match(output(result), /Build or anchor verification failed/);
  assert.equal(hashFile(f.archive), hash(f.originals[oldVersion]));
  assert.equal(fs.existsSync(f.backup(oldVersion)), false);
});

suite('rejects a corrupt original backup without changing the installed patch', () => {
  const f = fixture();
  assert.equal(f.invoke([]).status, 0);
  const patched = hashFile(f.archive);
  fs.writeFileSync(f.backup(oldVersion), 'corrupt backup');
  const result = f.invoke(['-Restore']);
  assert.notEqual(result.status, 0);
  assert.match(output(result), /backup failed SHA-256 verification/);
  assert.equal(hashFile(f.archive), patched);
});

suite('restores the verified original and leaves the backup available', () => {
  const f = fixture();
  assert.equal(f.invoke([]).status, 0);
  const restored = f.invoke(['-Restore']);
  assert.equal(restored.status, 0, output(restored));
  assert.match(output(restored), /Original archive restored/);
  assert.equal(hashFile(f.archive), hash(f.originals[oldVersion]));
  assert.equal(hashFile(f.backup(oldVersion)), hashFile(f.archive));
  assert.match(output(f.invoke(['-Restore'])), /Original archive already active/);
});

suite('rolls back a post-replacement verification failure and stops', () => {
  const f = fixture();
  const result = f.invoke(['-FailAfterSwap']);
  assert.notEqual(result.status, 0);
  assert.match(output(result), /previous archive was restored and verified/);
  assert.equal(hashFile(f.archive), hash(f.originals[oldVersion]));
  assert.equal(hashFile(f.backup(oldVersion)), hashFile(f.archive));
  assert.deepEqual(fs.readdirSync(f.resources).filter(name => /\.(tmp|old)$/.test(name)), []);
});

async function runUntil(f, flags, onOutput) {
  const child = spawn('powershell.exe', [...f.args, ...flags], { env: windowsPowerShellEnv, windowsHide: true });
  let transcript = '';
  const timeout = setTimeout(() => child.kill(), 12000);
  try {
    const status = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.stderr.on('data', data => { transcript += data; });
      child.stdout.on('data', data => {
        transcript += data;
        try { onOutput(transcript); } catch (error) { child.kill(); reject(error); }
      });
      child.on('close', (status) => resolve(status));
    });
    assert.notEqual(status, null, transcript);
    return { status, transcript };
  } finally { clearTimeout(timeout); }
}

suite('waits for normal exit and leaves the live archive alone until then', async () => {
  const f = fixture();
  fs.writeFileSync(f.running, 'running');
  let observed = false;
  const { status, transcript } = await runUntil(f, [], output => {
    if (observed || !output.includes('Waiting for a normal exit')) return;
    observed = true;
    assert.equal(hashFile(f.archive), hash(f.originals[oldVersion]));
    assert.equal(fs.existsSync(f.backup(oldVersion)), false);
    fs.unlinkSync(f.running);
  });
  assert.equal(observed, true);
  assert.equal(status, 0, transcript);
  assert.match(transcript, /Installed\. Original backup/);
  assertInstalled(f, oldVersion);
});

suite('checks again just before the swap if the client opens during verification', () => {
  const f = fixture();
  const result = f.invoke(['-OpenDuringInstall']);
  assert.equal(result.status, 0, output(result));
  assert.match(output(result), /opened during verification/);
  assertInstalled(f, oldVersion);
});

suite('foreground watch detects a later update and stops on an unsupported version', async () => {
  const f = fixture();
  let phase = 0;
  const { status, transcript } = await runUntil(f, ['-Watch'], output => {
    const installs = (output.match(/Installed\. Original backup/g) || []).length;
    if (phase === 0 && installs === 1) {
      assertInstalled(f, oldVersion);
      phase = 1;
      f.useVersion(newVersion);
    } else if (phase === 1 && installs === 2) {
      assertInstalled(f, newVersion);
      phase = 2;
      f.useVersion('9.0.0');
    }
  });
  assert.equal(phase, 2);
  assert.notEqual(status, 0, transcript);
  assert.match(transcript, /9\.0\.0 has no verified auto-patch profile/);
  assert.equal(hashFile(f.archive), hash(asarFixture('9.0.0')));
});
