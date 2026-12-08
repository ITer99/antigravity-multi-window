'use strict';

const fs = require('node:fs');

const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { readArchive, replacePackedFiles } = require('./asar.cjs');
const { CHANNEL, ROUTE } = require('./host.cjs');
const { installSidebarMenu } = require('./preload.cjs');

const VERSION = '2.38.0';
const MARKER = 'Antigravity Multi-Window 0.2.0';
const UTILS = 'dist/utils.js';
const PRELOAD = 'dist/preload.js';
const MODULE = 'dist/antigravity-multi-window.cjs';
const ANCHOR = '    registerWindowWebContents(win, hubContents);';

function buildSources(utils, preload) {
  if (utils.includes(MARKER) || preload.includes(MARKER) || utils.split(ANCHOR).length !== 2) {
    throw Error('宿主窗口注册位置不匹配，或已包含补丁。');
  }
  const hook = [
    '    // ' + MARKER,
    '    require("./antigravity-multi-window.cjs").registerSidebarMenu({',
    '        win, contents: hubContents, storageManager, createWindow, isLocalHubTopFrame,',
    '        resolveActiveLsBaseUrl, screen: electron_1.screen,',
    '        minWidth: windowState_1.MIN_WINDOW_WIDTH, minHeight: windowState_1.MIN_WINDOW_HEIGHT,',
    '    });',
  ].join('\n');
  const prefix = ';\n// ' + MARKER + '\n';
  const preloadHook = prefix + '(' + installSidebarMenu.toString() + ')({\n' +
    '  ipcRenderer: electron_1.ipcRenderer, window, isMainFrame: process.isMainFrame,\n' +
    '  route: ' + ROUTE.toString() + ', channel: ' + JSON.stringify(CHANNEL) + ',\n' +
    '});\n';
  return {
    [UTILS]: utils.replace(ANCHOR, ANCHOR + '\n' + hook),
    [PRELOAD]: preload + '\n' + preloadHook,
    [MODULE]: fs.readFileSync(path.join(__dirname, 'host.cjs'), 'utf8'),
  };
}

const hash = (contents) => crypto.createHash('sha256').update(contents).digest('hex');

function stage() {
  const input = process.argv[2] ?? path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'resources', 'app.asar');
  const output = path.resolve(process.argv[3] ?? path.join(__dirname, 'build'));
  if (fs.existsSync(output)) throw Error('输出目录已存在，请另选目录。');

  const original = fs.readFileSync(input);
  const archive = readArchive(original);
  const pkg = JSON.parse(archive.readFile('package.json'));
  if (pkg.name !== 'antigravity' || pkg.version !== VERSION) {
    throw Error('当前只支持 Antigravity 独立客户端 ' + VERSION + '。');
  }

  const sources = buildSources(archive.readFile(UTILS).toString('utf8'), archive.readFile(PRELOAD).toString('utf8'));
  for (const [file, source] of Object.entries(sources)) new vm.Script(source, { filename: file });
  const replacements = Object.fromEntries(Object.entries(sources).map(([key, value]) => [key, Buffer.from(value)]));
  const candidate = replacePackedFiles(original, replacements);
  const verified = readArchive(candidate);
  for (const [file, expected] of Object.entries(replacements)) {
    if (!verified.readFile(file).equals(expected)) throw Error('构建后检查失败：' + file);
  }

  const originalHash = hash(original);
  if (hash(fs.readFileSync(input)) !== originalHash) throw Error('构建期间客户端归档已发生变化。');
  fs.mkdirSync(output);
  fs.writeFileSync(path.join(output, 'app.asar'), candidate, { flag: 'wx' });
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify({
    antigravityVersion: VERSION, originalHash, stagedHash: hash(candidate), changedEntries: Object.keys(sources),
  }, null, 2) + '\n', { flag: 'wx' });
  console.log('已生成并验证 ' + path.join(output, 'app.asar'));
}

if (require.main === module) {
  try {
    stage();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildSources, ANCHOR };
