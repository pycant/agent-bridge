/**
 * Editor groups (docs/gui/spec.md §6) — VS Code-style workbench:
 *  - 1–3 groups side by side (`flex: size 1 0`), 6px resizers between adjacent groups
 *    (drag → `actions.resizeGroups`, double-click → `actions.equalizeGroups`);
 *  - each group = tab strip (scrolls horizontally; `+` opens the view menu,
 *    split tool opens it in "new group on the right" mode) + body rendering the active
 *    tab via `resolveView(key)` → `<entry.render viewKey={key} />` (lazily mounted on
 *    first activation, then kept mounted/hidden so state + plugin iframes survive tab
 *    switches); unregistered keys show a fallback card;
 *  - lone empty group → "No open tabs / Open a view in this group:" with buttons for
 *    every built-in view (+ plugin views + saved views);
 *  - HTML5 tab drag & drop: reorder in strip (insertion line), move into another group
 *    (body center), split onto a group's left/right 22% edge, or drop outside the
 *    workbench to detach into a new group (degrades to merge into the last group at 3).
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, MutableRefObject } from 'react';
import type { PluginInfo, SavedView } from '../api/types';
import {
  actions,
  describeTab,
  MIN_GROUP_PX,
  pickDefaultConv,
  useAppStore,
} from '../core/appStore';
import { BUILTIN_MENU_VIEWS, menuViewKey, resolveView, useViewRegistryVersion } from '../core/registry';
import { customViewKey, useSavedViews } from '../core/savedViews';
import { useLocale, type TranslateParams } from '../i18n/i18n';
import { usePlugins } from '../plugins/pluginsStore';
import { ViewIcon, UiIcon, isIconName } from './icons';
import { ViewMenu, type ViewMenuItem, type ViewMenuSection } from './ViewMenu';
import { useSettings } from '../settings/settingsStore';

type Translator = (key: string, params?: TranslateParams) => string;

/* ------------------------------------------------------------------ */
/* View menu contents                                                  */
/* ------------------------------------------------------------------ */

function buildMenuSections(conv: string | null, plugins: PluginInfo[], saved: SavedView[], t: Translator): ViewMenuSection[] {
  const core: ViewMenuItem[] = [];
  const expanded: ViewMenuItem[] = [];
  for (const v of BUILTIN_MENU_VIEWS) {
    const key = menuViewKey(v.key, conv);
    if (!key) continue;
    const item: ViewMenuItem = { key, title: t(v.titleKey), icon: v.icon, desc: t(v.descKey) };
    if (v.group === 'core') core.push(item);
    else expanded.push(item);
  }
  const sections: ViewMenuSection[] = [];
  if (core.length) sections.push({ label: t('views.group.builtin'), items: core });
  if (expanded.length) sections.push({ label: t('views.group.expanded'), items: expanded });

  const pluginItems: ViewMenuItem[] = [];
  for (const p of plugins) {
    if (!p.enabled || p.status !== 'ok') continue;
    for (const v of p.views ?? []) {
      if (!v || !v.key) continue;
      const key = v.id && v.id.startsWith('plugin:') ? v.id : `plugin:${p.id}:${v.key}`;
      pluginItems.push({
        key,
        title: v.title || p.name || v.key,
        icon: isIconName(v.icon) ? v.icon : 'plug',
        desc: v.description || p.name || p.id,
        tag: 'plugin',
      });
    }
  }
  if (pluginItems.length) sections.push({ label: t('views.group.plugins'), items: pluginItems });

  if (saved.length) {
    sections.push({
      label: t('views.group.saved'),
      items: saved.map((v) => ({
        key: customViewKey(v.id),
        title: v.title,
        icon: v.icon,
        desc: t('views.savedDesc', { group: v.group, sort: v.sort }),
        tag: 'saved' as const,
      })),
    });
  }
  return sections;
}

/* ------------------------------------------------------------------ */
/* Drag & drop types                                                   */
/* ------------------------------------------------------------------ */

interface DragState {
  key: string;
  fromGid: string;
  fromIndex: number;
}

type DropTarget =
  | { kind: 'new' }
  | { kind: 'tabs'; gid: string; index: number; lineX: number }
  | { kind: 'group'; gid: string; zone: 'left' | 'right' | 'center' };

