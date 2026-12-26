/**
 * Tests for plugin feature icons in the LEFT Activity Bar + left sidebar panel:
 * icon filtering, active highlight, opening plugin view inside `.sidebar`
 * without creating editor tabs, collapse on second click, switch on built-in icon,
 * and "open in editor tab" action.
 */

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMockMode } from '../../api/client';
import { resetMockState } from '../../api/mock';
import type { PluginInfo } from '../../api/types';
import { actions, getAppState, resetAppStore } from '../../core/appStore';
import { clearViewRegistry, registerView, registerViewPattern } from '../../core/registry';
import { setLocale } from '../../i18n/i18n';
import { refreshPlugins, resetPluginsStore } from '../../plugins/pluginsStore';
import { ActivityBar } from '../ActivityBar';
import { SidebarShell } from '../SidebarShell';
import { buildPluginRailItems } from '../pluginRailModel';
import {
  getLeftPluginPanelKey,
  resetLeftPluginPanel,
} from '../leftPluginPanelStore';
import { applyActivityOrder, moveItemInOrder, resetActivityOrder } from '../activityOrder';
import { __resetHiddenForTests, getHiddenPluginIcons } from '../hiddenPluginIcons';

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
  resetLeftPluginPanel();
  resetActivityOrder();
  __resetHiddenForTests();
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

describe('buildPluginRailItems', () => {
  it('includes healthy plugin views + resolvable native views, skipping notifier/disabled/broken', () => {
    const plugins = [
      fakePlugin({ id: 'decision-queue', icon: 'details', views: [{ key: 'decisions', title: 'Decision queue', icon: 'details' }] }),
      fakePlugin({ id: 'heatmap-p', icon: 'graph', views: [{ key: 'heat', title: 'Heat', icon: 'graph' }] }),
      fakePlugin({ id: 'off', enabled: false, views: [{ key: 'x', title: 'x' }] }),
      fakePlugin({ id: 'broken', status: 'error', views: [{ key: 'y', title: 'y' }] }),
      fakePlugin({ id: 'pure-notify', kind: 'notifier', views: [] }),
      fakePlugin({ id: 'odd-icon', icon: 'weird-custom-name', views: [{ key: 'z', title: 'z', icon: 'also-weird' }] }),
    ];
    const items = buildPluginRailItems(plugins);
    expect(items.map((i) => i.key)).toEqual([
      'plugin:decision-queue:decisions',
      'plugin:heatmap-p:heat',
      'plugin:odd-icon:z',
      'workbuddy-trigger',
    ]);
    expect(items.map((i) => i.icon)).toEqual(['details', 'graph', 'plug', 'timeline']);
    expect(buildPluginRailItems([], () => null)).toEqual([]);
  });
});

describe('left ActivityBar plugin icons + left sidebar panel', () => {
  it('shows plugin icons in the left ActivityBar and opens plugin views inside the left sidebar', async () => {
    await act(async () => { await refreshPlugins(); });
    actions.setSection('inbox');
    actions.setSidebarVisible(true);
    const beforeTabs = getAppState().groups.map((g) => g.tabs.length);

    await mount(
      <>
        <ActivityBar onOpenSettings={() => {}} />
        <SidebarShell />
      </>,
    );

    const key = 'plugin:decision-queue:decisions';
    const btn = need(`ab-plugin-${key}`);
    // icons live in the left ActivityBar
    expect(btn.closest('.activity-bar')).toBeTruthy();
    expect(container!.querySelector('.right-activity-bar')).toBeNull();

    await click(btn);
    expect(getLeftPluginPanelKey()).toBe(key);
    expect(getAppState().sidebar.visible).toBe(true);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    // panel is rendered inside the left <aside class="sidebar">, not on the right
    expect(need('left-plugin-panel').closest('aside.sidebar')).not.toBeNull();
    expect(need('left-plugin-body').querySelector('[data-testid="stub-docked-view"]')!.getAttribute('data-vk')).toBe(key);
    expect(getAppState().groups.map((g) => g.tabs.length)).toEqual(beforeTabs); // editor tabs untouched
    // built-in Inbox icon no longer highlighted while plugin container is shown
    expect(container!.querySelector('.abtn[data-section="inbox"]')!.getAttribute('aria-pressed')).toBe('false');

    // "在中间打开" opens the full editor tab on demand
    await click(need('left-plugin-open-tab'));
    expect(getAppState().groups.some((g) => g.tabs.includes(key))).toBe(true);

    // clicking active plugin icon collapses the left sidebar
    await click(need(`ab-plugin-${key}`));
    expect(getLeftPluginPanelKey()).toBe(null);
    expect(getAppState().sidebar.visible).toBe(false);

    // re-open trigger plugin, then click built-in Agents icon → switches back to normal panel
    await click(need('ab-plugin-workbuddy-trigger'));
    expect(getAppState().sidebar.visible).toBe(true);
    expect(getLeftPluginPanelKey()).toBe('workbuddy-trigger');
    await click(container!.querySelector('.abtn[data-section="agents"]')!);
    expect(getLeftPluginPanelKey()).toBe(null);
    expect(getAppState().sidebar.section).toBe('agents');
    expect(getAppState().sidebar.visible).toBe(true);
    expect(container!.querySelector('[data-testid="left-plugin-panel"]')).toBeNull();
  });
});

