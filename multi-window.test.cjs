'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const vm = require('node:vm');
const { CHANNEL, ROUTE, registerSidebarMenu } = require('./host.cjs');
const { installSidebarMenu } = require('./preload.cjs');
const { ANCHOR, buildSources } = require('./stage.cjs');

const origin = 'https://127.0.0.1:7611';

function host() {
  const contents = { ipc: new EventEmitter() };
  const source = { sender: contents, senderFrame: { url: origin + '/c/original' }, local: true };
  const main = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const second = { id: 2, workArea: { x: -1024, y: 40, width: 1024, height: 720 } };
  const displays = [main, second];
  const calls = [];
  const storageManager = {};
  registerSidebarMenu({
    win: { isDestroyed: () => false, getBounds: () => ({ x: 80, y: 20, width: 1000, height: 800 }) },
    contents, storageManager,
    screen: { getDisplayMatching: () => main, getAllDisplays: () => displays },
    createWindow: (...args) => calls.push(args),
    isLocalHubTopFrame: (event) => event.local,
    resolveActiveLsBaseUrl: () => origin,
    minWidth: 500, minHeight: 400,
  });
  return { contents, calls, source, displays, storageManager };
}

test('both source routes and the second-display position reach the native window factory', () => {
  const { contents, calls, source, displays, storageManager } = host();
  contents.ipc.emit(CHANNEL, source, '/?project=project-1', false);
  contents.ipc.emit(CHANNEL, source, '/c/chat-2', true);
  assert.deepEqual(calls[0], [origin + '/?project=project-1', storageManager,
    { cascade: true, initialState: undefined, persistBounds: false }]);
  assert.equal(calls[1][0], origin + '/c/chat-2');
  assert.deepEqual(calls[1][2].initialState, { x: -1012, y: 40, width: 1000, height: 720 });
  displays.pop();
  contents.ipc.emit(CHANNEL, source, '/c/chat-2', true);
  assert.equal(calls.length, 2);
});

test('invalid routes and non-local frames never reach the native window factory', () => {
  const { contents, calls, source } = host();
  for (const path of ['//outside.test/c/x', '/c/a%2Fb', '/c/a#t=x', '/c/a?x=b',
    '/?project=a&extra=b', '/?project=%2Ffoo', '', null]) {
    contents.ipc.emit(CHANNEL, source, path, false);
  }
  contents.ipc.emit(CHANNEL, { ...source, local: false }, '/c/x', false);
  contents.ipc.emit(CHANNEL, { ...source, sender: {} }, '/c/x', false);
  contents.ipc.emit(CHANNEL, source, '/c/x', 'false');
  source.senderFrame.url = 'https://outside.test/';
  contents.ipc.emit(CHANNEL, source, '/c/x', false);
  assert.equal(calls.length, 0);
});

function renderer(windowOrigin = origin, isMainFrame = true) {
  const listeners = {};
  const open = [];
  const timers = new Map();
  const sent = [];
  let callback;
  let nextTimer = 0;
  const window = {
    location: { origin: windowOrigin }, screen: { isExtended: false }, innerHeight: 900,
    addEventListener: (event, fn) => { listeners[event] = fn; },
    setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timers.delete(id),
    MutationObserver: class { constructor(fn) { callback = fn; } observe() {} disconnect() { callback = undefined; } },
    KeyboardEvent: class { constructor(type, data) { Object.assign(this, data, { type }); } },
    document: {
      body: {},
      querySelectorAll: () => open,
      getElementById: () => null,
      createElement: () => ({ style: {}, setAttribute() {}, contains() { return false; }, remove() {},
        addEventListener(type, fn) { this[type] = fn; } }),
    },
  };
  installSidebarMenu({ ipcRenderer: { send: (...args) => sent.push(args) }, window, isMainFrame, route: ROUTE, channel: CHANNEL });
  const event = (target, extra) => ({ isTrusted: true, target,
    preventDefault() { throw Error('Original event was intercepted'); },
    stopPropagation() { throw Error('Original event propagation was stopped'); }, ...extra });
  return { open, timers, sent, listeners, update: () => callback?.(),
    rightClick: (target, extra) => listeners.contextmenu(event(target, extra)), window };
}

function mockMenu(id, selectors, originalItems, isViewerMenu = false) {
  return {
    id, firstElementChild: originalItems[0], list: [...originalItems],
    querySelectorAll: () => originalItems,
    matches: (selector) => selector !== '[data-testid="ag-sidebar-session-context-menu"]' || isViewerMenu,
    querySelector: (selector) => selectors[selector] ?? null,
    insertBefore(item, anchor) { this.list.splice(anchor ? this.list.indexOf(anchor) : this.list.length, 0, item); },
    dispatchEvent(event) { this.dismissKey = event.key; this.dismissComposed = event.composed; },
    getBoundingClientRect: () => ({ bottom: 600, height: 100 }),
  };
}

