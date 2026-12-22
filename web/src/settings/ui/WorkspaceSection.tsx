/**
 * Settings → Workspace & behavior (mockup `[data-panel="workspace"]`).
 * All selects persist through `updateSettings({workspace})`; changing the refresh
 * interval restarts polling with the new cadence; `Reset layout` restores the
 * default preset + sidebar and closes the modal.
 */

import type { TranslateParams } from '../../i18n/i18n';
import { useLocale } from '../../i18n/i18n';
import { Select } from '../../ui/Select';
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
        <Select
          ariaLabel={t('workspaceSettings.defaultPreset')}
          value={w.defaultPreset}
          onChange={(v) => patch({ defaultPreset: v as PresetName })}
          options={[
            { value: 'Triage', label: 'Triage' },
            { value: 'Explore', label: 'Explore' },
            { value: 'Review', label: 'Review' },
          ]}
        />
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.restoreTabs')}</span>
        <Select
          ariaLabel={t('workspaceSettings.restoreTabs')}
          value={w.restoreTabs}
          onChange={(v) => patch({ restoreTabs: v as RestoreTabs })}
          options={[
            { value: 'always', label: t('workspaceSettings.restoreTabs.always') },
            { value: 'last', label: t('workspaceSettings.restoreTabs.last') },
            { value: 'never', label: t('workspaceSettings.restoreTabs.never') },
          ]}
        />
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.defaultGroupBy')}</span>
        <Select
          ariaLabel={t('workspaceSettings.defaultGroupBy')}
          value={w.defaultGroupBy}
          onChange={(v) => patch({ defaultGroupBy: v as GroupBy })}
          options={GROUP_BY_VALUES.map((g) => ({ value: g, label: t(`inbox.group.${g}`) }))}
        />
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.defaultSort')}</span>
        <Select
          ariaLabel={t('workspaceSettings.defaultSort')}
          value={w.defaultSort}
          onChange={(v) => patch({ defaultSort: v as SortBy })}
          options={SORT_BY_VALUES.map((s) => ({ value: s, label: t(`inbox.sort.${s}` as 'inbox.sort.newest') }))}
        />
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.digestLimit')}</span>
        <Select
          ariaLabel={t('workspaceSettings.digestLimit')}
          value={String(w.digestLimit)}
          onChange={(v) => patch({ digestLimit: Number(v) as WorkspaceSettings['digestLimit'] })}
          options={[
            { value: '4', label: '4' },
            { value: '8', label: '8' },
            { value: '12', label: '12' },
          ]}
        />
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.refreshInterval')}</span>
        <Select
          ariaLabel={t('workspaceSettings.refreshInterval')}
          value={String(w.refreshInterval)}
          onChange={(v) => setRefresh(Number(v) as RefreshInterval)}
          options={[
            { value: '5000', label: t('workspaceSettings.refreshInterval.sec', { n: 5 }) },
            { value: '2000', label: t('workspaceSettings.refreshInterval.sec', { n: 2 }) },
            { value: '10000', label: t('workspaceSettings.refreshInterval.sec', { n: 10 }) },
            { value: '0', label: t('workspaceSettings.refreshInterval.manual') },
          ]}
        />
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.showCandidates')}</span>
        <Select
          ariaLabel={t('workspaceSettings.showCandidates')}
          value={String(w.showCandidates)}
          onChange={(v) => patch({ showCandidates: Number(v) as ShowCandidates })}
          options={[
            { value: '3', label: t('workspaceSettings.showCandidates.top3') },
            { value: '1', label: t('workspaceSettings.showCandidates.top1') },
            { value: '0', label: t('workspaceSettings.showCandidates.off') },
          ]}
        />
      </div>

      <div className="set-field">
        <span>{t('workspaceSettings.confirmDelete')}</span>
        <Select
          ariaLabel={t('workspaceSettings.confirmDelete')}
          value={w.confirmDelete}
          onChange={(v) => patch({ confirmDelete: v as ConfirmDelete })}
          options={[
            { value: 'always', label: t('workspaceSettings.confirmDelete.always') },
            { value: 'nonempty', label: t('workspaceSettings.confirmDelete.nonempty') },
          ]}
        />
      </div>

      <div className="set-actions">
        <button type="button" className="ghost" data-reset-layout="1" onClick={resetLayout}>{t('workspaceSettings.resetLayout')}</button>
      </div>
    </section>
  );
}
