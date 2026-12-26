/**
 * Application shell (docs/gui/spec.md §6, mockup `.app` / `.topbar` /
 * `.workspace` / `.statusbar`):
 *
 *   TopBar (46px)
 *   workspace: ActivityBar (46px) · SidebarShell (304px default, resizable) · EditorGroups
 *   StatusBar (26px)
 *   overlays: ThemePopover, SettingsModal, ToastStack
 *
 * Boot: `actions.init()` (layout + snapshot + polling), plugin catalogue
 * (`refreshPlugins()`), `/api/health` (data dir / version for the topbar + about).
 * Keyboard: `/` focus search, Esc closes popovers, Ctrl/⌘+B toggles the sidebar,
 * `t` cycles built-in theme presets. Custom window events: `bridge:open-settings`
 * `{section}` (sidebar gear shortcuts) and `bridge:open-theme`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { HealthResponse } from '../api/types';
import { api } from '../api/client';
import { actions, getAppState, useAppStore } from '../core/appStore';
import { cyclePresetTheme } from '../core/theme';
import { refreshPlugins } from '../plugins/pluginsStore';
import { TopBar } from '../workbench/TopBar';
import { ActivityBar } from '../workbench/ActivityBar';
import { SidebarShell } from '../workbench/SidebarShell';
import { RightDock } from '../workbench/RightDock';
import { EditorGroups } from '../workbench/EditorGroups';
import { StatusBar } from '../workbench/StatusBar';
import { ThemePopover } from '../workbench/ThemePopover';
import { ToastStack } from '../workbench/ToastStack';
import { SettingsModal, isSettingsSection, type SettingsPanelId } from '../settings/ui/SettingsModal';
import '../workbench/workbench.css';

const TOAST_TIMEOUT_MS = 4000;

export function App() {
  const state = useAppStore();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [lastSection, setLastSection] = useState<SettingsPanelId>('appearance');
  const [themeOpen, setThemeOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  const themeOpenRef = useRef(themeOpen);
  themeOpenRef.current = themeOpen;

  /* ---- boot: store init (layout + snapshot), plugin catalogue, health ---- */
  useEffect(() => {
    if (!actions.isInitialized()) void actions.init();
    void refreshPlugins();
    let alive = true;
    api.health().then(
      (h) => { if (alive) setHealth(h); },
      () => { /* health is optional (data dir falls back to "local") */ },
    );
    return () => { alive = false; };
  }, []);

  /* ---- surface snapshot errors as toasts ---- */
  const uiError = state.ui.error;
  useEffect(() => {
    if (uiError) actions.setToast(uiError, 'error');
  }, [uiError]);

  /* ---- toast auto-clear after 4s ---- */
  const toast = state.ui.toast;
  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => {
      const cur = getAppState().ui.toast;
      if (cur && cur.id === toast.id) actions.clearToast();
    }, TOAST_TIMEOUT_MS);
    return () => window.clearTimeout(id);
  }, [toast]);

  /* ---- open/close overlays ---- */
  const openSettings = useCallback((section?: SettingsPanelId) => {
    if (section && isSettingsSection(section)) setLastSection(section);
    setThemeOpen(false);
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const toggleTheme = useCallback(() => setThemeOpen((v) => !v), []);
  const closeTheme = useCallback(() => setThemeOpen(false), []);
  const openThemeFromSettings = useCallback(() => {
    setSettingsOpen(false);
    setThemeOpen(true);
  }, []);

  /* ---- sidebar shortcuts may ask the shell to open Settings / Theme ---- */
  useEffect(() => {
    const onOpenSettings = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as unknown;
      const section = typeof detail === 'string'
        ? detail
        : detail && typeof detail === 'object'
          ? (detail as { section?: unknown }).section
          : undefined;
      if (typeof section === 'string' && isSettingsSection(section)) openSettings(section);
      else openSettings();
    };
    const onOpenTheme = () => {
      setSettingsOpen(false);
      setThemeOpen(true);
    };
    window.addEventListener('bridge:open-settings', onOpenSettings);
    window.addEventListener('bridge:open-theme', onOpenTheme);
    return () => {
      window.removeEventListener('bridge:open-settings', onOpenSettings);
      window.removeEventListener('bridge:open-theme', onOpenTheme);
    };
  }, [openSettings]);

  /* ---- global keyboard shortcuts ---- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && !e.shiftKey && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        actions.toggleSidebar();
        return;
      }
      if (e.key === 'Escape') {
        setThemeOpen(false);
        return;
      }
      if (mod || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target && target.tagName ? target.tagName.toLowerCase() : '';
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target && target.isContentEditable);
      if (typing) return;
      if (settingsOpenRef.current || themeOpenRef.current) return;
      if (e.key === '/') {
        e.preventDefault();
        const input = searchRef.current;
        if (input) {
          input.focus();
          input.select();
        }
        return;
      }
      if (e.key === 't' || e.key === 'T') {
        cyclePresetTheme();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app" data-bridge-app="1">
      <TopBar
        health={health}
        searchRef={searchRef}
        themeOpen={themeOpen}
        onToggleTheme={toggleTheme}
        onOpenSettings={() => openSettings()}
      />
      <main className="workspace">
        <ActivityBar onOpenSettings={() => openSettings()} />
        <SidebarShell />
        <EditorGroups />
        <RightDock />
      </main>
      <StatusBar health={health} />
      {themeOpen ? <ThemePopover onClose={closeTheme} /> : null}
      {settingsOpen ? (
        <SettingsModal
          initialSection={lastSection}
          onSectionChange={setLastSection}
          onClose={closeSettings}
          onOpenTheme={openThemeFromSettings}
          health={health}
        />
      ) : null}
      <ToastStack toast={toast} />
    </div>
  );
}

export default App;
