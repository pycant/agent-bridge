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
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const [menu, setMenu] = useState<{ gid: string; mode: 'open' | 'split'; x: number; y: number } | null>(null);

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
                  <span className="spacer" />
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
