'use strict';

function installSidebarMenu({ ipcRenderer, window, isMainFrame, route, channel }) {
  if (!isMainFrame || !/^https?:\/\/127\.0\.0\.1:\d+$/.test(window.location.origin)) return;
  const document = window.document;
  const viewerMenuSelector = '[data-testid="ag-sidebar-session-context-menu"]';
  const menuSelector = `[role="menu"][data-open], #ag-context-menu.is-open, ${viewerMenuSelector}`;
  let stopWaiting = () => {};
  let addedItems = [];

  function findMenus(includeViewer) {
    const menus = [...document.querySelectorAll(menuSelector)];
    if (!includeViewer) return menus;
    const host = document.getElementById('ag-context-menu-hub-host');
    const viewerMenu = host?.shadowRoot?.querySelector(viewerMenuSelector);
    if (viewerMenu) menus.unshift(viewerMenu);
    return menus;
  }

  function appendActions(menu, path, template) {
    const createItem = (label, otherDisplay) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.setAttribute('data-antigravity-multi-window', '');
      item.className = template.className;
      item.style.width = '100%';
      item.style.textAlign = 'start';
      item.textContent = label;
      item.addEventListener('pointerdown', (event) => event.stopPropagation());
      item.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!event.isTrusted || !menu.matches(menuSelector)) return;
        menu.dispatchEvent(new window.KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true,
        }));
        ipcRenderer.send(channel, path, otherDisplay);
      });
      return item;
    };

    const label = path.startsWith('/?')
      ? '在 Antigravity 新窗口中新建对话'
      : '在 Antigravity 新窗口中打开';
    addedItems = [createItem(label, false)];
    if (window.screen.isExtended) addedItems.push(createItem('在另一块显示器中打开', true));
    const tail = menu.id === 'ag-context-menu'
      ? menu.querySelector('[role="separator"], .ag-ctx-hint')
      : menu.matches(viewerMenuSelector) ? menu.querySelector('.ag-cm-sep') : null;
    for (const item of addedItems) menu.insertBefore(item, tail);
    if (menu.id === 'ag-context-menu' || menu.matches(viewerMenuSelector)) {
      const bounds = menu.getBoundingClientRect();
      if (bounds.bottom > window.innerHeight - 8) {
        menu.style.top = Math.max(8, window.innerHeight - bounds.height - 8) + 'px';
      }
    }
  }

  function observeMenu(event, viaButton) {
    if (!event.isTrusted || event.shiftKey || !document.body) return;
    const target = event.target;
    const row = target?.closest?.('[data-testid="conversation-row-sidebar"]');
    const project = target?.closest?.('[data-testid="project-header"], [data-testid="project-header-actions"]')
      ?.closest('[data-testid="project-header-container"]');
    const trigger = row?.querySelector('[data-testid="conversation-kebab"]') ??
      project?.querySelector('[data-testid="project-header-actions"] button[aria-haspopup="menu"]');
    if (viaButton && (!trigger || !trigger.contains(target))) return;
    if (addedItems.some((item) => item.contains(target))) return;

    stopWaiting();
    for (const item of addedItems) item.remove();
    addedItems = [];
    const path = row
      ? row.querySelector('a[href^="/c/"]')?.getAttribute('href')
      : project?.querySelector('[data-testid="project-header-actions"] a[href^="/?project="]')?.getAttribute('href');
    if (!route.test(path ?? '') || (row && row.getAttribute('data-cascade-id') !== path.slice(3))) return;

    const initial = new Map(findMenus(Boolean(row)).map((menu) => [menu, menu.firstElementChild]));
    let fallback;
    const observer = new window.MutationObserver(() => {
      const menu = findMenus(Boolean(row)).find((candidate) => {
        if (initial.has(candidate) && initial.get(candidate) === candidate.firstElementChild) return false;
        if (candidate.matches(viewerMenuSelector)) return Boolean(row);
        if (candidate.id === 'ag-context-menu') {
          return Boolean(row && [...candidate.querySelectorAll('[role="menuitem"]')].some(
            (item) => /复制对话标题|copy conversation title/i.test(item.textContent),
          ));
        }
        const controlledId = trigger?.getAttribute('aria-controls');
        return (Boolean(controlledId) && candidate.id === controlledId) ||
          Boolean(project && candidate.querySelector('[data-testid="group-header-settings-item"]'));
      });
      const template = menu?.querySelector('[role="menuitem"]:not([aria-disabled="true"])');
      if (!template) return;
      stopWaiting();
      appendActions(menu, path, template);
    });
    const timer = window.setTimeout(() => stopWaiting(), 550);
    stopWaiting = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      window.clearTimeout(fallback);
    };
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-open'],
    });
    if (!viaButton && project && trigger) {
      fallback = window.setTimeout(() => {
        if (trigger.isConnected && ![...document.querySelectorAll(menuSelector)].some(
          (menu) => !initial.has(menu) || initial.get(menu) !== menu.firstElementChild,
        ) && trigger.getAttribute('aria-expanded') !== 'true') {
          trigger.click();
        }
      }, 60);
    }
  }

  window.addEventListener('contextmenu', (event) => observeMenu(event, false), true);
  window.addEventListener('click', (event) => observeMenu(event, true), true);
}

module.exports = { installSidebarMenu };
