/**
 * Detail feature entry — registers the two dockable view patterns:
 *   - `edit:new` / `edit:<conv>` → EditView (new message, reply, revise)
 *   - `details:<conv>`           → DetailsView (meta, ACL, versions, actions)
 *
 * `registerDetailViews()` is idempotent: it skips a pattern that already
 * resolves (e.g. registered by an earlier call / HMR) and swallows the
 * "already registered" error from the registry.
 */

import './detail.css';
import { registerViewPattern, resolveView } from '../../core/registry';
import type { ViewEntry } from '../../core/registry';
import { convFromKey, shortConv } from '../../core/appStore';
import { t } from '../../i18n/i18n';
import { EditView } from './EditView';
import { DetailsView } from './DetailsView';

export { EditView } from './EditView';
export { DetailsView } from './DetailsView';
export * from './helpers';

/** Resolver for `edit:new` and `edit:<conv>` keys. */
export function editResolver(key: string): ViewEntry {
  const convId = convFromKey(key);
  const isNew = key === 'edit:new' || !convId;
  return {
    key,
    title: isNew ? t('edit.compose') : `Edit · ${shortConv(convId)}`,
    icon: 'edit',
    render: EditView,
    kind: 'builtin',
  };
}

/** Resolver for `details:<conv>` keys. */
export function detailsResolver(key: string): ViewEntry {
  const convId = convFromKey(key);
  return {
    key,
    title: convId ? `Details · ${shortConv(convId)}` : t('details.title'),
    icon: 'details',
    render: DetailsView,
    kind: 'builtin',
  };
}

const EDIT_PROBE = 'edit:__probe__';
const DETAILS_PROBE = 'details:__probe__';

/** Register `edit:` and `details:` view patterns (safe to call more than once). */
export function registerDetailViews(): void {
  if (!resolveView(EDIT_PROBE)) {
    try {
      registerViewPattern('edit:', editResolver);
    } catch {
      /* already registered */
    }
  }
  if (!resolveView(DETAILS_PROBE)) {
    try {
      registerViewPattern('details:', detailsResolver);
    } catch {
      /* already registered */
    }
  }
}
