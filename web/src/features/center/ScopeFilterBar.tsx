/**
 * ScopeFilterBar — shared filter strip for Graph and Timeline:
 * time range (all / 24h / 3d / 7d / 30d), project dropdown, optional agent chip
 * (when opened from an Agent profile), result counter and reset button.
 */

import type { Locale } from '../../i18n/i18n';
import { useLocale } from '../../i18n/i18n';
import {
  TIME_RANGE_KEYS,
  isCanvasScopeActive,
  type CanvasScope,
  type TimeRangeKey,
} from './helpers';
import { centerText, type CenterTextKey } from './text';

const RANGE_LABEL_KEY: Record<TimeRangeKey, CenterTextKey> = {
  all: 'filter.rangeAll',
  '24h': 'filter.range24h',
  '3d': 'filter.range3d',
  '7d': 'filter.range7d',
  '30d': 'filter.range30d',
};

export function ScopeFilterBar(props: {
  prefix: 'graph' | 'timeline';
  scope: CanvasScope;
  projects: string[];
  totalCount: number;
  shownCount: number;
  onChange: (patch: Partial<CanvasScope>) => void;
  onReset: () => void;
}) {
  const { locale } = useLocale();
  const { prefix, scope, projects, totalCount, shownCount, onChange, onReset } = props;
  const active = isCanvasScopeActive(scope);
  const summary = active
    ? centerText(locale, 'filter.summaryActive', { shown: shownCount, total: totalCount })
    : centerText(locale, 'filter.summaryAll', { total: totalCount });
  // keep project selectable in dropdown even if only older filtered rows carry it
  const options = scope.project && !projects.includes(scope.project) ? [...projects, scope.project] : projects;

  return (
    <div className="canvas-filters" data-testid={`${prefix}-filters`}>
      <label className="cf-field" title={centerText(locale, 'filter.rangeLabel')}>
        <span className="cf-label">{centerText(locale, 'filter.rangeLabel')}</span>
        <select
          className="select cf-select"
          data-testid={`${prefix}-range-filter`}
          aria-label={centerText(locale, 'filter.rangeLabel')}
          value={scope.range}
          onChange={(e) => onChange({ range: e.target.value as TimeRangeKey })}
        >
          {TIME_RANGE_KEYS.map((k) => (
            <option key={k} value={k}>{centerText(locale, RANGE_LABEL_KEY[k])}</option>
          ))}
        </select>
      </label>

      <label className="cf-field" title={centerText(locale, 'filter.projectAll')}>
        <span className="cf-label">{localeLabelProject(locale)}</span>
        <select
          className="select cf-select"
          data-testid={`${prefix}-project-filter`}
          aria-label={localeLabelProject(locale)}
          value={scope.project}
          onChange={(e) => onChange({ project: e.target.value, branch: undefined, task: undefined })}
        >
          <option value="">{centerText(locale, 'filter.projectAll')}</option>
          {options.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </label>

      {scope.agent ? (
        <span className="cf-agent-chip" data-testid={`${prefix}-agent-chip`}>
          <span>{scope.agent}</span>
          <button
            type="button"
            className="cf-chip-x"
            aria-label={locale.startsWith('zh') ? '移除 Agent 筛选' : 'Clear agent filter'}
            onClick={() => onChange({ agent: undefined })}
          >
            ×
          </button>
        </span>
      ) : null}

      <span className={`cf-count${active ? ' active' : ''}`} data-testid={`${prefix}-filter-count`}>{summary}</span>
      {active ? (
        <button type="button" className="ghost cf-reset" data-testid={`${prefix}-filter-reset`} onClick={onReset}>
          {centerText(locale, 'filter.reset')}
        </button>
      ) : null}
    </div>
  );
}

function localeLabelProject(locale: Locale): string {
  return locale.startsWith('zh') ? '项目' : 'Project';
}
