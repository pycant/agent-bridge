import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PluginInfo } from '../../../api/types';
import { actions, getAppState, resetAppStore } from '../../../core/appStore';
import { clearViewRegistry, listRegisteredViews, resolveView } from '../../../core/registry';
import { DEFAULT_PROFILE, previewSamples } from '../../../core/candidates';
import { setLocale, t, type TranslateFn } from '../../../i18n/i18n';
import { flattenPluginViews } from '../../sidebar/ViewsPanel';
import { registerSidebarViews } from '../index';
import { componentWeightLabel } from '../CandidatesView';
import { openMailInView } from '../nav';

function plugin(over: Partial<PluginInfo> & { id: string }): PluginInfo {
  return {
    name: over.id,
    version: '1.0.0',
    apiVersion: 1,
    enabled: true,
    status: 'ok',
    ...over,
  };
}

beforeEach(() => {
  setLocale('en');
  clearViewRegistry();
  resetAppStore();
});

afterEach(() => {
  clearViewRegistry();
  resetAppStore();
});

describe('registerSidebarViews', () => {
  it('registers projects / candidates / agents with the right icons and kinds', () => {
    registerSidebarViews();
    expect(resolveView('projects')?.icon).toBe('folder');
    expect(resolveView('candidates')?.icon).toBe('funnel');
    expect(resolveView('agents')?.icon).toBe('people');
    expect(resolveView('projects')?.title).toBe('Projects');
    expect(resolveView('candidates')?.title).toBe('Candidates');
    expect(resolveView('agents')?.title).toBe('Agents');
    expect(resolveView('projects')?.kind).toBe('builtin');
    expect(typeof resolveView('projects')?.render).toBe('function');
    expect(listRegisteredViews().map((v) => v.key)).toEqual(['projects', 'candidates', 'agents', 'plugins']);
  });

  it('is idempotent (second call keeps existing entries, no throw)', () => {
    registerSidebarViews();
    const first = resolveView('projects');
    expect(() => registerSidebarViews()).not.toThrow();
    expect(listRegisteredViews()).toHaveLength(4);
    expect(resolveView('projects')).toBe(first);
  });

  it('descriptions come from the views.menu dictionary', () => {
    registerSidebarViews();
    expect(resolveView('projects')?.description).toBe(t('views.menu.projects.desc'));
    expect(resolveView('candidates')?.description).toBe(t('views.menu.candidates.desc'));
    expect(resolveView('agents')?.description).toBe(t('views.menu.agents.desc'));
  });
});

describe('openMailInView', () => {
  it('opens mail:<conv> in the same group that hosts the view tab', () => {
    actions.openView('agents');
    openMailInView('c-abc', 'agents');
    const st = getAppState();
    const g = st.groups.find((x) => x.tabs.includes('agents'))!;
    expect(g).toBeTruthy();
    expect(g.tabs).toContain('mail:c-abc');
    expect(g.active).toBe('mail:c-abc');
    expect(st.activeGid).toBe(g.id);
  });

  it('focuses an already-open mail tab instead of duplicating it', () => {
    actions.openView('candidates');
    openMailInView('c-abc', 'candidates');
    openMailInView('c-abc', 'candidates');
    const st = getAppState();
    const count = st.groups.reduce((n, g) => n + g.tabs.filter((k) => k === 'mail:c-abc').length, 0);
    expect(count).toBe(1);
  });

  it('ignores an empty conv id', () => {
    const before = JSON.stringify(getAppState().groups);
    openMailInView('', 'projects');
    expect(JSON.stringify(getAppState().groups)).toBe(before);
  });
});

describe('flattenPluginViews', () => {
  it('lists views of enabled, healthy plugins with plugin:<id>:<key> keys', () => {
    const plugins: PluginInfo[] = [
      plugin({ id: 'decision-queue', name: 'Decision queue', views: [{ key: 'decisions', title: 'Decision queue', description: 'Open HUMAN decision requests', id: 'plugin:decision-queue:decisions' }] }),
      plugin({ id: 'heatmap', name: 'Agent heatmap', views: [{ key: 'heatmap', title: 'Agent heatmap', description: 'Density' }] }),
    ];
    expect(flattenPluginViews(plugins)).toEqual([
      { key: 'plugin:decision-queue:decisions', title: 'Decision queue', description: 'Open HUMAN decision requests', pluginId: 'decision-queue', pluginName: 'Decision queue' },
      { key: 'plugin:heatmap:heatmap', title: 'Agent heatmap', description: 'Density', pluginId: 'heatmap', pluginName: 'Agent heatmap' },
    ]);
  });

  it('skips disabled, errored, incompatible and view-less plugins', () => {
    const plugins: PluginInfo[] = [
      plugin({ id: 'off', enabled: false, views: [{ key: 'a', title: 'A' }] }),
      plugin({ id: 'bad', status: 'error', views: [{ key: 'b', title: 'B' }] }),
      plugin({ id: 'old', status: 'incompatible', views: [{ key: 'c', title: 'C' }] }),
      plugin({ id: 'empty' }),
      plugin({ id: 'ok', views: [{ key: 'd', title: 'D' }] }),
    ];
    expect(flattenPluginViews(plugins).map((v) => v.key)).toEqual(['plugin:ok:d']);
  });

  it('dedupes keys and tolerates null', () => {
    const plugins: PluginInfo[] = [
      plugin({ id: 'p', views: [{ key: 'x', title: 'X' }, { key: 'x', title: 'X again' }] }),
      plugin({ id: 'q', views: [{ key: 'x', title: 'Q', id: 'plugin:p:x' }] }),
    ];
    const rows = flattenPluginViews(plugins);
    expect(rows.map((r) => r.key)).toEqual(['plugin:p:x']);
    expect(rows[0].title).toBe('X');
    expect(flattenPluginViews(null)).toEqual([]);
  });
});

describe('expanded candidate view helpers', () => {
  const tr = t as TranslateFn;

  it('componentWeightLabel prints × weight for linear profiles and × expr for non-linear', () => {
    expect(componentWeightLabel('context', DEFAULT_PROFILE, false, tr)).toBe('×0.60');
    expect(componentWeightLabel('mention', DEFAULT_PROFILE, false, tr)).toBe('×0.25');
    expect(componentWeightLabel('recency', DEFAULT_PROFILE, false, tr)).toBe('×0.15');
    expect(componentWeightLabel('context', { ...DEFAULT_PROFILE, expr: 'max(context, mention)' }, false, tr)).toBe('× expr');
    // invalid expression → scored via fallback default weights
    expect(componentWeightLabel('context', { ...DEFAULT_PROFILE, expr: 'bad +' }, true, tr)).toBe('×0.60');
  });

  it('sample table updates live when weights change (previewSamples)', () => {
    const before = previewSamples(DEFAULT_PROFILE);
    expect(before.rows.map((r) => r.short)).toEqual(['0a2f', 'c40e', 'b8d1']);
    const mentionHeavy = previewSamples({ ...DEFAULT_PROFILE, expr: '0.20 * context + 0.60 * mention + 0.20 * recency' });
    // sample C ("mentioned by role", mention 0.6) jumps to the top
    expect(mentionHeavy.rows[0].short).toBe('b8d1');
    expect(mentionHeavy.rows[0].score).toBeGreaterThan(mentionHeavy.rows[1].score);
  });
});
