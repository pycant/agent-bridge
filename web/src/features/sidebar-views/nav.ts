/**
 * Navigation helpers for the expanded sidebar views (Projects / Candidates /
 * Agents): open a conversation's `mail:<conv>` tab inside the same editor
 * group that hosts the current view tab (falls back to the active group).
 */

import { actions, getAppState, mailKey, pickDefaultConv } from '../../core/appStore';
import type { Snapshot } from '../../api/types';

export function openMailInView(conv: string, viewKey: string): void {
  if (!conv) return;
  let gid: string | undefined;
  try {
    const st = getAppState();
    gid = st.groups.find((g) => g.tabs.includes(viewKey))?.id;
  } catch { /* ignore */ }
  actions.openView(mailKey(conv), gid ? { gid } : {});
}

/** Default conversation used for the "Open latest mail" style actions. */
export function defaultConversationOf(snapshot: Snapshot | null | undefined): string | null {
  return pickDefaultConv(snapshot);
}
