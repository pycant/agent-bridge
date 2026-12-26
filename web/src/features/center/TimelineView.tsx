/**
 * TimelineView — swimlane timeline of version events (`timeline` and `timeline:<query>` tabs).
 *
 * - Spacing modes: `even` (default — points placed at equal intervals in global
 *   chronological order so bursts never collapse into one column) or `time`
 *   (linear real-time ratio). Toggle with the Spacing button.
 * - Shared scope filter bar: rolling time window + project dropdown + optional agent chip.
 * - Drawing-app navigation: wheel zoom (Shift+wheel = horizontal stretch), left-drag
 *   on blank canvas to pan, zoom +/- buttons, `Fit width` resets, and `Latest`
 *   zooms onto the newest event.
 * - Clicking a point opens its conversation beside via `actions.openMailBeside`.
 */

import { useMemo, useState, type KeyboardEvent } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { useLocale } from '../../i18n/i18n';
import { ScopeFilterBar } from './ScopeFilterBar';
import { centerText, type CenterTextKey } from './text';
import {
  DEFAULT_CANVAS_SCOPE,
  TL_BOTTOM,
  TL_HEIGHT,
  TL_LEFT,
  TL_RIGHT,
  TL_TICK_TOP,
  TL_WIDTH,
  buildTimelineData,
  formatClock,
  kindColor,
  listProjectNames,
  scopeFromCanvasViewKey,
  scopeSnapshot,
  type CanvasScope,
  type TimelineEvent,
  type TimelineSpacing,
} from './helpers';
import { useSvgPanZoom } from './useSvgPanZoom';

const LATEST_ZOOM = 1.8;

