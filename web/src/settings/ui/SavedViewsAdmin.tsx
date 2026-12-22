/**
 * Settings → Views & plugins → Saved views (docs/gui/plugin-spec.md §7).
 * Lists saved views (open / delete), exports them as JSON to the clipboard, imports
 * JSON (`importViewsJson`) and creates new views from filter + group/sort controls
 * (`createView` → `localStorage['bridge.views.v1']`, max 50).
 */

import { useState } from 'react';
import type { IconName, SavedViewFilter } from '../../api/types';
import { actions } from '../../core/appStore';
import { KINDS } from '../../core/fieldSchema';
import {
  SAVED_VIEW_ICONS,
  createView,
  customViewKey,
  exportViewsJson,
  importViewsJson,
  removeView,
  useSavedViews,
} from '../../core/savedViews';
import type { TranslateParams } from '../../i18n/i18n';
import { Select } from '../../ui/Select';
import { ViewIcon } from '../../workbench/icons';
import { GROUP_BY_VALUES, SORT_BY_VALUES, type Settings } from '../settingsStore';

type Translator = (key: string, params?: TranslateParams) => string;

function filterSummary(f: SavedViewFilter): string {
  const parts: string[] = [];
  if (f.project) parts.push(`project ${f.project}`);
  if (f.branch) parts.push(`branch ${f.branch}`);
  if (f.task) parts.push(`task ${f.task}`);
  if (f.agent) parts.push(`agent ${f.agent}`);
  if (Array.isArray(f.kinds) && f.kinds.length) parts.push(`kind ${f.kinds.join('/')}`);
  if (f.unreadOnly) parts.push('unread');
  if (f.status && f.status !== 'open') parts.push(`status ${f.status}`);
  if (f.text) parts.push(`"${f.text}"`);
  return parts.join(' · ');
}

export interface SavedViewsAdminProps {
  t: Translator;
  settings: Settings;
}