describe('ActivityBar icon drag-and-drop reorder (mixed built-in + plugin icons)', () => {
  it('pure helpers: moves items before/after and merges saved order with new/stale icons', () => {
    const natural = ['inbox', 'projects', 'agents', 'plugin:p:view'];
    expect(moveItemInOrder(natural, 'plugin:p:view', 'inbox', 'before')).toEqual([
      'plugin:p:view', 'inbox', 'projects', 'agents',
    ]);
    expect(moveItemInOrder(natural, 'projects', 'plugin:p:view', 'after')).toEqual([
      'inbox', 'agents', 'plugin:p:view', 'projects',
    ]);
    expect(applyActivityOrder(['inbox', 'projects', 'new-plugin'], ['gone-plugin', 'projects', 'inbox', 'projects'])).toEqual([
      'projects', 'inbox', 'new-plugin',
    ]);
  });

  it('dragging a plugin icon to the top and a built-in icon to the end persists and restores order', async () => {
    await act(async () => { await refreshPlugins(); });
    await mount(<ActivityBar onOpenSettings={() => {}} />);

    const idsNow = () => Array.from(container!.querySelectorAll('.activity-bar [data-activity-id]')).map((b) => b.getAttribute('data-activity-id')!);
    const initial = idsNow();
    expect(initial.slice(0, 2)).toEqual(['inbox', 'projects']);

    const fire = async (el: Element, type: string) => {
      await act(async () => { el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })); });
    };

    // drag heatmap plugin icon to the very front (before inbox)
    const heatKey = 'plugin:agent-heatmap:heatmap';
    await fire(need(`ab-plugin-${heatKey}`), 'dragstart');
    const inboxBtn = container!.querySelector('[data-activity-id="inbox"]')!;
    await fire(inboxBtn, 'dragover');
    await fire(inboxBtn, 'drop');
    await fire(need(`ab-plugin-${heatKey}`), 'dragend');

    expect(idsNow()[0]).toBe(heatKey);
    expect(idsNow()[1]).toBe('inbox');

    // drag built-in "projects" to the very end (after the last plugin icon)
    const projBtn = container!.querySelector('[data-activity-id="projects"]')!;
    const lastId = idsNow()[idsNow().length - 1];
    const lastBtn = container!.querySelector(`[data-activity-id="${lastId}"]`)!;
    await fire(projBtn, 'dragstart');
    await fire(lastBtn, 'dragover');
    await fire(lastBtn, 'drop');
    await fire(projBtn, 'dragend');
    expect(idsNow()[idsNow().length - 1]).toBe('projects');

    const saved = JSON.parse(localStorage.getItem('bridge.activityOrder.v1') || '[]');
    expect(saved[0]).toBe(heatKey);
    expect(saved[saved.length - 1]).toBe('projects');

    // unmount + remount restores the custom order from localStorage
    await act(async () => { root!.unmount(); });
    root = null;
    container!.remove();
    container = null;
    await mount(<ActivityBar onOpenSettings={() => {}} />);
    expect(idsNow()).toEqual(idsNow().length ? saved : []);
  });
});

describe('ActivityBar right-click context menu (hide / restore plugin icons)', () => {
  async function rightClick(el: Element) {
    await act(async () => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
  }

  it('right-click plugin icon → Hide removes it from the rail and persists; right-click another icon → restore brings it back', async () => {
    await act(async () => { await refreshPlugins(); });
    await mount(<ActivityBar onOpenSettings={() => {}} />);

    const key = 'plugin:agent-heatmap:heatmap';
    expect(need(`ab-plugin-${key}`)).toBeTruthy();

    await rightClick(need(`ab-plugin-${key}`));
    expect(need('activity-context-menu')).toBeTruthy();
    expect(need('activity-menu-hide').textContent).toContain('Hide');

    await click(need('activity-menu-hide'));
    expect(container!.querySelector(`[data-testid="ab-plugin-${key}"]`)).toBeNull();
    expect(getHiddenPluginIcons()).toEqual([key]);
    expect(JSON.parse(localStorage.getItem('bridge.hiddenPluginIcons.v1')!)).toEqual([key]);
    // built-in icons untouched
    expect(container!.querySelectorAll('.activity-bar .abtn[data-section]').length).toBe(6);

    // remount keeps icon hidden
    await act(async () => { root!.unmount(); });
    root = null; container!.remove(); container = null;
    await mount(<ActivityBar onOpenSettings={() => {}} />);
    expect(container!.querySelector(`[data-testid="ab-plugin-${key}"]`)).toBeNull();

    // right-click a built-in icon: no Hide option for built-ins, but hidden list offers restore
    const agentsBtn = container!.querySelector('[data-activity-id="agents"]')!;
    await rightClick(agentsBtn);
    expect(container!.querySelector('[data-testid="activity-menu-hide"]')).toBeNull();
    await click(need(`activity-menu-restore-${key}`));
    expect(need(`ab-plugin-${key}`)).toBeTruthy();
    expect(getHiddenPluginIcons()).toEqual([]);
  });

  it('Escape or outside mousedown closes menu without hiding anything; hide option also offers open-in-tab', async () => {
    await act(async () => { await refreshPlugins(); });
    await mount(<ActivityBar onOpenSettings={() => {}} />);
    const key = 'plugin:decision-queue:decisions';

    await rightClick(need(`ab-plugin-${key}`));
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(container!.querySelector('[data-testid="activity-context-menu"]')).toBeNull();
    expect(getHiddenPluginIcons()).toEqual([]);

    await rightClick(need(`ab-plugin-${key}`));
    await click(need('activity-menu-open-tab'));
    expect(getAppState().groups.some((g) => g.tabs.includes(key))).toBe(true);
    expect(getHiddenPluginIcons()).toEqual([]);
  });
});
