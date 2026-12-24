/**
 * Mounted smoke tests for the workbench shell (jsdom + react-dom, no testing-library):
 * EditorGroups (tabs / lazy mount / close / empty group / view menu / fallback /
 * group resizer double-click), ThemePopover (cards / editor / save / delete / apply),
 * SettingsModal (6 sections: appearance, language, candidates, plugins + saved views,
 * workspace, about).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setMockMode } from '../../api/client';
import { resetMockState } from '../../api/mock';
import {
  actions,
  getAppState,
  resetAppStore,
} from '../../core/appStore';
import { clearViewRegistry, registerView } from '../../core/registry';
import { listViews } from '../../core/savedViews';
import { setActiveTheme } from '../../core/theme';
import { EditorGroups } from '../EditorGroups';
import { ThemePopover } from '../ThemePopover';
import { SettingsModal } from '../../settings/ui/SettingsModal';
import { getSettings, resetSettings } from '../../settings/settingsStore';
import { getPluginsState, resetPluginsStore } from '../../plugins/pluginsStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const q = (sel: string): HTMLElement | null => container.querySelector(sel);
const qa = (sel: string): HTMLElement[] => Array.from(container.querySelectorAll(sel));

function setNativeValue(el: Element, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  desc?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function mount(node: ReactElement): Promise<void> {
  await act(async () => {
    root.render(node);
  });
  await flush();
}

async function click(el: Element | null): Promise<void> {
  if (!el) throw new Error('click target not found');
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush();
}

async function typeInto(el: Element | null, value: string): Promise<void> {
  if (!el) throw new Error('input not found');
  await act(async () => {
    setNativeValue(el, value);
  });
  await flush();
}

/** Open a custom <Select> trigger and pick the option with the given value. */
async function choose(el: Element | null, value: string): Promise<void> {
  if (!el) throw new Error('select trigger not found');
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush();
  const opt = document.querySelector(`.sel-menu [data-value="${value}"]`) as HTMLElement | null;
  if (!opt) throw new Error(`option not found: ${value}`);
  await act(async () => {
    opt.click();
  });
  await flush();
}

function registerStubs(): void {
  const stub = (text: string) => () => <div data-test={text}>{text} body</div>;
  registerView('graph', { key: 'graph', title: 'Graph', icon: 'graph', render: stub('graph-view') });
  registerView('timeline', { key: 'timeline', title: 'Timeline', icon: 'timeline', render: stub('timeline-view') });
  registerView('projects', { key: 'projects', title: 'Projects', icon: 'folder', render: stub('projects-view') });
  registerView('candidates', { key: 'candidates', title: 'Candidates', icon: 'funnel', render: stub('candidates-view') });
  registerView('agents', { key: 'agents', title: 'Agents', icon: 'people', render: stub('agents-view') });
}