export function SavedViewsAdmin({ t, settings }: SavedViewsAdminProps) {
  const views = useSavedViews();
  const [panel, setPanel] = useState<'none' | 'create' | 'import'>('none');
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState<IconName>('funnel');
  const [project, setProject] = useState('');
  const [branch, setBranch] = useState('');
  const [task, setTask] = useState('');
  const [text, setText] = useState('');
  const [kind, setKind] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [group, setGroup] = useState<string>(settings.workspace.defaultGroupBy || 'time');
  const [sort, setSort] = useState<string>(settings.workspace.defaultSort || 'newest');
  const [importText, setImportText] = useState('');
  const [error, setError] = useState('');

  const defaultGroup = settings.workspace.defaultGroupBy || 'time';
  const defaultSort = settings.workspace.defaultSort || 'newest';

  const resetForm = () => {
    setTitle('');
    setIcon('funnel');
    setProject('');
    setBranch('');
    setTask('');
    setText('');
    setKind('');
    setUnreadOnly(false);
    setGroup(defaultGroup);
    setSort(defaultSort);
    setError('');
  };

  const openPanel = (next: 'create' | 'import') => {
    setError('');
    setPanel((cur) => (cur === next ? 'none' : next));
  };

  const create = () => {
    const filter: SavedViewFilter = {};
    if (project.trim()) filter.project = project.trim();
    if (branch.trim()) filter.branch = branch.trim();
    if (task.trim()) filter.task = task.trim();
    if (text.trim()) filter.text = text.trim();
    if (kind) filter.kinds = [kind];
    if (unreadOnly) filter.unreadOnly = true;
    try {
      const view = createView({
        title: title.trim() || t('pluginsSettings.savedViews.untitled'),
        icon,
        filter,
        group,
        sort,
        columns: [],
      });
      actions.setToast(t('pluginsSettings.savedViews.created', { title: view.title }), 'ok');
      resetForm();
      setPanel('none');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const doImport = () => {
    try {
      const res = importViewsJson(importText);
      actions.setToast(t('pluginsSettings.savedViews.imported', { added: res.added, skipped: res.skipped }), 'ok');
      setImportText('');
      setError('');
      setPanel('none');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const doExport = () => {
    try {
      void navigator.clipboard?.writeText(exportViewsJson())?.catch(() => {});
      actions.setToast(t('common.copied'), 'ok');
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div data-saved-views="1">
      <div className="set-group">
        {t('pluginsSettings.savedViews.title')} <span className="tiny">· {t('pluginsSettings.savedViews.count', { n: views.length })}</span>
      </div>

      <div className="btn-row" style={{ marginBottom: 8 }}>
        <button type="button" className="ghost" data-sv-new="1" aria-expanded={panel === 'create'} onClick={() => openPanel('create')}>
          {t('pluginsSettings.savedViews.save')}
        </button>
        <button type="button" className="ghost" data-sv-import-toggle="1" aria-expanded={panel === 'import'} onClick={() => openPanel('import')}>
          {t('pluginsSettings.savedViews.import')}
        </button>
        <button type="button" className="ghost" data-sv-export="1" onClick={doExport}>
          {t('pluginsSettings.savedViews.export')}
        </button>
      </div>

      {error && panel !== 'none' ? <div className="pf-err" role="alert" style={{ marginBottom: 6 }}>{error}</div> : null}

      {panel === 'create' ? (
        <div className="sv-form" data-sv-form="1">
          <div className="sv-form-grid">
            <label>
              {t('pluginsSettings.savedViews.titleLabel')}
              <input
                className="input"
                type="text"
                data-sv-title="1"
                maxLength={60}
                value={title}
                placeholder={t('pluginsSettings.savedViews.titlePlaceholder')}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              {t('pluginsSettings.savedViews.icon')}
              <Select
                className="select"
                dataAttrs={{ 'data-sv-icon': '1' }}
                ariaLabel={t('pluginsSettings.savedViews.icon')}
                value={icon}
                onChange={(v) => setIcon(v as IconName)}
                options={SAVED_VIEW_ICONS.map((i) => ({ value: i, label: i }))}
              />
            </label>
            <label>
              {t('field.project.label')}
              <input className="input" type="text" data-sv-project="1" value={project} onChange={(e) => setProject(e.target.value)} />
            </label>
            <label>
              {t('field.branch.label')}
              <input className="input" type="text" data-sv-branch="1" value={branch} onChange={(e) => setBranch(e.target.value)} />
            </label>
            <label>
              {t('field.task.label')}
              <input className="input" type="text" data-sv-task="1" value={task} onChange={(e) => setTask(e.target.value)} />
            </label>
            <label>
              {t('field.kind.label')}
              <Select
                className="select"
                dataAttrs={{ 'data-sv-kind': '1' }}
                ariaLabel={t('field.kind.label')}
                value={kind}
                onChange={setKind}
                options={[
                  { value: '', label: t('sidebar.filter.allKinds') },
                  ...KINDS.map((k) => ({ value: k, label: k })),
                ]}
              />
            </label>
            <label>
              {t('pluginsSettings.savedViews.keyword')}
              <input className="input" type="text" data-sv-text="1" value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <label>
              {t('inbox.group.label')}
              <Select
                className="select"
                dataAttrs={{ 'data-sv-group': '1' }}
                ariaLabel={t('inbox.group.label')}
                value={group}
                onChange={setGroup}
                options={GROUP_BY_VALUES.map((g) => ({ value: g, label: t(`inbox.group.${g}`) }))}
              />
            </label>
            <label>
              {t('inbox.sort.label')}
              <Select
                className="select"
                dataAttrs={{ 'data-sv-sort': '1' }}
                ariaLabel={t('inbox.sort.label')}
                value={sort}
                onChange={setSort}
                options={SORT_BY_VALUES.map((s) => ({ value: s, label: t(`inbox.sort.${s}`) }))}
              />
            </label>
            <label className="sv-check">
              <input type="checkbox" data-sv-unread="1" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
              {t('inbox.unreadOnly')}
            </label>
          </div>
          <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="ghost" onClick={() => { resetForm(); setPanel('none'); }}>{t('common.cancel')}</button>
            <button type="button" className="ghost" data-sv-create="1" onClick={create}>{t('pluginsSettings.savedViews.create')}</button>
          </div>
        </div>
      ) : null}

      {panel === 'import' ? (
        <div className="sv-form" data-sv-import="1">
          <div className="sv-import">
            <textarea
              className="textarea"
              data-sv-import-text="1"
              spellCheck={false}
              placeholder={t('pluginsSettings.savedViews.importHint')}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <div className="btn-row">
              <button type="button" className="ghost" onClick={() => { setImportText(''); setError(''); setPanel('none'); }}>{t('common.cancel')}</button>
              <button type="button" className="ghost" data-sv-import-run="1" onClick={doImport}>{t('pluginsSettings.savedViews.import')}</button>
            </div>
          </div>
        </div>
      ) : null}

      {views.length ? (
        <div className="sv-list">
          {views.map((v) => (
            <div className="sv-item" key={v.id} data-saved-view={v.id}>
              <span className="sv-ic" aria-hidden="true"><ViewIcon name={v.icon} /></span>
              <div className="info">
                <b>{v.title}</b>
                <small>{filterSummary(v.filter) || t('common.all')} · {v.group} · {v.sort}</small>
              </div>
              <div className="btn-row">
                <button
                  type="button"
                  className="ghost sm"
                  data-sv-open={v.id}
                  onClick={() => actions.openView(customViewKey(v.id))}
                >
                  {t('views.openView')}
                </button>
                <button
                  type="button"
                  className="ghost sm danger"
                  data-sv-del={v.id}
                  title={`${t('pluginsSettings.savedViews.delete')} ${v.title}`}
                  onClick={() => {
                    removeView(v.id);
                    actions.setToast(t('pluginsSettings.savedViews.deleted'), 'info');
                  }}
                >
                  {t('pluginsSettings.savedViews.delete')}
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="xnote" data-sv-empty="1">{t('pluginsSettings.savedViews.empty')}</div>
      )}
    </div>
  );
}
