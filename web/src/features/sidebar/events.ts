/**
 * Window-level integration events owned by the app shell (workbench).
 * See web-workbench handshake: `bridge:open-settings` with `{section}` opens
 * the SettingsModal on that section (appearance|language|candidates|plugins|workspace|about).
 */

export const OPEN_SETTINGS_EVENT = 'bridge:open-settings';

export function openSettingsSection(section: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: { section } }));
  } catch { /* CustomEvent unavailable (very old env) */ }
}