beforeEach(() => {
  localStorage.clear();
  resetMockState();
  resetSettings();
  resetPluginsStore();
  resetAppStore({ clearStorage: true });
  setActiveTheme('preset:midnight');
  clearViewRegistry();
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

/* ------------------------------------------------------------------ */
/* EditorGroups                                                        */
/* ------------------------------------------------------------------ */

describe('EditorGroups', () => {
  it('renders the tab strip, lazily mounts hidden tabs and keeps them mounted', async () => {
    registerStubs();
    actions.openView('graph');
    actions.openView('timeline');
    await mount(<EditorGroups />);

    expect(qa('.vtab').map((el) => el.querySelector('.tx')?.textContent)).toEqual(['Graph', 'Timeline']);
    expect(q('.vtab.on .tx')?.textContent).toBe('Timeline');
    expect(q('.pane-view.on [data-test="timeline-view"]')).not.toBeNull();
    // graph was never active since mount → not mounted yet
    expect(q('[data-test="graph-view"]')).toBeNull();

    // click the first tab → graph activates and timeline stays mounted but hidden
    await click(qa('.vtab')[0]);
    expect(q('.vtab.on .tx')?.textContent).toBe('Graph');
    expect(q('.pane-view.on [data-test="graph-view"]')).not.toBeNull();
    expect(q('.pane-view:not(.on) [data-test="timeline-view"]')).not.toBeNull();
    expect(getAppState().groups[0].active).toBe('graph');
  });

  it('closes tabs via × and shows the empty-group shortcuts for the lone empty group', async () => {
    registerStubs();
    actions.openView('graph');
    actions.openView('timeline');
    await mount(<EditorGroups />);

    await click(q('.vtab.on .x'));
    expect(getAppState().groups[0].tabs).toEqual(['graph']);
    expect(q('.vtab.on .tx')?.textContent).toBe('Graph');

    await click(q('.vtab.on .x'));
    expect(getAppState().groups[0].tabs).toEqual([]);
    expect(q('.empty-group .eg-title')?.textContent).toBe('No open tabs');
    // 6 resolvable built-ins without a conversation: New message (edit:new), Graph, Timeline, Projects, Candidates, Agents
    const keys = qa('.empty-group .eg-open').map((el) => el.getAttribute('data-key'));
    expect(keys).toEqual(['edit:new', 'graph', 'timeline', 'projects', 'candidates', 'agents', 'plugins']);

    await click(q('.empty-group .eg-open[data-key="projects"]'));
    expect(getAppState().groups[0].tabs).toEqual(['projects']);
    expect(q('.pane-view.on [data-test="projects-view"]')).not.toBeNull();
  });

  it('shows a fallback card for unregistered view keys', async () => {
    registerStubs();
    actions.openView('weird:key');
    await mount(<EditorGroups />);
    const card = q('.pane-fallback');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('View not registered');
    expect(card?.textContent).toContain('weird:key');
  });

  it('opens views from the + menu and splits with the split tool', async () => {
    registerStubs();
    actions.openView('graph');
    await mount(<EditorGroups />);

    // + menu in the current group
    await click(q('.tabstrip .add'));
    expect(q('.view-menu')).not.toBeNull();
    expect(q('.view-menu .vm-head')?.textContent).toBe('Open in this group');
    await click(q('.view-menu button[data-key="agents"]'));
    expect(q('.view-menu')).toBeNull();
    expect(getAppState().groups[0].tabs).toEqual(['graph', 'agents']);
    expect(q('.vtab.on .tx')?.textContent).toBe('Agents');

    // split tool → new group on the right
    await click(q('.tabstrip .tool'));
    expect(q('.view-menu .vm-head')?.textContent).toBe('Open in a new group on the right');
    await click(q('.view-menu button[data-key="projects"]'));
    expect(getAppState().groups).toHaveLength(2);
    expect(getAppState().groups[1].tabs).toEqual(['projects']);
    expect(qa('.editor-group')).toHaveLength(2);
    expect(qa('.group-resizer')).toHaveLength(1);

    // Escape closes the menu
    await click(qa('.tabstrip .add')[0]);
    expect(q('.view-menu')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();
    expect(q('.view-menu')).toBeNull();
  });

  it('sets the active group on click and equalizes sizes on resizer double-click', async () => {
    registerStubs();
    actions.openView('graph');
    actions.openView('projects', { split: true });
    await mount(<EditorGroups />);
    expect(getAppState().activeGid).toBe('g2');

    await click(q('.editor-group[data-gid="g1"] .pane-view'));
    expect(getAppState().activeGid).toBe('g1');

    await act(async () => {
      actions.resizeGroups('g1', 'g2', 300, 1000);
    });
    await flush();
    expect(getAppState().groups[0].size).toBeCloseTo(0.6, 6);
    expect(qa('.editor-group')[0].style.flex).toBe('0.6 1 0px');

    await act(async () => {
      q('.group-resizer')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    await flush();
    expect(getAppState().groups[0].size).toBeCloseTo(1, 6);
    expect(getAppState().groups[1].size).toBeCloseTo(1, 6);
  });
});

/* ------------------------------------------------------------------ */
/* ThemePopover                                                        */
/* ------------------------------------------------------------------ */

describe('ThemePopover', () => {
  it('lists presets + add card, creates a custom theme and applies/deletes cards', async () => {
    await mount(<ThemePopover onClose={() => {}} />);
    expect(qa('.tcard[data-pick]')).toHaveLength(3);
    expect(q('.tcard.addcard')).not.toBeNull();
    expect(q('.tcard[data-pick="midnight"]')?.classList.contains('on')).toBe(true);

    // pick Paper → applied immediately
    await click(q('.tcard[data-pick="paper"]'));
    expect(document.documentElement.dataset.theme).toBe('paper');

    // open editor, name it, save → custom card appears before the + card
    await click(q('.tcard.addcard'));
    expect(q('.theme-editor')).not.toBeNull();
    await typeInto(q('.theme-editor input[type="text"]'), 'Ember');
    await click(q('[data-save-theme]'));
    expect(q('.theme-editor')).toBeNull();
    const cards = qa('.theme-cards .tcard');
    expect(cards).toHaveLength(5);
    expect(cards[3].getAttribute('data-custom-id')).toBeTruthy();
    expect(cards[3].querySelector('.tname')?.textContent).toBe('Ember');
    expect(cards[4].classList.contains('addcard')).toBe(true);
    expect(cards[3].classList.contains('on')).toBe(true);
    // seeded from the active Paper theme → a light custom theme (paper base + inline custom tokens)
    expect(document.documentElement.dataset.theme).toBe('paper');
    expect(document.documentElement.style.getPropertyValue('--accent')).not.toBe('');
    const stored = JSON.parse(localStorage.getItem('bridge.themes.v1') ?? '[]') as { id: string; name: string; mode: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0].name).toBe('Ember');
    expect(stored[0].mode).toBe('light');

    // clicking a preset switches away (inline custom vars cleared), clicking the custom card switches back
    await click(q('.tcard[data-pick="graphite"]'));
    expect(document.documentElement.dataset.theme).toBe('graphite');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('');
    await click(q('.tcard[data-custom-id]'));
    expect(document.documentElement.dataset.theme).toBe('paper');
    expect(document.documentElement.style.getPropertyValue('--accent')).not.toBe('');

    // delete via the small × (must not select the card) → active custom falls back to midnight
    await click(q('.tcard-del'));
    expect(qa('.tcard[data-custom-id]')).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('bridge.themes.v1') ?? '[]')).toHaveLength(0);
    expect(document.documentElement.dataset.theme).toBe('midnight');
  });

  it('cancel restores the active theme after live preview', async () => {
    await mount(<ThemePopover onClose={() => {}} />);
    await click(q('.tcard[data-pick="graphite"]'));
    expect(document.documentElement.dataset.theme).toBe('graphite');
    await click(q('.tcard.addcard'));
    // editing previews with inline tokens (dark base)
    await typeInto(q('.theme-editor input[type="text"]'), 'Draft');
    expect(q('.theme-editor')).not.toBeNull();
    await click(q('[data-cancel-theme]'));
    expect(q('.theme-editor')).toBeNull();
    expect(document.documentElement.dataset.theme).toBe('graphite');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('');
    expect(q('.tcard[data-pick="graphite"]')?.classList.contains('on')).toBe(true);
  });

  it('closes on outside mousedown but not when clicking the theme button', async () => {
    const onClose = vi.fn();
    await mount(<ThemePopover onClose={onClose} />);
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    const btn = document.createElement('button');
    btn.setAttribute('data-bridge-theme-btn', '1');
    document.body.appendChild(btn);
    try {
      await act(async () => {
        btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      });
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      btn.remove();
    }
  });
});

/* ------------------------------------------------------------------ */
/* SettingsModal                                                       */
/* ------------------------------------------------------------------ */

describe('SettingsModal', () => {
  it('renders six nav sections and switches between them', async () => {
    const onClose = vi.fn();
    await mount(
      <SettingsModal initialSection="appearance" onSectionChange={() => {}} onClose={onClose} onOpenTheme={() => {}} health={null} />,
    );
    expect(qa('.set-nav button').map((b) => b.getAttribute('data-set'))).toEqual([
      'appearance', 'language', 'candidates', 'plugins', 'workspace', 'data', 'about',
    ]);
    expect(q('.set-nav button.on')?.getAttribute('data-set')).toBe('appearance');
    expect(q('[data-panel-inner="appearance"]')).not.toBeNull();

    await click(q('[data-set="about"]'));
    expect(q('[data-panel-inner="about"]')?.textContent).toContain('MIT');

    // close via X and via overlay mousedown
    await click(q('[data-close-settings]'));
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => {
      q('.modal')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('applies appearance & typography changes live and resets them', async () => {
    await mount(<SettingsModal initialSection="appearance" onSectionChange={() => {}} onClose={() => {}} onOpenTheme={() => {}} health={null} />);
    const selects = qa('[data-panel-inner="appearance"] .sel');
    await choose(selects[0], 'compact');
    expect(getSettings().appearance.density).toBe('compact');
    expect(document.body.classList.contains('density-compact')).toBe(true);

    const ranges = qa('[data-panel-inner="appearance"] input[type="range"]');
    await typeInto(ranges[0], '15');
    expect(getSettings().appearance.uiFontSize).toBe(15);
    expect(document.documentElement.style.getPropertyValue('--ui-fs')).toBe('15px');
    await typeInto(ranges[2], '1.9');
    expect(getSettings().appearance.lineHeight).toBeCloseTo(1.9, 2);

    await click(q('[data-reset-typography]'));
    expect(getSettings().appearance.density).toBe('comfortable');
    expect(getSettings().appearance.uiFontSize).toBe(13);
  });

  it('switches the interface language and persists it', async () => {
    await mount(<SettingsModal initialSection="language" onSectionChange={() => {}} onClose={() => {}} onOpenTheme={() => {}} health={null} />);
    const sel = q('[data-panel-inner="language"] .sel');
    await choose(sel, 'zh-CN');
    expect(getSettings().language.locale).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    await choose(q('[data-panel-inner="language"] .sel'), 'en');
    expect(getSettings().language.locale).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('edits the candidate ranking (expression validation, weights, preview, save, reset)', async () => {
    await mount(<SettingsModal initialSection="candidates" onSectionChange={() => {}} onClose={() => {}} onOpenTheme={() => {}} health={null} />);
    expect(q('[data-cand-target]')?.textContent).toBe('HUMAN');
    // 3 preview rows + header
    expect(qa('.cand-preview .cp-row')).toHaveLength(4);
    expect(q('.expr-err')?.classList.contains('valid')).toBe(true);

    // invalid expression → inline error + fallback note, preview still renders
    await typeInto(q('[data-cand-expr]'), 'context + ');
    expect(q('.expr-err')?.classList.contains('valid')).toBe(false);
    expect(q('[data-cand-err]')?.textContent).toContain('Invalid expression');
    expect(qa('.cand-preview .cp-row')).toHaveLength(4);

    // weight slider rewrites the expression
    await typeInto(q('[data-cand-weight="context"]'), '0.9');
    expect((q('[data-cand-expr]') as HTMLInputElement).value).toBe('0.90 * context + 0.25 * mention + 0.15 * recency');
    expect(q('.expr-err')?.classList.contains('valid')).toBe(true);

    // save → per-perspective override for the active perspective (HUMAN)
    await click(q('[data-cand-save]'));
    expect(getSettings().candidates.profiles.HUMAN?.expr).toBe('0.90 * context + 0.25 * mention + 0.15 * recency');
    expect(getAppState().ui.toast?.text).toBe('Override saved for HUMAN');
    expect(q('[data-cand-clear]')).not.toBeNull();

    // reset removes the override
    await click(q('[data-cand-reset]'));
    expect(getSettings().candidates.profiles.HUMAN).toBeUndefined();

    // global defaults target
    await choose(q('[data-cand-target]'), 'defaults');
    await typeInto(q('[data-cand-expr]'), '0.5 * context + 0.5 * mention');
    await click(q('[data-cand-save]'));
    expect(getSettings().candidates.defaults.expr).toBe('0.5 * context + 0.5 * mention');
    await click(q('[data-cand-reset]'));
    expect(getSettings().candidates.defaults.expr).toBe('0.60 * context + 0.25 * mention + 0.15 * recency');
  });

  it('lists plugins, toggles enable/disable (closing plugin tabs), saves plugin settings and manages saved views', async () => {
    setMockMode(true);
    actions.openView('plugin:decision-queue:decisions');
    const onClose = vi.fn();
    await mount(<SettingsModal initialSection="plugins" onSectionChange={() => {}} onClose={onClose} onOpenTheme={() => {}} health={{ ok: true, version: '9.9.9', dataDir: 'D:/agent-bridge-data', generatedAt: '' }} />);
    await flush();

    expect(qa('.plugin-block')).toHaveLength(2);
    expect(q('[data-panel-inner="plugins"]')?.textContent).toContain('D:/agent-bridge-data/plugins');

    // disable → plugin tab closed + switch turns off
    await click(q('[data-plugin-switch="decision-queue"]'));
    await flush();
    expect(getAppState().groups.flatMap((g) => g.tabs)).not.toContain('plugin:decision-queue:decisions');
    expect(q('[data-plugin-switch="decision-queue"]')?.getAttribute('aria-checked')).toBe('false');

    // enable again → form becomes available again
    await click(q('[data-plugin-switch="decision-queue"]'));
    await flush();
    expect(q('[data-plugin-switch="decision-queue"]')?.getAttribute('aria-checked')).toBe('true');

    // generic manifest settings form: toggle hideAcked off and save
    await flush();
    await click(q('[data-field-toggle="hideAcked"]'));
    await click(q('[data-plugin-save="decision-queue"]'));
    await flush();
    // state is held in the in-memory mock backend and cached in the plugins store
    expect(getPluginsState().states['decision-queue']?.hideAcked).toBe(false);
    expect(q('[data-field-toggle="hideAcked"]')?.getAttribute('aria-checked')).toBe('false');

    // saved views: create → listed → delete
    await click(q('[data-sv-new]'));
    expect(q('[data-sv-form]')).not.toBeNull();
    await typeInto(q('[data-sv-title]'), 'Unread tasks');
    await choose(q('[data-sv-kind]'), 'task');
    await click(q('[data-sv-create]'));
    const views = listViews();
    expect(views).toHaveLength(1);
    expect(views[0].title).toBe('Unread tasks');
    expect(views[0].filter.kinds).toEqual(['task']);
    expect(q(`[data-saved-view="${views[0].id}"]`)).not.toBeNull();

    await click(q(`[data-sv-del="${views[0].id}"]`));
    expect(listViews()).toHaveLength(0);
    expect(q('[data-sv-empty]')).not.toBeNull();
  });

  it('persists workspace prefs and resets the layout (closing the modal)', async () => {
    const onClose = vi.fn();
    await mount(<SettingsModal initialSection="workspace" onSectionChange={() => {}} onClose={onClose} onOpenTheme={() => {}} health={null} />);
    const selects = qa('[data-panel-inner="workspace"] .sel');
    await choose(selects[0], 'Explore');
    expect(getSettings().workspace.defaultPreset).toBe('Explore');
    await choose(selects[3], 'subject');
    expect(getSettings().workspace.defaultSort).toBe('subject');
    await choose(selects[5], '2000');
    expect(getSettings().workspace.refreshInterval).toBe(2000);

    await click(q('[data-reset-layout]'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getAppState().ui.toast?.text).toBe('Layout reset');
  });
});
