'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const profile = require('./file-open-profile.json');

const targets = ['sidecars/wallpaper_panel/server.py', 'scripts/ui-enhance.js'];
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function readPluginFile(root, relative) {
  const file = path.join(root, relative);
  const actual = fs.realpathSync(file);
  if (path.relative(root, actual).split(path.sep).join('/') !== relative || !fs.statSync(actual).isFile()) {
    throw Error(`Unexpected plugin file location: ${relative}`);
  }
  return fs.readFileSync(actual);
}

function patchText(text, file) {
  let digest = sha256(text);
  const visited = new Set();
  while (digest !== file.target) {
    const step = file.steps.find(candidate => candidate.from === digest);
    if (!step || visited.has(digest)) throw Error(`Unknown file-open patch input: ${file.path} (${digest})`);
    visited.add(digest);
    const lines = text.split('\n');
    for (const change of [...step.changes].reverse()) {
      const offset = change.line - 1;
      if (!Number.isInteger(offset) || offset < 0 || offset + change.before.length > lines.length ||
          change.before.some((line, index) => lines[offset + index] !== line)) {
        throw Error(`File-open patch anchor does not match: ${file.path}:${change.line}`);
      }
      lines.splice(offset, change.before.length, ...change.after);
    }
    text = lines.join('\n');
    digest = sha256(text);
    if (digest !== step.to) throw Error(`File-open patch output failed SHA-256 verification: ${file.path}`);
  }
  return text;
}

function buildFileOpenPlan(directory) {
  const root = fs.realpathSync(directory);
  const manifestBytes = readPluginFile(root, 'plugin.json');
  const manifest = JSON.parse(manifestBytes.toString('utf8').replace(/^\ufeff/, ''));
  if (manifest.name !== 'antigravity-custom-wallpaper' || manifest.version !== profile.version) {
    throw Error(`Unsupported Starlight plugin version: ${manifest.version}. File-open repair stopped.`);
  }
  if (profile.files.length !== targets.length || targets.some((name, i) => profile.files[i].path !== name)) {
    throw Error('Unexpected file-open profile targets');
  }
  const files = profile.files.map(file => {
    const original = readPluginFile(root, file.path);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(original);
    const normalized = text.replace(/\r\n/g, '\n');
    const isCrlf = text !== normalized;
    if (normalized.includes('\r') || (isCrlf && text !== normalized.replace(/\n/g, '\r\n'))) {
      throw Error(`Unexpected line endings: ${file.path}`);
    }
    const patched = patchText(normalized, file);
    const planned = { path: file.path, originalHash: sha256(original) };
    if (patched !== normalized) {
      if (file.path.endsWith('.js')) new vm.Script(patched, { filename: file.path });
      const output = Buffer.from(isCrlf ? patched.replace(/\n/g, '\r\n') : patched);
      planned.replacementHash = sha256(output);
      planned.data = output.toString('base64');
    }
    return planned;
  });
  return { manifestHash: sha256(manifestBytes), files };
}

if (require.main === module) {
  try { console.log(JSON.stringify(buildFileOpenPlan(process.argv[2]))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { buildFileOpenPlan };