const LEGEND_KINDS: { kind: string; key: CenterTextKey }[] = [
  { kind: 'task', key: 'timeline.kindTask' },
  { kind: 'report', key: 'timeline.kindReport' },
  { kind: 'question', key: 'timeline.kindQuestion' },
  { kind: 'decision_request', key: 'timeline.kindDecision' },
  { kind: 'info', key: 'timeline.kindInfo' },
];

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function TimelineView({ viewKey }: ViewProps) {
  const state = useAppStore();
  const snapshot = state.snapshot;
  const { locale } = useLocale();

  const initialScope = useMemo(() => scopeFromCanvasViewKey(viewKey, 'timeline'), [viewKey]);
  const [scope, setScope] = useState<CanvasScope>(initialScope);
  const [spacing, setSpacing] = useState<TimelineSpacing>('even');
  const [selected, setSelected] = useState<string | null>(null);

  const pz = useSvgPanZoom({
    baseWidth: TL_WIDTH,
    baseHeight: TL_HEIGHT,
    minZoom: 0.15,
    maxZoom: 60,
    horizontalWheel: true,
  });

  const filteredSnap = useMemo(() => scopeSnapshot(snapshot, scope), [snapshot, scope]);
  const data = useMemo(() => buildTimelineData(filteredSnap, { spacing }), [filteredSnap, spacing]);

  const latest = useMemo(() => {
    let best: TimelineEvent | null = null;
    for (const ev of data.events) {
      if (
        !best ||
        ev.tsMs > best.tsMs ||
        (ev.tsMs === best.tsMs && (ev.ver > best.ver || (ev.ver === best.ver && ev.conv > best.conv)))
      ) {
        best = ev;
      }
    }
    return best;
  }, [data.events]);

  const viewBox = pz.viewBox;

  const onPoint = (ev: TimelineEvent) => {
    setSelected(ev.id);
    actions.openMailBeside(viewKey, ev.conv);
  };
  const onPointKey = (e: KeyboardEvent<SVGGElement>, ev: TimelineEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPoint(ev);
    }
  };
  const fitWidth = () => {
    pz.resetView();
  };
  const focusLatest = () => {
    if (!latest) return;
    setSelected(latest.id);
    pz.focusOn(latest.x, latest.y, LATEST_ZOOM);
  };
  const updateScope = (patch: Partial<CanvasScope>) => {
    setScope((prev) => {
      const next: CanvasScope = { ...prev, ...patch };
      if (!next.branch) delete next.branch;
      if (!next.task || !next.branch) delete next.task;
      if (patch.agent === undefined) delete next.agent;
      return next;
    });
  };

  const laneRole = (role: string, human: boolean): string =>
    human ? centerText(locale, 'timeline.roleHuman') : role;
  const laneRight = Math.max(TL_RIGHT, data.contentRight);
  const projects = useMemo(() => listProjectNames(snapshot?.conversations), [snapshot]);
  const convTotal = snapshot?.conversations.length ?? 0;
  const convShown = filteredSnap?.conversations.length ?? 0;

  return (
    <div className="center-view canvas-view timeline-view" data-testid="timeline-view">
      <div className="view-head">
        <div className="view-head-text">
          <h2>{centerText(locale, 'timeline.title')}</h2>
          <p>{centerText(locale, 'timeline.subtitle')}</p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button
            type="button"
            className={`ghost${spacing === 'even' ? ' on' : ''}`}
            data-testid="timeline-spacing-toggle"
            aria-pressed={spacing === 'even'}
            onClick={() => setSpacing((s) => (s === 'even' ? 'time' : 'even'))}
          >
            {spacing === 'even' ? centerText(locale, 'timeline.spacingEven') : centerText(locale, 'timeline.spacingTime')}
          </button>
          <button
            type="button"
            className={`ghost${pz.isDefaultView ? ' on' : ''}`}
            data-testid="timeline-fit"
            disabled={pz.isDefaultView}
            onClick={fitWidth}
          >
            {centerText(locale, 'timeline.fitWidth')}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="timeline-latest"
            disabled={!latest}
            onClick={focusLatest}
          >
            {centerText(locale, 'timeline.latest')}
          </button>
          <div className="zoom-tools">
            <button type="button" className="ghost zoom-btn" data-testid="timeline-zoom-out" aria-label={centerText(locale, 'filter.zoomOut')} onClick={() => pz.zoomBy(1 / 1.25)}>−</button>
            <span className="zoom-pct" data-testid="timeline-zoom-pct">{Math.round(pz.zoom * 100)}%</span>
            <button type="button" className="ghost zoom-btn" data-testid="timeline-zoom-in" aria-label={centerText(locale, 'filter.zoomIn')} onClick={() => pz.zoomBy(1.25)}>+</button>
          </div>
        </div>
      </div>

      <ScopeFilterBar
        prefix="timeline"
        scope={scope}
        projects={projects}
        totalCount={convTotal}
        shownCount={convShown}
        onChange={updateScope}
        onReset={() => setScope({ ...DEFAULT_CANVAS_SCOPE })}
      />

      {!snapshot ? (
        <div className="center-empty" data-testid="timeline-empty">
          <p>{centerText(locale, 'timeline.loading')}</p>
        </div>
      ) : data.empty ? (
        <div className="center-empty" data-testid="timeline-empty">
          <h3>{centerText(locale, 'timeline.emptyTitle')}</h3>
          <p>{centerText(locale, 'timeline.emptyBody')}</p>
        </div>
      ) : (
        <div className="canvas" data-testid="timeline-canvas">
          <svg
            ref={pz.svgRef}
            viewBox={viewBox}
            data-viewbox={viewBox}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            tabIndex={0}
            className={`panzoom-svg${pz.panning ? ' panning' : ''}`}
            aria-label={centerText(locale, 'timeline.aria')}
            onMouseDown={pz.onMouseDown}
          >
            <rect x={-4000} y={-1000} width={12000} height={3000} fill="transparent" />

            {/* vertical time ticks */}
            <g stroke="var(--border)" strokeWidth="1" strokeDasharray="2 6" aria-hidden="true">
              {data.ticks.map((tk, i) => (
                <line key={`tick-${tk.x}-${i}`} x1={tk.x} y1={TL_TICK_TOP} x2={tk.x} y2={TL_BOTTOM} />
              ))}
            </g>
            <g fontFamily="var(--font-mono)" fontSize="10" fill="var(--faint)" textAnchor="middle" aria-hidden="true">
              {data.ticks.map((tk, i) => (
                <text key={`tick-label-${tk.x}-${i}`} x={tk.x} y={TL_TICK_TOP - 14}>
                  {tk.label}
                </text>
              ))}
            </g>

            {/* lane lines */}
            <g stroke="var(--border)" strokeWidth="1.2" aria-hidden="true">
              {data.lanes.map((lane) => (
                <line key={`lane-line-${lane.id}`} x1={TL_LEFT - 6} y1={lane.y} x2={laneRight} y2={lane.y} />
              ))}
            </g>

            {/* lane labels */}
            <g>
              {data.lanes.map((lane) => (
                <g key={`lane-${lane.id}`} data-testid={`timeline-lane-${lane.id}`}>
                  <text className="tl-lane-name" x="14" y={Math.round((lane.y - 3) * 10) / 10}>
                    {truncate(lane.label, 14)}
                  </text>
                  <text className="tl-lane-role" x="14" y={Math.round((lane.y + 12) * 10) / 10}>
                    {laneRole(lane.role, lane.human)}
                  </text>
                </g>
              ))}
            </g>

            {/* replyTo links */}
            <g fill="none" strokeLinecap="round" aria-hidden="true">
              {data.links.map((k) => (
                <path
                  key={k.id}
                  d={k.d}
                  data-testid={`timeline-link-${k.id}`}
                  stroke={k.color}
                  strokeWidth="1.3"
                  opacity="0.5"
                  strokeDasharray={k.dashed ? '3 5' : undefined}
                />
              ))}
            </g>

            {/* event points */}
            <g>
              {data.events.map((ev) => {
                const tip = `${ev.subject} · v${ev.ver} · ${ev.type} · ${ev.actor} · ${formatClock(ev.tsMs)}`;
                const isSel = selected === ev.id;
                return (
                  <g
                    key={ev.id}
                    className={`tpoint${isSel ? ' sel' : ''}`}
                    data-testid={`timeline-point-${ev.convShort}-${ev.ver}`}
                    data-conv={ev.conv}
                    data-ver={ev.ver}
                    data-type={ev.type}
                    role="button"
                    tabIndex={0}
                    aria-label={tip}
                    aria-pressed={isSel}
                    onClick={() => onPoint(ev)}
                    onKeyDown={(e) => onPointKey(e, ev)}
                  >
                    <circle cx={ev.x} cy={ev.y} r={12} fill="transparent" />
                    {ev.type === 'revise' ? (
                      <circle cx={ev.x} cy={ev.y} r={5.8} fill="var(--panel)" stroke={ev.color} strokeWidth={2.2} />
                    ) : ev.type === 'delete' ? (
                      <circle cx={ev.x} cy={ev.y} r={6.4} fill="var(--panel)" stroke="var(--danger)" strokeWidth={1.4} />
                    ) : ev.type === 'restore' ? (
                      <circle cx={ev.x} cy={ev.y} r={6.4} fill="var(--panel)" stroke={ev.color} strokeWidth={1.8} />
                    ) : (
                      <circle cx={ev.x} cy={ev.y} r={6.5} fill={ev.color} />
                    )}
                    {ev.type === 'delete' && (
                      <g stroke="var(--danger)" strokeWidth="1.6" strokeLinecap="round">
                        <line x1={ev.x - 3} y1={ev.y - 3} x2={ev.x + 3} y2={ev.y + 3} />
                        <line x1={ev.x + 3} y1={ev.y - 3} x2={ev.x - 3} y2={ev.y + 3} />
                      </g>
                    )}
                    {ev.type === 'restore' && <circle cx={ev.x} cy={ev.y} r={2.3} fill={ev.color} />}
                    {isSel && (
                      <circle
                        className="tpoint-ring"
                        cx={ev.x}
                        cy={ev.y}
                        r={10.5}
                        fill="none"
                        stroke="var(--accent)"
                        strokeWidth="1.2"
                        strokeDasharray="2 3"
                      />
                    )}
                    {ev.showLabel && (
                      <text className="svg-tiny tl-label" x={ev.x} y={ev.y - 11} textAnchor="middle">
                        {ev.label}
                      </text>
                    )}
                    <title>{tip}</title>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      )}

      <div className="legend" data-testid="timeline-legend">
        {LEGEND_KINDS.map((item) => (
          <span key={item.kind}>
            <i style={{ background: kindColor(item.kind) }} />
            {centerText(locale, item.key)}
          </span>
        ))}
        <span className="leg-note">{centerText(locale, 'timeline.shapes')} · {centerText(locale, 'timeline.hintPan')}</span>
      </div>
    </div>
  );
}

export default TimelineView;
