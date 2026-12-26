/**
 * Plugin host plumbing + view registration (workbench-owned): catalogue store,
 * per-plugin KV state, `registerPluginViews()` (`plugin:` + `custom:` patterns),
 * permission map for `plugin:request`, and the saved-view filter helper.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { setMockMode } from '../../api/client';
import { getMockSnapshot, resetMockState } from '../../api/mock';
import type { Conversation, Snapshot } from '../../api/types';
import { clearViewRegistry, listViewPatterns, resolveView } from '../../core/registry';
import { clearViews, createView, customViewKey, exportViewsJson, importViewsJson } from '../../core/savedViews';
import {
  PLUGIN_READY_TIMEOUT_MS,
  customTabMeta,
  filterSavedView,
  isConvUnread,
  methodPermission,
  pluginTabTitle,
  registerPluginViews,
} from '../../plugins';
import { METHOD_PERMISSIONS } from '../../plugins/PluginHost';
import {
  bumpPluginReload,
  effectivePluginSettings,
  findPlugin,
  getPluginView,
  getPluginsState,
  loadPluginSettings,
  parsePluginViewKey,
  pluginSettingsDefaults,
  pluginViewKey,
  refreshPlugins,
  resetPluginsStore,
  savePluginSettings,
  setPluginStorage,
} from '../../plugins/pluginsStore';

beforeEach(() => {
  localStorage.clear();
  resetMockState();
  setMockMode(true);
  resetPluginsStore();
  clearViews();
  clearViewRegistry();
});

describe('registerPluginViews', () => {
  it('registers the plugin: and custom: view patterns and is idempotent', () => {
    registerPluginViews();
    expect(listViewPatterns()).toEqual(expect.arrayContaining(['plugin:', 'custom:']));
    expect(() => registerPluginViews()).not.toThrow();
    expect(listViewPatterns().filter((p) => p === 'plugin:')).toHaveLength(1);
    expect(listViewPatterns().filter((p) => p === 'custom:')).toHaveLength(1);
  });

  it('resolves plugin:<id>:<key> lazily after the catalogue loads (title from the manifest)', async () => {
    registerPluginViews();
    // before load: fallback title, still resolvable (so a restored tab renders the host, not "unknown")
    const before = resolveView('plugin:decision-queue:decisions');
    expect(before).not.toBeNull();
    expect(before?.kind).toBe('plugin');
    expect(before?.icon).toBe('plug');
    expect(before?.title).toBe('Plugin · decision-queue:decisions');
    expect(typeof before?.render).toBe('function');

    const plugins = await refreshPlugins();
    expect(plugins.map((p) => p.id)).toEqual(expect.arrayContaining(['decision-queue', 'agent-heatmap']));
    const entry = resolveView('plugin:decision-queue:decisions');
    expect(entry?.title).toBe('Decision queue');
    expect(entry?.kind).toBe('plugin');
    expect(entry?.icon).toBe('details'); // from manifest contributes.views[].icon
    expect(entry?.description).toBe('Open HUMAN decision requests');

    const heat = resolveView('plugin:agent-heatmap:heatmap');
    expect(heat?.title).toBe('Agent heatmap');

    const hit = getPluginView('plugin:decision-queue:decisions');
    expect(hit?.plugin.id).toBe('decision-queue');
    expect(hit?.view.key).toBe('decisions');
    expect(getPluginView('plugin:decision-queue:nope')).toBeNull();
    expect(getPluginView('plugin:missing:decisions')).toBeNull();
    expect(pluginTabTitle('plugin:decision-queue:decisions')).toBe('Decision queue');
    expect(pluginTabTitle('plugin:ghost:view')).toBe('Plugin · ghost:view');
  });

  it('parses plugin view keys (including single-view shorthand)', () => {
    expect(parsePluginViewKey('plugin:decision-queue:decisions')).toEqual({ pluginId: 'decision-queue', viewKey: 'decisions' });
    expect(parsePluginViewKey('plugin:decision-queue')).toEqual({ pluginId: 'decision-queue', viewKey: '' });
    expect(parsePluginViewKey('custom:v-1234')).toBeNull();
    expect(parsePluginViewKey('plugin:')).toBeNull();
    expect(pluginViewKey('decision-queue', 'decisions')).toBe('plugin:decision-queue:decisions');
  });

  it('resolves custom:<id> saved views (title + icon from the definition, fallbacks otherwise)', () => {
    registerPluginViews();
    const v = createView({
      title: 'Studio unread',
      icon: 'mail',
      filter: { project: 'studio', unreadOnly: true, kinds: ['task'] },
      group: 'project',
      sort: 'newest',
      columns: [],
    });
    const entry = resolveView(customViewKey(v.id));
    expect(entry).not.toBeNull();
    expect(entry?.kind).toBe('custom');
    expect(entry?.title).toBe('Studio unread');
    expect(entry?.icon).toBe('mail');
    expect(typeof entry?.render).toBe('function');

    const missing = resolveView('custom:does-not-exist');
    expect(missing?.title).toBe('View · does-not-exist');
    expect(missing?.icon).toBe('custom');
    expect(customTabMeta('custom:does-not-exist')).toEqual({ title: 'View · does-not-exist', icon: 'custom' });
  });
});

describe('pluginsStore', () => {
  it('loads the catalogue and finds plugins', async () => {
    expect(getPluginsState().loaded).toBe(false);
    await refreshPlugins();
    const s = getPluginsState();
    expect(s.loaded).toBe(true);
    expect(s.error).toBeNull();
    expect(s.plugins).toHaveLength(2);
    expect(findPlugin('decision-queue')?.enabled).toBe(true);
    expect(findPlugin('nope')).toBeUndefined();
  });

  it('merges manifest setting defaults with stored KV state', async () => {
    await refreshPlugins();
    const p = findPlugin('decision-queue')!;
    expect(pluginSettingsDefaults(p)).toEqual({ hideAcked: true });
    expect(pluginSettingsDefaults(findPlugin('agent-heatmap'))).toEqual({ days: 12 });
    expect(effectivePluginSettings(p, undefined)).toEqual({ hideAcked: true });
    expect(effectivePluginSettings(p, { hideAcked: false })).toEqual({ hideAcked: false });
    expect(effectivePluginSettings(p, { hideAcked: false, extra: 'kept' })).toEqual({ hideAcked: false, extra: 'kept' });
    expect(effectivePluginSettings(undefined, { a: 1 })).toEqual({ a: 1 });
  });

  it('loads, saves and merges per-plugin KV state', async () => {
    await refreshPlugins();
    expect(await loadPluginSettings('decision-queue')).toEqual({});
    expect(getPluginsState().states['decision-queue']).toEqual({});

    const saved = await savePluginSettings('decision-queue', { hideAcked: false });
    expect(saved).toEqual({ hideAcked: false });
    expect(getPluginsState().states['decision-queue']).toEqual({ hideAcked: false });

    // storage.set merges one key into the existing KV (like the plugin RPC does)
    const merged = await setPluginStorage('decision-queue', 'lastSeen', 'c164');
    expect(merged).toEqual({ hideAcked: false, lastSeen: 'c164' });
    expect(getPluginsState().states['decision-queue']).toEqual({ hideAcked: false, lastSeen: 'c164' });

    // other plugin state stays isolated
    const other = await setPluginStorage('agent-heatmap', 'selectedAgent', 'main');
    expect(other).toEqual({ selectedAgent: 'main' });
    expect(getPluginsState().states['agent-heatmap']).toEqual({ selectedAgent: 'main' });
    expect(getPluginsState().states['decision-queue']).toEqual({ hideAcked: false, lastSeen: 'c164' });

    // cached read returns the stored state
    expect(await loadPluginSettings('decision-queue')).toEqual({ hideAcked: false, lastSeen: 'c164' });
  });

  it('bumps the reload counter per plugin', async () => {
    await refreshPlugins();
    expect(getPluginsState().reloadSeqs['decision-queue'] ?? 0).toBe(0);
    bumpPluginReload('decision-queue');
    bumpPluginReload('decision-queue');
    bumpPluginReload('agent-heatmap');
    expect(getPluginsState().reloadSeqs['decision-queue']).toBe(2);
    expect(getPluginsState().reloadSeqs['agent-heatmap']).toBe(1);
  });
});

describe('PluginHost protocol constants', () => {
  it('maps RPC methods to the manifest permissions (plugin-spec §4/§6)', () => {
    expect(methodPermission('snapshot.get')).toBeNull();
    expect(methodPermission('candidates.list')).toBeNull();
    expect(methodPermission('conversations.show')).toBeNull();
    expect(methodPermission('settings.get')).toBeNull();
    expect(methodPermission('storage.get')).toBe('storage');
    expect(methodPermission('storage.set')).toBe('storage');
    expect(methodPermission('actions.ack')).toBe('ack');
    expect(methodPermission('actions.create')).toBe('write:create');
    expect(methodPermission('actions.revise')).toBe('write:revise');
    for (const m of ['actions.delete', 'actions.restore', 'actions.grant', 'actions.revoke']) {
      expect(methodPermission(m)).toBe('write:admin');
    }
    expect(methodPermission('actions.unknown')).toBeNull();
    expect(Object.keys(METHOD_PERMISSIONS)).toHaveLength(9);
    // never resolves inherited properties
    expect(methodPermission('toString')).toBeNull();
    expect(methodPermission('constructor')).toBeNull();
  });

  it('allows 8s for plugin:ready', () => {
    expect(PLUGIN_READY_TIMEOUT_MS).toBe(8000);
  });
});

describe('saved views helpers', () => {
  it('filters snapshot conversations by project / kinds / unreadOnly / text / status', () => {
    const snap = getMockSnapshot();
    const active = snap.conversations.filter((c) => c.status !== 'deleted');
    expect(active.length).toBeGreaterThan(3);

    const studio = active.filter((c) => c.project === 'studio');
    expect(studio.length).toBeGreaterThan(0);
    const byProject = createView({ title: 'p', icon: 'funnel', filter: { project: 'studio' }, group: 'project', sort: 'newest', columns: [] });
    expect(filterSavedView(snap.conversations, byProject, snap).map((c) => c.conv).sort()).toEqual(studio.map((c) => c.conv).sort());

    const tasks = active.filter((c) => c.kind === 'task');
    const byKind = createView({ title: 'k', icon: 'funnel', filter: { kinds: ['task'] }, group: 'kind', sort: 'newest', columns: [] });
    expect(filterSavedView(snap.conversations, byKind, snap).map((c) => c.conv).sort()).toEqual(tasks.map((c) => c.conv).sort());

    const only = active[0];
    const byText = createView({ title: 't', icon: 'funnel', filter: { text: only.conv }, group: 'none', sort: 'newest', columns: [] });
    expect(filterSavedView(snap.conversations, byText, snap).map((c) => c.conv)).toEqual([only.conv]);

    // unreadOnly matches the isConvUnread helper
    const unread = active.filter((c) => isConvUnread(c, snap));
    const byUnread = createView({ title: 'u', icon: 'funnel', filter: { unreadOnly: true }, group: 'none', sort: 'newest', columns: [] });
    expect(filterSavedView(snap.conversations, byUnread, snap).map((c) => c.conv).sort()).toEqual(unread.map((c) => c.conv).sort());

    // status: deleted → only tombstones (none in the fixture, so empty)
    const deleted = createView({ title: 'd', icon: 'funnel', filter: { status: 'deleted' }, group: 'none', sort: 'newest', columns: [] });
    expect(filterSavedView(snap.conversations, deleted, snap)).toEqual([]);
  });

  it('isConvUnread follows the backend rule (addressed to HUMAN, newer than HUMAN read receipt, not deleted)', () => {
    const base = getMockSnapshot().conversations[0];
    const conv: Conversation = { ...base, from: 'main', to: ['HUMAN'], latestVer: 3, status: 'open', readBy: [] };
    const read = { conv: conv.conv, ver: 3, agent: 'HUMAN', ts: '2026-12-22T05:00:00.000Z' };
    const mk = (reads: Snapshot['reads']): Snapshot => ({
      schemaVersion: 1,
      generatedAt: '2026-12-22T05:00:00.000Z',
      agents: [],
      conversations: [conv],
      reads,
      perms: [],
    });
    expect(isConvUnread(conv, mk([]))).toBe(true);
    expect(isConvUnread(conv, mk([{ ...read, ver: 2 }]))).toBe(true);
    expect(isConvUnread(conv, mk([read]))).toBe(false);
    expect(isConvUnread({ ...conv, status: 'deleted' }, mk([]))).toBe(false);
    // the backend rule is purely about being addressed to HUMAN + newer than HUMAN's receipt
    expect(isConvUnread({ ...conv, from: 'HUMAN' }, mk([]))).toBe(true);
    expect(isConvUnread({ ...conv, to: ['studio-dev'] }, mk([]))).toBe(false);
  });

  it('exported saved-view JSON round-trips through importViewsJson', () => {
    createView({ title: 'Round trip', icon: 'people', filter: { branch: 'gui/v1' }, group: 'time', sort: 'oldest', columns: [] });
    const json = exportViewsJson();
    clearViews();
    const res = importViewsJson(json);
    expect(res.added).toBe(1);
    expect(res.skipped).toBe(0);
    expect(res.views[0].title).toBe('Round trip');
    expect(res.views[0].filter).toEqual({ branch: 'gui/v1' });
  });
});
