/**
 * Tests for the right-side plugin Activity Bar + Secondary Side Bar dock:
 * rail item filtering (plugins with views vs pure notifier / disabled), icons,
 * toggle/switch/collapse behaviour, "open in editor tab" action and store persistence.
 */

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMockMode } from '../../api/client';
import { resetMockState } from '../../api/mock';
import type { PluginInfo } from '../../api/types';
import { getAppState, resetAppStore } from '../../core/appStore';
import { clearViewRegistry, registerView, registerViewPattern, resolveView } from '../../core/registry';
import { setLocale } from '../../i18n/i18n';
import { refreshPlugins, resetPluginsStore } from '../../plugins/pluginsStore';
import { RightDock } from '../RightDock';
import { buildRightRailItems } from '../rightDockModel';
import {
  MAX_RIGHT_DOCK_WIDTH,
  MIN_RIGHT_DOCK_WIDTH,
  closeRightDock,
  getRightDockState,
  openRightDock,
  resetRightDockStore,
  setRightDockWidth,
  toggleRightDock,
} from '../rightDockStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function StubView({ viewKey }: { viewKey: string }) {
  return <div data-testid="stub-docked-view" data-vk={viewKey}>docked:{viewKey}</div>;
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function mount(node: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(node); });
  for (let i = 0; i < 4; i += 1) {
    await act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
  }
}

function need<T extends Element = HTMLElement>(testid: string): T {
  const el = container?.querySelector(`[data-testid="${testid}"]`) as T | null;
  if (!el) throw new Error(`missing ${testid}`);
  return el;
}

async function click(el: Element) {
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
}

function fakePlugin(over: Partial<PluginInfo>): PluginInfo {
  return {
    id: 'p1', name: 'P1', version: '1.0.0', apiVersion: 1,
    enabled: true, status: 'ok', icon: 'details',
    views: [{ key: 'board', title: 'Board', icon: 'details' }],
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  resetMockState();
  resetAppStore({ clearStorage: true });
  resetPluginsStore();
  resetRightDockStore();
  setMockMode(true);
  clearViewRegistry();
  registerViewPattern('plugin:', (key) => ({ key, title: key, icon: 'plug', render: StubView }));
  registerView('workbuddy-trigger', { key: 'workbuddy-trigger', title: '自动触发状态', icon: 'timeline', render: StubView });
});

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
});

describe('buildRightRailItems', () => {
  it('includes healthy plugin views + resolvable native views, and skips notifier/disabled/broken plugins', () => {
    const plugins = [
      fakePlugin({ id: 'decision-queue', icon: 'details', views: [{ key: 'decisions', title: 'Decision queue', icon: 'details' }] }),
      fakePlugin({ id: 'heatmap-p', icon: 'graph', views: [{ key: 'heat', title: 'Heat', icon: 'graph' }] }),
      fakePlugin({ id: 'off', enabled: false, views: [{ key: 'x', title: 'x' }] }),
      fakePlugin({ id: 'broken', status: 'error', views: [{ key: 'y', title: 'y' }] }),
      fakePlugin({ id: 'pure-notify', kind: 'notifier', views: [] }),
      fakePlugin({ id: 'odd-icon', icon: 'weird-custom-name', views: [{ key: 'z', title: 'z', icon: 'also-weird' }] }),
    ];
    const items = buildRightRailItems(plugins);
    expect(items.map((i) => i.key)).toEqual([
      'plugin:decision-queue:decisions',
      'plugin:heatmap-p:heat',
      'plugin:odd-icon:z',
      'workbuddy-trigger',
    ]);
    expect(items.map((i) => i.icon)).toEqual(['details', 'graph', 'plug', 'timeline']);
    // native view only appears if registered
    expect(buildRightRailItems([], () => null)).toEqual([]);
  });
});

describe('rightDockStore', () => {
  it('toggle/switch/collapse, clamps width and persists across module state', () => {
    expect(getRightDockState()).toEqual({ activeKey: null, width: 360 });
    openRightDock('a');
    expect(getRightDockState().activeKey).toBe('a');
    toggleRightDock('a');
    expect(getRightDockState().activeKey).toBe(null);
    toggleRightDock('b');
    toggleRightDock('c');
    expect(getRightDockState().activeKey).toBe('c');
    setRightDockWidth(9000);
    expect(getRightDockState().width).toBe(MAX_RIGHT_DOCK_WIDTH);
    setRightDockWidth(10);
    expect(getRightDockState().width).toBe(MIN_RIGHT_DOCK_WIDTH);
    expect(JSON.parse(localStorage.getItem('bridge.rightDock.v1')!).activeKey).toBe('c');
    closeRightDock();
    expect(getRightDockState().activeKey).toBe(null);
  });
});

describe('RightDock component', () => {
  it('opens a plugin view inside the right panel without adding editor tabs, toggles and switches', async () => {
    await act(async () => { await refreshPlugins(); });
    const beforeTabs = getAppState().groups.map((g) => g.tabs.length);

    await mount(<RightDock />);
    const key = 'plugin:decision-queue:decisions';
    expect(container!.querySelector('[data-testid="right-dock"]')).toBeNull();

    await click(need(`right-rail-btn-${key}`));
    expect(need('right-dock-body').querySelector('[data-testid="stub-docked-view"]')!.getAttribute('data-vk')).toBe(key);
    expect(need(`right-rail-btn-${key}`).getAttribute('aria-pressed')).toBe('true');
    expect(getAppState().groups.map((g) => g.tabs.length)).toEqual(beforeTabs); // editor tabs untouched

    // "open in editor tab" explicitly opens tab when asked
    await click(need('right-dock-open-tab'));
    expect(getAppState().groups.some((g) => g.tabs.includes(key))).toBe(true);

    // switching to another rail icon swaps panel content
    const heatKey = 'plugin:agent-heatmap:heatmap';
    await click(need(`right-rail-btn-${heatKey}`));
    expect(need('right-dock-body').querySelector('[data-testid="stub-docked-view"]')!.getAttribute('data-vk')).toBe(heatKey);

    // clicking active icon collapses panel
    await click(need(`right-rail-btn-${heatKey}`));
    expect(container!.querySelector('[data-testid="right-dock"]')).toBeNull();

    // close button path
    await click(need(`right-rail-btn-workbuddy-trigger`));
    expect(need('right-dock-body').querySelector('[data-testid="stub-docked-view"]')!.getAttribute('data-vk')).toBe('workbuddy-trigger');
    await click(need('right-dock-close'));
    expect(container!.querySelector('[data-testid="right-dock"]')).toBeNull();
    expect(resolveView('workbuddy-trigger')).not.toBeNull();
  });
});
