/**
 * Settings → Workspace & behavior (mockup `[data-panel="workspace"]`).
 * All selects persist through `updateSettings({workspace})`; changing the refresh
 * interval restarts polling with the new cadence; `Reset layout` restores the
 * default preset + sidebar and closes the modal.
 */

import type { TranslateParams } from '../../i18n/i18n';
import { useLocale } from '../../i18n/i18n';
import { actions } from '../../core/appStore';
import {
  GROUP_BY_VALUES,
  SORT_BY_VALUES,
  updateSettings,
  useSettings,
  type ConfirmDelete,
  type GroupBy,
  type PresetName,
  type RefreshInterval,
  type RestoreTabs,
  type ShowCandidates,
  type SortBy,
  type WorkspaceSettings,
} from '../settingsStore';

type Translator = (key: string, params?: TranslateParams) => string;

export interface WorkspaceSectionProps {
  onClose: () => void;
}

export function WorkspaceSection({ onClose }: WorkspaceSectionProps) {
  const { t: rawT } = useLocale();
  const t = rawT as unknown as Translator;
  const settings = useSettings();
  const w = settings.workspace;
  const patch = (p: Partial<WorkspaceSettings>) => updateSettings({ workspace: p });

  const setRefresh = (ms: RefreshInterval) => {
    patch({ refreshInterval: ms });
    if (actions.isInitialized() && import.meta.env.MODE !== 'test') actions.startPolling(ms);
  };

  const resetLayout = () => {
    actions.resetLayout();
    actions.setToast(t('workspaceSettings.layoutReset'), 'ok');
    onClose();
  };

  return (
    <section data-panel-inner="workspace">
      <h3 className="set-h">{t('workspaceSettings.title')}</h3>
      <p className="set-sub">{t('workspaceSettings.sub')}</p>

      <div className="set-field">
        <span>{t('workspaceSettings.defaultPreset')}</span>
        <select aria-label={t('workspaceSettings.defaultPreset')} value={w.defaultPreset} onChange={(e) => patch({ defaultPreset: e.target.value as PresetName })}>
          <option value="Triage">Triage</option>
          <option value="Explore">Explore</option>
          <option value="Review">Review</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.restoreTabs')}</span>
        <select aria-label={t('workspaceSettings.restoreTabs')} value={w.restoreTabs} onChange={(e) => patch({ restoreTabs: e.target.value as RestoreTabs })}>
          <option value="always">{t('workspaceSettings.restoreTabs.always')}</option>
          <option value="last">{t('workspaceSettings.restoreTabs.last')}</option>
          <option value="never">{t('workspaceSettings.restoreTabs.never')}</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.defaultGroupBy')}</span>
        <select aria-label={t('workspaceSettings.defaultGroupBy')} value={w.defaultGroupBy} onChange={(e) => patch({ defaultGroupBy: e.target.value as GroupBy })}>
          {GROUP_BY_VALUES.map((g) => (
            <option key={g} value={g}>{t(`inbox.group.${g}`)}</option>
          ))}
        </select>
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.defaultSort')}</span>
        <select aria-label={t('workspaceSettings.defaultSort')} value={w.defaultSort} onChange={(e) => patch({ defaultSort: e.target.value as SortBy })}>
          {SORT_BY_VALUES.map((s) => (
            <option key={s} value={s}>{t(`inbox.sort.${s}` as 'inbox.sort.newest')}</option>
          ))}
        </select>
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.digestLimit')}</span>
        <select aria-label={t('workspaceSettings.digestLimit')} value={w.digestLimit} onChange={(e) => patch({ digestLimit: Number(e.target.value) as WorkspaceSettings['digestLimit'] })}>
          <option value={4}>4</option>
          <option value={8}>8</option>
          <option value={12}>12</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.refreshInterval')}</span>
        <select aria-label={t('workspaceSettings.refreshInterval')} value={w.refreshInterval} onChange={(e) => setRefresh(Number(e.target.value) as RefreshInterval)}>
          <option value={5000}>{t('workspaceSettings.refreshInterval.sec', { n: 5 })}</option>
          <option value={2000}>{t('workspaceSettings.refreshInterval.sec', { n: 2 })}</option>
          <option value={10000}>{t('workspaceSettings.refreshInterval.sec', { n: 10 })}</option>
          <option value={0}>{t('workspaceSettings.refreshInterval.manual')}</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.showCandidates')}</span>
        <select aria-label={t('workspaceSettings.showCandidates')} value={w.showCandidates} onChange={(e) => patch({ showCandidates: Number(e.target.value) as ShowCandidates })}>
          <option value={3}>{t('workspaceSettings.showCandidates.top3')}</option>
          <option value={1}>{t('workspaceSettings.showCandidates.top1')}</option>
          <option value={0}>{t('workspaceSettings.showCandidates.off')}</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.confirmDelete')}</span>
        <select aria-label={t('workspaceSettings.confirmDelete')} value={w.confirmDelete} onChange={(e) => patch({ confirmDelete: e.target.value as ConfirmDelete })}>
          <option value="always">{t('workspaceSettings.confirmDelete.always')}</option>
          <option value="nonempty">{t('workspaceSettings.confirmDelete.nonempty')}</option>
        </select>
      </div>

      <div className="set-actions">
        <button type="button" className="ghost" data-reset-layout="1" onClick={resetLayout}>{t('workspaceSettings.resetLayout')}</button>
      </div>
    </section>
  );
}