test('conversation add-on preserves the existing custom menu and its original actions', () => {
  const view = renderer();
  const link = { getAttribute: () => '/c/chat-2' };
  const row = { querySelector: (s) => s.includes('href') ? link : null, getAttribute: () => 'chat-2' };
  const node = { closest: (s) => s.includes('conversation-row') ? row : null };
  const copy = { textContent: '复制对话标题', className: 'ag-ctx-item' };
  const exportMd = { textContent: '导出 Markdown 对话' };
  const existingOpen = { textContent: '在新窗口/标签打开' };
  const divider = {};
  const menu = mockMenu('ag-context-menu', {
    '[role="menuitem"]:not([aria-disabled="true"])': copy,
    '[role="separator"], .ag-ctx-hint': divider,
  }, [copy, exportMd, existingOpen, divider]);

  view.rightClick(node, { shiftKey: true });
  view.update();
  assert.equal(menu.list.length, 4);
  view.rightClick(node);
  view.open.push(menu);
  view.update();
  assert.deepEqual(menu.list.slice(0, 3), [copy, exportMd, existingOpen]);
  assert.equal(menu.list[3].textContent, '在 Antigravity 新窗口中打开');
  assert.equal(menu.list[4], divider);
  menu.list[3].click({ isTrusted: true, stopPropagation() {} });
  assert.equal(menu.dismissKey, 'Escape');
  assert.deepEqual(view.sent, [[CHANNEL, '/c/chat-2', false]]);
});

test('conversation actions go into the Context Viewer shadow menu when both menus exist', () => {
  const view = renderer();
  view.window.screen.isExtended = true;
  const link = { getAttribute: () => '/c/chat-2' };
  const row = { querySelector: (selector) => selector.includes('href') ? link : null, getAttribute: () => 'chat-2' };
  const node = { closest: (selector) => selector.includes('conversation-row') ? row : null };
  const copy = { textContent: '复制对话标题', className: 'ag-ctx-item' };
  const suiteMenu = mockMenu('ag-context-menu', {
    '[role="menuitem"]:not([aria-disabled="true"])': copy,
  }, [copy]);
  const status = { textContent: '设置状态', className: 'ag-cm-item' };
  const divider = {};
  const more = { textContent: '更多原生选项' };
  const viewerMenu = mockMenu('', {
    '[role="menuitem"]:not([aria-disabled="true"])': status,
    '.ag-cm-sep': divider,
  }, [status, divider, more], true);

  view.rightClick(node);
  view.open.push(suiteMenu);
  view.window.document.getElementById = () => ({ shadowRoot: { querySelector: () => viewerMenu } });
  view.update();
  assert.deepEqual(suiteMenu.list, [copy]);
  assert.deepEqual(viewerMenu.list.map((item) => item.textContent),
    ['设置状态', '在 Antigravity 新窗口中打开', '在另一块显示器中打开', undefined, '更多原生选项']);
  viewerMenu.list[2].click({ isTrusted: true, stopPropagation() {} });
  assert.equal(viewerMenu.dismissKey, 'Escape');
  assert.equal(viewerMenu.dismissComposed, true);
  assert.deepEqual(view.sent, [[CHANNEL, '/c/chat-2', true]]);
});

test('project right click opens and extends the original project options', () => {
  const view = renderer();
  const old = { textContent: '置顶项目', className: 'agy-overlay-item' };
  const menu = mockMenu('original-project-menu', {
    '[role="menuitem"]:not([aria-disabled="true"])': old,
    '[data-testid="group-header-settings-item"]': old,
  }, [old]);
  const trigger = {
    isConnected: true, getAttribute: () => null,
    click() { view.open.push(menu); view.update(); },
  };
  const project = { querySelector: (s) => s.includes('button') ? trigger : { getAttribute: () => '/?project=p-1' } };
  const node = { closest: (s) => s.includes('conversation-row') ? null : { closest: () => project } };
  view.rightClick(node);
  [...view.timers.values()].find((timer) => timer.ms === 60).fn();
  assert.equal(menu.list[0], old);
  assert.equal(menu.list[1].textContent, '在 Antigravity 新窗口中新建对话');
  menu.list[1].click({ isTrusted: true, stopPropagation() {} });
  assert.deepEqual(view.sent, [[CHANNEL, '/?project=p-1', false]]);
});

test('only the top frame on the local Hub can register the sidebar menu listeners', () => {
  assert.equal(typeof renderer('http://127.0.0.1:9105').listeners.contextmenu, 'function');
  assert.equal(typeof renderer(origin).listeners.contextmenu, 'function');
  assert.deepEqual(renderer('http://127.0.0.2:9105').listeners, {});
  assert.deepEqual(renderer('http://127.0.0.1.example.test:9105').listeners, {});
  assert.deepEqual(renderer('http://127.0.0.1:9105', false).listeners, {});
});

test('patch requires one known hook point and generated scripts compile', () => {
  assert.throws(() => buildSources('', ''), /位置不匹配/);
  const sources = buildSources(ANCHOR, '');
  for (const [filename, source] of Object.entries(sources)) new vm.Script(source, { filename });
  assert.throws(() => buildSources(sources['dist/utils.js'], ''), /位置不匹配/);
});
