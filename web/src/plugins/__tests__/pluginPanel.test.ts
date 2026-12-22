import { describe, expect, it } from 'vitest';
import type { PluginInfo } from '../../api/types';
import {
  isPluginUsable,
  pluginPermissions,
  pluginProblemText,
  pluginSettingsFieldCount,
  pluginStats,
  pluginTabKey,
  pluginViewRows,
} from '../pluginPanel';

function plugin(partial: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: 'demo',
    name: 'Demo',
    version: '1.0.0',
    apiVersion: 1,
    enabled: true,
    status: 'ok',
    permissions: [],
    views: [],
    settings: [],
    ...partial,
  };
}

describe('pluginPanel helpers', () => {
  it('builds tab keys for plugin views', () => {
    expect(pluginTabKey('decision-queue', 'decisions')).toBe('plugin:decision-queue:decisions');
  });

  it('flattens contributed views into rows', () => {
    const p = plugin({
      id: 'decision-queue',
      views: [
        { key: 'decisions', title: 'Decision queue', description: 'Open requests' },
        { key: 'archive', title: 'Archive' },
      ],
    });
    const rows = pluginViewRows(p);
    expect(rows.map((r) => r.tabKey)).toEqual(['plugin:decision-queue:decisions', 'plugin:decision-queue:archive']);
    expect(rows[0].description).toBe('Open requests');
    expect(rows[1].description).toBe('');
    expect(rows[1].title).toBe('Archive');
  });

  it('counts stats across plugins', () => {
    const list = [
      plugin({ id: 'a', enabled: true, views: [{ key: 'v1', title: 'V1' }], settings: [{ id: 'a', title: 'A', fields: [{ key: 'x', label: 'X', type: 'toggle' }] }] }),
      plugin({ id: 'b', enabled: false, status: 'error', error: 'bad manifest', views: [{ key: 'v2', title: 'V2' }] }),
      plugin({ id: 'c', enabled: true, status: 'incompatible', views: [] }),
    ];
    expect(pluginStats(list)).toEqual({ installed: 3, enabled: 2, views: 2, problems: 2, settingsFields: 1 });
  });

  it('collects problem text from error / errors / status', () => {
    expect(pluginProblemText(plugin())).toBeNull();
    expect(pluginProblemText(plugin({ status: 'error', error: 'bad' }))).toBe('bad');
    expect(pluginProblemText(plugin({ status: 'error', errors: ['a', 'b', 'a'] }))).toBe('a · b');
    expect(pluginProblemText(plugin({ status: 'incompatible' }))).toContain('incompatible');
  });

  it('sanitizes permissions and detects readiness', () => {
    expect(pluginPermissions(plugin({ permissions: ['ack', ' ', 'open-mail'] as string[] }))).toEqual(['ack', 'open-mail']);
    expect(isPluginUsable(plugin())).toBe(true);
    expect(isPluginUsable(plugin({ status: 'error' }))).toBe(false);
  });

  it('counts settings fields across sections', () => {
    const p = plugin({
      settings: [
        { id: 's1', title: 'S1', fields: [{ key: 'a', label: 'A', type: 'toggle' }, { key: 'b', label: 'B', type: 'text' }] },
        { id: 's2', title: 'S2', fields: [{ key: 'c', label: 'C', type: 'select', options: ['1', '2'] }] },
      ],
    });
    expect(pluginSettingsFieldCount(p)).toBe(3);
    expect(pluginSettingsFieldCount(plugin({ settings: undefined }))).toBe(0);
  });
});