function sameDrop(a: DropTarget | null, b: DropTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'new') return true;
  if (a.kind === 'tabs' && b.kind === 'tabs') return a.gid === b.gid && a.index === b.index && a.lineX === b.lineX;
  if (a.kind === 'group' && b.kind === 'group') return a.gid === b.gid && a.zone === b.zone;
  return false;
}

/* ------------------------------------------------------------------ */


/** Sleek 3px custom line indicator under the tab strip (native scrollbar hidden for clean look). */
function TabRail({ gid, getScroller }: { gid: string; getScroller: () => HTMLElement | null }) {
  const [metric, setMetric] = useState<{ pct: number; leftPct: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    let scroller: HTMLElement | null = null;
    const update = () => {
      if (!scroller) return;
      const max = scroller.scrollWidth - scroller.clientWidth;
      if (max <= 2 || scroller.clientWidth <= 0) { setMetric(null); return; }
      const pct = Math.max(8, Math.min(100, (scroller.clientWidth / scroller.scrollWidth) * 100));
      const pos = Math.max(0, Math.min(1, scroller.scrollLeft / max));
      setMetric({ pct, leftPct: pos * (100 - pct) });
    };
    let cleanupRo: (() => void) | null = null;
    const bind = () => {
      scroller = getScroller();
      if (!scroller) return;
      update();
      scroller.addEventListener('scroll', update, { passive: true });
      window.addEventListener('resize', update);
      const roList: Array<{ disconnect: () => void }> = [];
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(update);
        ro.observe(scroller);
        roList.push(ro);
      }
      if (typeof MutationObserver !== 'undefined') {
        const mo = new MutationObserver(update);
        mo.observe(scroller, { childList: true, subtree: true, characterData: true });
        roList.push(mo);
      }
      cleanupRo = () => { for (const r of roList) r.disconnect(); };
    };
    const timer = setTimeout(bind, 0);
    return () => {
      clearTimeout(timer);
      if (scroller) scroller.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      if (cleanupRo) cleanupRo();
    };
  }, [gid, getScroller]);

  if (!metric) return null;

  const onThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const scroller = getScroller();
    if (!scroller) return;
    const track = e.currentTarget.parentElement as HTMLElement | null;
    const trackW = track ? track.clientWidth : 0;
    const thumbW = e.currentTarget.getBoundingClientRect().width;
    if (trackW <= 0 || thumbW <= 0) return;
    const startX = e.clientX;
    const startLeft = scroller.scrollLeft;
    const maxScroll = scroller.scrollWidth - scroller.clientWidth;
    const maxThumbMove = Math.max(1, trackW - thumbW);
    const ratio = maxThumbMove > 0 ? maxScroll / maxThumbMove : 1;
    setDragging(true);
    const onMove = (ev: PointerEvent) => {
      scroller!.scrollLeft = Math.max(0, Math.min(maxScroll, startLeft + (ev.clientX - startX) * ratio));
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.tab-rail-thumb')) return;
    const scroller = getScroller();
    const track = e.currentTarget;
    if (!scroller || !track || track.clientWidth <= 0) return;
    const rect = track.getBoundingClientRect();
    const rel = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const max = scroller.scrollWidth - scroller.clientWidth;
    scroller.scrollLeft = rel * max;
  };

  return (
    <div className="tab-rail" data-testid={`tab-rail-${gid}`} title="标签滚动条（可拖动或点击跳转）" onClick={onTrackClick}>
      <div
        className={`tab-rail-thumb${dragging ? ' dragging' : ''}`}
        data-testid={`tab-rail-thumb-${gid}`}
        style={{ width: `${metric.pct}%`, left: `${metric.leftPct}%` }}
        onPointerDown={onThumbPointerDown}
      />
    </div>
  );
}

/* EditorGroups                                                        */
/* ------------------------------------------------------------------ */

