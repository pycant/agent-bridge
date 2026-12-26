/**
 * Center feature entry — registers the dockable views owned by this module:
 *   - pattern `mail:` → `MailView` (Mail · <short conv>)
 *   - `graph`         → `GraphView`
 *   - `timeline`      → `TimelineView`
 *
 * `registerCenterViews()` is idempotent: existing registrations are detected with
 * `resolveView` and duplicate-registration errors are swallowed, so it can be called
 * from `src/views/index.ts` as well as from tests after `clearViewRegistry()`.
 */

import { convFromKey, shortConv } from '../../core/appStore';
import { registerView, registerViewPattern, resolveView } from '../../core/registry';
import { t } from '../../i18n/i18n';
import { parseCanvasScopeQuery } from './helpers';
import { MailView } from './MailView';
import { GraphView } from './GraphView';
import { TimelineView } from './TimelineView';
import './center.css';

export { MailView, GraphView, TimelineView };
export { centerText, CENTER_TEXT } from './text';
export * from './helpers';

/** Register the center views (Mail pattern, Graph, Timeline). Safe to call more than once. */
export function registerCenterViews(): void {
  if (!resolveView('mail:probe')) {
    try {
      registerViewPattern('mail:', (key) => {
        const conv = convFromKey(key);
        if (!conv) return null;
        return {
          key,
          title: t('tab.mail', { short: shortConv(conv) }),
          icon: 'mail',
          render: MailView,
          description: t('views.menu.mail.desc'),
          kind: 'builtin',
        };
      });
    } catch {
      /* pattern already registered */
    }
  }

  if (!resolveView('graph')) {
    try {
      registerView('graph', {
        key: 'graph',
        title: t('tab.graph'),
        icon: 'graph',
        render: GraphView,
        description: t('views.menu.graph.desc'),
        kind: 'builtin',
      });
    } catch {
      /* already registered */
    }
  }

  if (!resolveView('timeline')) {
    try {
      registerView('timeline', {
        key: 'timeline',
        title: t('tab.timeline'),
        icon: 'timeline',
        render: TimelineView,
        description: t('views.menu.timeline.desc'),
        kind: 'builtin',
      });
    } catch {
      /* already registered */
    }
  }

  // Scoped Graph / Timeline tabs (`graph:range=7d&project=...`, `timeline:...`) so
  // project / agent detail tabs can open a pre-filtered graph without mutating the main one.
  if (!resolveView('graph:range=7d')) {
    try {
      registerViewPattern('graph:', (key) => {
        const scope = parseCanvasScopeQuery(key.slice('graph:'.length));
        const tail = scope.project || scope.agent || '';
        return {
          key,
          title: tail ? `${t('tab.graph')} · ${tail}` : t('tab.graph'),
          icon: 'graph',
          render: GraphView,
          description: t('views.menu.graph.desc'),
          kind: 'builtin',
        };
      });
    } catch {
      /* already registered */
    }
  }
  if (!resolveView('timeline:range=7d')) {
    try {
      registerViewPattern('timeline:', (key) => {
        const scope = parseCanvasScopeQuery(key.slice('timeline:'.length));
        const tail = scope.project || scope.agent || '';
        return {
          key,
          title: tail ? `${t('tab.timeline')} · ${tail}` : t('tab.timeline'),
          icon: 'timeline',
          render: TimelineView,
          description: t('views.menu.timeline.desc'),
          kind: 'builtin',
        };
      });
    } catch {
      /* already registered */
    }
  }
}
