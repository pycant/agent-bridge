/**
 * Whole-shell boot smoke test (jsdom + react-dom, mock backend): App mounts the
 * topbar / activity bar / sidebar / editor groups / status bar, applies the Triage
 * preset after the snapshot arrives, and the topbar buttons drive the overlays.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setMockMode } from '../../api/client';
import { resetMockState } from '../../api/mock';
import { actions, getAppState, resetAppStore } from '../../core/appStore';
import { setActiveTheme } from '../../core/theme';
import { clearViewRegistry } from '../../core/registry';
import { clearViews } from '../../core/savedViews';
import { resetPluginsStore } from '../../plugins/pluginsStore';
import { resetSettings } from '../../settings/settingsStore';
import { registerAllViews } from '../../views';
import { App } from '../../app/App';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const q = (sel: string): HTMLElement | null => container.querySelector(sel);
const qa = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll(sel));

async function flush(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function click(el: Element | null): Promise<void> {
  if (!el) throw new Error('click target not found');
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush(2);
}

beforeEach(() => {
  localStorage.clear();
  resetMockState();
  resetSettings();
  resetPluginsStore();
  clearViews();
  resetAppStore({ clearStorage: true });
  setActiveTheme('preset:midnight');
  clearViewRegistry();
  setMockMode(true);
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  document.body.className = '';
  document.documentElement.removeAttribute('style');
});

describe('App shell', () => {
  it('boots the full shell in mock mode and applies the Triage preset', async () => {
    registerAllViews();
    await act(async () => {
      root.render(<App />);
    });
    await flush(6);

    expect(q('.topbar')).not.toBeNull();
    expect(q('.topbar .brand-name')?.textContent).toBe('agent-bridge');
    expect(qa('.activity-bar .abtn').length).toBe(7);
    expect(q('.sidebar')).not.toBeNull();
    expect(q('.sidebar .side-head')).not.toBeNull();
    expect(q('.workbench .editor-group')).not.toBeNull();
    expect(q('.statusbar')).not.toBeNull();

    // snapshot arrived → Triage preset: 2 groups, Mail/Graph/Timeline + Edit/Details
    expect(getAppState().snapshot?.conversations.length).toBeGreaterThan(0);
    expect(getAppState().presetName).toBe('Triage');
    expect(getAppState().groups).toHaveLength(2);
    const tabs = getAppState().groups.map((g) => g.tabs);
    expect(tabs[0]).toEqual([expect.stringMatching(/^mail:/), 'graph', 'timeline']);
    expect(tabs[1]).toEqual([expect.stringMatching(/^edit:/), expect.stringMatching(/^details:/)]);
    expect(qa('.vtab').length).toBe(5);
    expect(qa('.group-resizer')).toHaveLength(1);
  });

  it('activity bar toggles the sidebar, Ctrl+B collapses it, theme/settings buttons open overlays', async () => {
    registerAllViews();
    await act(async () => {
      root.render(<App />);
    });
    await flush(6);

    // clicking the active section collapses the sidebar
    await click(q('.activity-bar .abtn[data-section="inbox"]'));
    expect(getAppState().sidebar.visible).toBe(false);
    // clicking another section switches + shows it
    await click(q('.activity-bar .abtn[data-section="views"]'));
    expect(getAppState().sidebar.visible).toBe(true);
    expect(getAppState().sidebar.section).toBe('views');

    // Ctrl+B toggles
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }));
    });
    await flush(1);
    expect(getAppState().sidebar.visible).toBe(false);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }));
    });
    await flush(1);
    expect(getAppState().sidebar.visible).toBe(true);

    // theme button → popover; Esc closes it
    await click(q('[data-bridge-theme-btn]'));
    expect(q('.theme-pop')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush(1);
    expect(q('.theme-pop')).toBeNull();

    // settings gear (topbar) → modal at Appearance; gear inside modal nav switches sections
    await click(q('.topbar .icon-btn[title="Settings"]'));
    expect(q('.modal-win .set-nav')).not.toBeNull();
    expect(qa('.set-nav button')).toHaveLength(6);
    await click(q('[data-set="plugins"]'));
    expect(q('[data-panel-inner="plugins"]')).not.toBeNull();
    await flush(3);
    expect(qa('.plugin-block').length).toBe(2);

    // close → last section remembered next time the gear opens it
    await click(q('[data-close-settings]'));
    expect(q('.modal')).toBeNull();
    await click(q('.topbar .icon-btn[title="Settings"]'));
    expect(q('[data-panel-inner="plugins"]')).not.toBeNull();
  });

  it('custom bridge:open-settings / bridge:open-theme events drive the overlays', async () => {
    registerAllViews();
    await act(async () => {
      root.render(<App />);
    });
    await flush(6);

    await act(async () => {
      window.dispatchEvent(new CustomEvent('bridge:open-settings', { detail: { section: 'candidates' } }));
    });
    await flush(2);
    expect(q('[data-panel-inner="candidates"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new CustomEvent('bridge:open-theme'));
    });
    await flush(2);
    expect(q('.modal')).toBeNull();
    expect(q('.theme-pop')).not.toBeNull();

    // preset button cycles Triage → Explore → Review → Triage
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush(1);
    const preset = (): string | null => q('.top-preset b')?.textContent ?? null;
    expect(preset()).toBe('Triage');
    await click(q('.top-preset'));
    expect(preset()).toBe('Explore');
    await click(q('.top-preset'));
    expect(preset()).toBe('Review');
    await click(q('.top-preset'));
    expect(preset()).toBe('Triage');
    expect(actions.isInitialized()).toBe(true);
  });
});