export function EditorGroups() {
  const state = useAppStore();
  const { t: rawT } = useLocale();
  const t = rawT as unknown as Translator;
  useViewRegistryVersion();
  const pluginsState = usePlugins();
  const savedViews = useSavedViews();
  const { groups, activeGid, snapshot } = state;

  const conv = useMemo(() => pickDefaultConv(snapshot), [snapshot]);
  const menuSections = useMemo(
    () => buildMenuSections(conv, pluginsState.plugins, savedViews, t),
    [conv, pluginsState.plugins, savedViews, t],
  );
  const allItems = useMemo(() => menuSections.flatMap((s) => s.items), [menuSections]);

  /* ---- refs mirrored from the latest render (drag handlers read them) ---- */
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const activeGidRef = useRef(activeGid);
  activeGidRef.current = activeGid;
  const workbenchRef = useRef<HTMLElement | null>(null);
  const groupEls = useRef(new Map<string, HTMLDivElement>());
  const dragRef = useRef<DragState | null>(null);
  const dropRef = useRef<DropTarget | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  const [dragKey, setDragKey] = useState<string | null>(null);
  const settings = useSettings();
  const [overflowMap, setOverflowMap] = useState<Record<string, boolean>>({});
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const [menu, setMenu] = useState<{ gid: string; mode: 'open' | 'split'; x: number; y: number } | null>(null);
  const [tabListMenu, setTabListMenu] = useState<{ gid: string; x: number; y: number } | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);

  /* ---- lazily-mounted tab views: first activation mounts, then keep mounted ---- */
  const [mounted, setMounted] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setMounted((prev) => {
      const existing = new Set<string>();
      const next = new Set<string>();
      let changed = false;
      for (const g of groups) {
        for (const k of g.tabs) {
          existing.add(k);
          if (prev.has(k)) next.add(k);
        }
        if (g.active && !next.has(g.active)) next.add(g.active);
      }
      for (const k of prev) {
        if (!existing.has(k)) { changed = true; break; }
      }
      if (!changed) {
        if (next.size !== prev.size) changed = true;
        else {
          for (const k of next) {
            if (!prev.has(k)) { changed = true; break; }
          }
        }
      }
      return changed ? next : prev;
    });
  }, [groups]);

  /* ---- drop target state (updated from window-level drag handlers) ---- */
  const updateDrop = useCallback((next: DropTarget | null) => {
    if (sameDrop(dropRef.current, next)) return;
    dropRef.current = next;
    setDrop(next);
  }, []);

  const computeDrop = useCallback((ev: DragEvent): DropTarget => {
    const wb = workbenchRef.current;
    const target = ev.target as Element | null;
    const gEl = target && typeof target.closest === 'function' ? (target.closest('.editor-group') as HTMLElement | null) : null;
    if (!wb || !gEl || !wb.contains(gEl)) return { kind: 'new' };
    const gid = gEl.getAttribute('data-gid') || '';
    if (!gid) return { kind: 'new' };
    const rect = gEl.getBoundingClientRect();
    const strip = gEl.querySelector('.tabstrip') as HTMLElement | null;
    const srect = strip ? strip.getBoundingClientRect() : null;
    if (strip && srect && ev.clientY <= srect.bottom + 2) {
      const scroller = (strip.querySelector('.tabs-scroll') as HTMLElement | null) ?? strip;
      const tabEls = Array.from(scroller.querySelectorAll<HTMLElement>('.vtab'));
      const sr = scroller.getBoundingClientRect();
      const cx = ev.clientX - sr.left + scroller.scrollLeft;
      let idx = 0;
      for (let i = 0; i < tabEls.length; i += 1) {
        const el = tabEls[i];
        if (cx > el.offsetLeft + el.offsetWidth / 2) idx = i + 1;
      }
      let lineX: number;
      if (idx < tabEls.length) lineX = tabEls[idx].offsetLeft;
      else if (tabEls.length) {
        const last = tabEls[tabEls.length - 1];
        lineX = last.offsetLeft + last.offsetWidth;
      } else lineX = 8;
      return { kind: 'tabs', gid, index: idx, lineX };
    }
    const x = ev.clientX - rect.left;
    const canSplit = groupsRef.current.length < 3 && rect.width > 0;
    if (canSplit && x < rect.width * 0.22) return { kind: 'group', gid, zone: 'left' };
    if (canSplit && x > rect.width * 0.78) return { kind: 'group', gid, zone: 'right' };
    return { kind: 'group', gid, zone: 'center' };
  }, []);

  const clearDrag = useCallback(() => {
    const cleanup = cleanupDragRef.current;
    cleanupDragRef.current = null;
    if (cleanup) cleanup();
    dragRef.current = null;
    dropRef.current = null;
    setDragKey(null);
    setDrop(null);
  }, []);

  useEffect(() => () => {
    cleanupDragRef.current?.();
    cleanupDragRef.current = null;
  }, []);

  const performDrop = useCallback((drag: DragState, target: DropTarget) => {
    const curGroups = groupsRef.current;
    const { key, fromGid, fromIndex } = drag;

    if (target.kind === 'new') {
      if (curGroups.length >= 3) {
        // degrade: merge into the last group (no-op when already there)
        const last = curGroups[curGroups.length - 1];
        if (!last || last.id === fromGid) return;
        actions.moveTab(key, fromGid, last.id);
        return;
      }
      actions.detachTab(key, fromGid);
      return;
    }

    if (target.kind === 'tabs') {
      if (target.gid === fromGid) {
        const src = curGroups.find((g) => g.id === fromGid);
        if (!src) return;
        let idx = target.index;
        if (fromIndex < idx) idx -= 1;
        const clamped = Math.max(0, Math.min(src.tabs.length - 1, idx));
        if (clamped === fromIndex) return;
        actions.reorderTab(fromGid, key, clamped);
        return;
      }
      actions.moveTab(key, fromGid, target.gid, target.index);
      return;
    }

    if (target.zone === 'center') {
      if (target.gid === fromGid) {
        const src = curGroups.find((g) => g.id === fromGid);
        if (!src) return;
        const lastIdx = src.tabs.length - 1;
        if (fromIndex === lastIdx) return;
        actions.reorderTab(fromGid, key, lastIdx);
        return;
      }
      actions.moveTab(key, fromGid, target.gid);
      return;
    }

    // left / right edge → split (degrades to merge at 3 groups)
    if (curGroups.length >= 3) {
      if (target.gid === fromGid) return;
      actions.moveTab(key, fromGid, target.gid);
      return;
    }
    actions.splitTabWith(key, fromGid, target.gid, target.zone);
  }, []);

  const onTabDragStart = (e: ReactDragEvent<HTMLButtonElement>, gid: string, key: string, index: number) => {
    dragRef.current = { key, fromGid: gid, fromIndex: index };
    setDragKey(key);
    updateDrop(null);
    try {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', key);
    } catch { /* jsdom / older browsers */ }

    const onOver = (ev: DragEvent) => {
      if (!dragRef.current) return;
      const wb = workbenchRef.current;
      const target = (ev.target as Node | null) ?? null;
      const inside = !!(wb && target && (target === wb || wb.contains(target)));
      if (!inside) {
        // allow dropping outside the workbench → detach into a new group
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        updateDrop({ kind: 'new' });
        return;
      }
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      updateDrop(computeDrop(ev));
    };
    const onDropEv = (ev: DragEvent) => {
      if (!dragRef.current) return;
      ev.preventDefault();
      const target = dropRef.current ?? computeDrop(ev);
      const drag = dragRef.current;
      clearDrag();
      performDrop(drag, target);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') clearDrag();
    };
    cleanupDragRef.current?.();
    cleanupDragRef.current = () => {
      document.removeEventListener('dragover', onOver);
      document.removeEventListener('drop', onDropEv);
      document.removeEventListener('keydown', onKey, true);
    };
    document.addEventListener('dragover', onOver);
    document.addEventListener('drop', onDropEv);
    document.addEventListener('keydown', onKey, true);
  };

  const toggleMenu = (btn: HTMLElement, gid: string, mode: 'open' | 'split') => {
    setMenu((cur) => {
      if (cur && cur.gid === gid && cur.mode === mode) return null;
      const r = btn.getBoundingClientRect();
      const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
      const x = Math.min(r.left, Math.max(6, vw - 240));
      const y = r.bottom + 4;
      return { gid, mode, x, y };
    });
  };


  // Track horizontal overflow per editor group's tab strip (ResizeObserver + MutationObserver + scroll).
  useEffect(() => {
    const scrollerCleanups: Array<() => void> = [];
    const roList: Array<{ disconnect: () => void }> = [];
    const compute = () => {
      const next: Record<string, boolean> = {};
      for (const [gid, el] of groupEls.current.entries()) {
        const sc = el.querySelector('.tabs-scroll') as HTMLElement | null;
        if (sc) next[gid] = sc.clientWidth > 0 && sc.scrollWidth > sc.clientWidth + 2;
      }
      setOverflowMap((prev) => {
        const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
        for (const k of keys) if ((prev[k] || false) !== (next[k] || false)) return next;
        return prev;
      });
    };
    const bindAll = () => {
      for (const el of groupEls.current.values()) {
        const sc = el.querySelector('.tabs-scroll') as HTMLElement | null;
        if (!sc) continue;
        sc.addEventListener('scroll', compute, { passive: true });
        scrollerCleanups.push(() => sc.removeEventListener('scroll', compute));
        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(compute);
          ro.observe(sc);
          if (sc.parentElement) ro.observe(sc.parentElement);
          roList.push(ro);
        }
        if (typeof MutationObserver !== 'undefined') {
          const mo = new MutationObserver(compute);
          mo.observe(sc, { childList: true, subtree: true, characterData: true });
          roList.push(mo);
        }
      }
      compute();
    };
    const timer = setTimeout(bindAll, 0);
    window.addEventListener('resize', compute);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', compute);
      for (const fn of scrollerCleanups) fn();
      for (const r of roList) r.disconnect();
    };
  }, [groups]);

  // Mouse wheel over tab strip scrolls horizontally (visible thin scrollbar also enabled via CSS).
  useEffect(() => {
    const wb = workbenchRef.current;
    if (!wb) return undefined;
    const onWheel = (ev: WheelEvent) => {
      const target = ev.target as HTMLElement | null;
      const scroller = target && typeof target.closest === 'function'
        ? (target.closest('.tabs-scroll') as HTMLElement | null)
        : null;
      if (!scroller || !wb.contains(scroller)) return;
      if (scroller.scrollWidth <= scroller.clientWidth) return;
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      ev.preventDefault();
      scroller.scrollLeft += ev.deltaY;
    };
    wb.addEventListener('wheel', onWheel, { passive: false });
    return () => wb.removeEventListener('wheel', onWheel);
  }, []);

  // Keep active tab visible horizontally without scrolling the page vertically.
  useEffect(() => {
    for (const g of groups) {
      if (!g.active) continue;
      const groupEl = groupEls.current.get(g.id);
      if (!groupEl) continue;
      const scroller = groupEl.querySelector('.tabs-scroll') as HTMLElement | null;
      if (!scroller) continue;
      const activeTab = Array.from(scroller.querySelectorAll<HTMLElement>('.vtab'))
        .find((el) => el.getAttribute('data-key') === g.active);
      if (!activeTab) continue;
      const sr = scroller.getBoundingClientRect();
      const tr = activeTab.getBoundingClientRect();
      if (sr.width <= 0) continue;
      if (tr.left < sr.left) scroller.scrollLeft -= (sr.left - tr.left) + 8;
      else if (tr.right > sr.right) scroller.scrollLeft += (tr.right - sr.right) + 8;
    }
  }, [groups]);

  // Close tab-list dropdown on outside mousedown / Escape
  useEffect(() => {
    if (!tabListMenu) return undefined;
    const onDown = (ev: MouseEvent) => {
      const t = ev.target as Node | null;
      if (tabListRef.current && t && tabListRef.current.contains(t)) return;
      const btn = (t && t instanceof Element) ? t.closest('[data-tablist-btn]') : null;
      if (btn) return;
      setTabListMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setTabListMenu(null); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabListMenu]);

  return (
    <section className="workbench" ref={workbenchRef} data-bridge-workbench="1">
      <div className="groups">
        {groups.map((g, gi) => {
          const isTabDrop = drop?.kind === 'tabs' && drop.gid === g.id;
          const zone = drop?.kind === 'group' && drop.gid === g.id ? drop.zone : null;
          const cls = `editor-group${zone ? ` drag-${zone}` : ''}${g.id === activeGid ? ' active' : ''}`;
          return (
            <Fragment key={g.id}>
              <div
                className={cls}
                data-gid={g.id}
                style={{ flex: `${g.size > 0 ? g.size : 1} 1 0` }}
                ref={(el) => {
                  if (el) groupEls.current.set(g.id, el);
                  else groupEls.current.delete(g.id);
                }}
                onClick={() => {
                  if (activeGidRef.current !== g.id) actions.setActiveGid(g.id);
                }}
              >
                <div className="tabstrip" data-gid={g.id}>
                  <div className="tabs-wrap">
                  <div className="tabs-scroll">
                    {g.tabs.map((key, idx) => {
                      const info = describeTab(key, snapshot);
                      const priority = state.priorityTabs.includes(key);
                      const convSubj = key.startsWith('mail:') ? snapshot?.conversations.find((c) => c.conv === key.slice(5))?.subject : undefined;
                      const title = convSubj ? `${convSubj} · ${key.slice(-4)}${priority ? ` — ${t('views.tabPriorityTip')}` : ''} — ${t('views.tabDragTip')}` : `${info.title}${priority ? ` — ${t('views.tabPriorityTip')}` : ''} — ${t('views.tabDragTip')}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          className={`vtab${key === g.active ? ' on' : ''}${priority ? ' priority' : ''}${dragKey === key ? ' dragging' : ''}`}
                          data-key={key}
                          data-gid={g.id}
                          draggable
                          title={title}
                          onDragStart={(e) => onTabDragStart(e, g.id, key, idx)}
                          onDragEnd={clearDrag}
                          onClick={(e) => {
                            e.stopPropagation();
                            if ((e.target as HTMLElement).closest('.x')) {
                              actions.closeTab(g.id, key);
                              return;
                            }
                            if (key === g.active && activeGidRef.current === g.id) return;
                            actions.activateTab(g.id, key);
                          }}
                        >
                          <span className="ti"><ViewIcon name={info.icon} /></span>
                          <span className="tx">{info.title}</span>
                          <span className="x" role="button" aria-label={t('views.tabClose')} title={t('views.tabClose')}>×</span>
                        </button>
                      );
                    })}
                    {isTabDrop && drop && drop.kind === 'tabs' ? (
                      <span className="tab-line" style={{ display: 'block', left: drop.lineX }} />
                    ) : null}
                  </div>
                  <TabRail gid={g.id} getScroller={() => groupEls.current.get(g.id)?.querySelector('.tabs-scroll') || null} />
                  </div>
                  <span className="spacer" />
                  {g.tabs.length > 0 && settings.appearance.tabOverflowButton && overflowMap[g.id] ? (
                    <>
                    <button
                      type="button"
                      className={`tablist-btn${tabListMenu?.gid === g.id ? ' on' : ''}`}
                      data-tablist-btn="1"
                      data-gid={g.id}
                      data-testid={`tablist-btn-${g.id}`}
                      title="全部标签列表（点击切换 / 关闭）"
                      aria-label="全部标签列表"
                      onClick={(e) => {
                        e.stopPropagation();
                        const r = e.currentTarget.getBoundingClientRect();
                        setTabListMenu((cur) => cur && cur.gid === g.id
                          ? null
                          : { gid: g.id, x: Math.max(8, Math.min(r.left - 200, window.innerWidth - 292)), y: r.bottom + 4 });
                      }}
                    >
                      » <span className="tablist-count">{g.tabs.length}</span>
                    </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="add"
                    data-gid={g.id}
                    data-view-menu-anchor="1"
                    title={t('views.tabMenu')}
                    aria-label={t('views.tabMenu')}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleMenu(e.currentTarget, g.id, 'open');
                    }}
                  >
                    <UiIcon name="plus" />
                  </button>
                  <button
                    type="button"
                    className="tool"
                    data-gid={g.id}
                    data-view-menu-anchor="1"
                    title={t('views.split')}
                    aria-label={t('views.split')}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleMenu(e.currentTarget, g.id, 'split');
                    }}
                  >
                    <UiIcon name="split" />
                  </button>
                </div>
                <div className="group-body" data-gid={g.id}>
                  {g.tabs.length === 0 ? (
                    <EmptyGroup items={allItems} t={t} onOpen={(key) => actions.openView(key, { gid: g.id })} />
                  ) : null}
                  {g.tabs.map((key) => {
                    if (key !== g.active && !mounted.has(key)) return null;
                    return (
                      <div key={key} className={`pane-view${key === g.active ? ' on' : ''}`} data-key={key}>
                        <TabView viewKey={key} />
                      </div>
                    );
                  })}
                </div>
                <div className="drop-overlay" />
              </div>
              {gi < groups.length - 1 ? (
                <GroupResizer leftId={g.id} rightId={groups[gi + 1].id} groupEls={groupEls} />
              ) : null}
            </Fragment>
          );
        })}
      </div>

      <div className="new-group-hint" hidden={!(drop && drop.kind === 'new')}>{t('views.newGroupHint')}</div>

      {menu ? (
        <ViewMenu
          x={menu.x}
          y={menu.y}
          mode={menu.mode}
          sections={menuSections}
          onPick={(key) => {
            const m = menu;
            setMenu(null);
            actions.openView(key, { gid: m.gid, split: m.mode === 'split' });
          }}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {tabListMenu ? (() => {
        const tg = groups.find((g) => g.id === tabListMenu.gid);
        if (!tg) return null;
        return (
          <div
            ref={tabListRef}
            className="activity-ctx-menu"
            data-testid={`tablist-menu-${tg.id}`}
            style={{ left: tabListMenu.x, top: tabListMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            {tg.tabs.map((key) => {
              const info = describeTab(key, snapshot);
              return (
                <div
                  key={key}
                  className={`activity-ctx-item${key === tg.active ? ' on' : ''}`}
                  role="button"
                  tabIndex={0}
                  data-key={key}
                  data-testid="tablist-item"
                  onClick={() => { actions.activateTab(tg.id, key); setTabListMenu(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { actions.activateTab(tg.id, key); setTabListMenu(null); } }}
                >
                  <span className="act-icon"><ViewIcon name={info.icon} /></span>
                  <span className="act-label">{info.title}</span>
                  <span
                    className="activity-ctx-close"
                    role="button"
                    aria-label={t('views.tabClose')}
                    onClick={(e) => { e.stopPropagation(); actions.closeTab(tg.id, key); }}
                  >×</span>
                </div>
              );
            })}
          </div>
        );
      })() : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Tab content wrapper                                                 */
/* ------------------------------------------------------------------ */

function TabView({ viewKey }: { viewKey: string }) {
  const { t } = useLocale();
  const entry = resolveView(viewKey);
  if (!entry) {
    return (
      <div className="pane-pad">
        <div className="banner warn pane-fallback">
          <div className="grow">
            <b>{t('views.notRegistered')}</b>
            <div className="tiny mono" style={{ marginTop: 3 }}>{viewKey}</div>
            <div className="tiny" style={{ marginTop: 3 }}>{t('views.notRegisteredHint')}</div>
          </div>
        </div>
      </div>
    );
  }
  const Comp = entry.render;
  return <Comp viewKey={viewKey} />;
}

/* ------------------------------------------------------------------ */
/* Empty group (sole group with no tabs)                               */
/* ------------------------------------------------------------------ */

function EmptyGroup({ items, onOpen, t }: { items: ViewMenuItem[]; onOpen: (key: string) => void; t: Translator }) {
  return (
    <div className="empty-group">
      <div className="eg-title">{t('views.noTabs')}</div>
      <p className="eg-sub">{t('views.openAView')}</p>
      <div className="eg-actions">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className="ghost eg-open"
            data-key={item.key}
            title={item.desc || item.title}
            onClick={(e) => {
              e.stopPropagation();
              onOpen(item.key);
            }}
          >
            {item.title}
            {item.tag === 'plugin' ? <span className="tagv">{t('views.pluginTag')}</span> : null}
          </button>
        ))}
      </div>
      <div className="tip">{t('views.emptyTip')}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Group resizer (drag → resizeGroups, double-click → equalizeGroups)   */
/* ------------------------------------------------------------------ */

function GroupResizer({ leftId, rightId, groupEls }: { leftId: string; rightId: string; groupEls: MutableRefObject<Map<string, HTMLDivElement>> }) {
  const { t } = useLocale();
  const [drag, setDrag] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  const onDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const lEl = groupEls.current.get(leftId);
    const rEl = groupEls.current.get(rightId);
    if (!lEl || !rEl) return;
    const lW = lEl.getBoundingClientRect().width;
    const rW = rEl.getBoundingClientRect().width;
    const total = lW + rW;
    if (!(total > MIN_GROUP_PX * 2)) return;
    const startX = e.clientX;
    cleanupRef.current?.();
    setDrag(true);
    document.body.classList.add('resizing');

    function move(ev: MouseEvent) {
      const dx = ev.clientX - startX;
      const left = Math.min(total - MIN_GROUP_PX, Math.max(MIN_GROUP_PX, lW + dx));
      actions.resizeGroups(leftId, rightId, left, total);
    }
    function cleanup() {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
    }
    function up() {
      cleanup();
      cleanupRef.current = null;
      setDrag(false);
    }
    cleanupRef.current = cleanup;
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  };

  return (
    <div
      className={`group-resizer${drag ? ' drag' : ''}`}
      data-left={leftId}
      data-right={rightId}
      role="separator"
      aria-orientation="vertical"
      title={t('views.resizerTitle')}
      onMouseDown={onDown}
      onDoubleClick={(e) => {
        e.stopPropagation();
        actions.equalizeGroups(leftId, rightId);
      }}
    />
  );
}
