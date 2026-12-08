'use strict';

const CHANNEL = 'antigravity-multi-window:open';
const ROUTE = /^\/(?:c\/[A-Za-z0-9_-]{1,128}|\?project=[A-Za-z0-9_-]{1,128})$/;

function registerSidebarMenu({
  win, contents, storageManager, screen, createWindow, isLocalHubTopFrame,
  resolveActiveLsBaseUrl, minWidth, minHeight,
}) {
  if (!contents.ipc) return;

  function otherDisplayState() {
    const bounds = win.getBounds();
    const current = screen.getDisplayMatching(bounds);
    const other = screen.getAllDisplays().find((display) => display.id !== current.id &&
      display.workArea.width >= minWidth && display.workArea.height >= minHeight);
    if (!other) return;
    const area = other.workArea;
    const width = Math.round(Math.min(area.width, Math.max(minWidth, bounds.width)));
    const height = Math.round(Math.min(area.height, Math.max(minHeight, bounds.height)));
    return {
      x: area.x + Math.floor((area.width - width) / 2),
      y: area.y + Math.floor((area.height - height) / 2),
      width,
      height,
    };
  }

  contents.ipc.on(CHANNEL, (event, path, otherDisplay) => {
    if (typeof path !== 'string' || !ROUTE.test(path) || typeof otherDisplay !== 'boolean' ||
        win.isDestroyed() || !isLocalHubTopFrame(event) || event.sender !== contents) return;
    const active = resolveActiveLsBaseUrl();
    const sender = event.senderFrame?.url;
    if (!active || !URL.canParse(sender) || new URL(sender).origin !== active) return;
    const initialState = otherDisplay ? otherDisplayState() : undefined;
    if (otherDisplay && !initialState) return;
    createWindow(new URL(path, active).href, storageManager, {
      cascade: !initialState, initialState, persistBounds: false,
    });
  });
}

module.exports = { CHANNEL, ROUTE, registerSidebarMenu };
