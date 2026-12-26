/**
 * GraphView — agent relationship graph (`graph` tab, plus `graph:<query>` scoped tabs).
 *
 * - Filters: rolling time window (24h / 3d / 7d / 30d / all), project, and optional
 *   1-hop ego focus around a specific agent (`scope.agent`).
 * - Drawing-app navigation: non-passive mouse wheel zooms around the cursor,
 *   left-drag on blank space pans, toolbar has zoom +/- and Reset view.
 * - Lively visuals: curved quadratic links with arrowheads (A→B and B→A bow to
 *   opposite sides), hover dims unrelated nodes/edges, and nodes can be dragged
 *   freely (click without dragging still opens the agent's latest mail beside).
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { useLocale } from '../../i18n/i18n';
import { ScopeFilterBar } from './ScopeFilterBar';
import { centerText } from './text';
import {
  DEFAULT_CANVAS_SCOPE,
  GRAPH_HEIGHT,
  GRAPH_WIDTH,
  buildGraphData,
  canvasViewKey,
  egoGraphData,
  layoutGraph,
  listProjectNames,
  pickLatestConvForAgent,
  recomputeGraphEdges,
  scopeFromCanvasViewKey,
  scopeSnapshot,
  type CanvasScope,
  type GraphLayoutMode,
  type GraphNode,
} from './helpers';
import { useSvgPanZoom } from './useSvgPanZoom';

function px(n: number): number {
  return Math.round(n * 10) / 10;
}

export function GraphView({ viewKey }: ViewProps) {
  const state = useAppStore();
  const snapshot = state.snapshot;
  const { locale } = useLocale();

  const initialScope = useMemo(() => scopeFromCanvasViewKey(viewKey, 'graph'), [viewKey]);
  const [scope, setScope] = useState<CanvasScope>(initialScope);
  const [mode, setMode] = useState<GraphLayoutMode>('force');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [picked, setPicked] = useState<string | null>(initialScope.agent || null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [offsets, setOffsets] = useState<Record<string, { x: number; y: number }>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const dotsId = `graph-dots-${uid}`;
  const arrowAccentId = `graph-arrow-a-${uid}`;
  const arrowMutedId = `graph-arrow-m-${uid}`;

  const pz = useSvgPanZoom({ baseWidth: GRAPH_WIDTH, baseHeight: GRAPH_HEIGHT });
  const dragRef = useRef<{ id: string; startX: number; startY: number; ox: number; oy: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  const filteredSnap = useMemo(() => scopeSnapshot(snapshot, scope), [snapshot, scope]);
  const data = useMemo(() => {
    const base = buildGraphData(filteredSnap, { unreadOnly });
    return scope.agent ? egoGraphData(base, scope.agent) : base;
  }, [filteredSnap, unreadOnly, scope.agent]);
  const layout = useMemo(
    () => layoutGraph(data, { mode, width: GRAPH_WIDTH, height: GRAPH_HEIGHT }),
    [data, mode],
  );

  // apply manual node drags + recompute curved edges for current positions
  const displayNodes = useMemo(
    () => layout.nodes.map((n) => (offsets[n.id] ? { ...n, ...offsets[n.id] } : n)),
    [layout.nodes, offsets],
  );
  const renderEdges = useMemo(() => recomputeGraphEdges(displayNodes, data.edges), [displayNodes, data.edges]);

  // node dragging via window listeners
  useEffect(() => {
    if (!draggingId) return;
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      const svg = pz.svgRef.current;
      if (!d || !svg) return;
      const rect = svg.getBoundingClientRect();
      const vb = pz.vb;
      const scale = rect.width > 0 && rect.height > 0 ? 1 / Math.min(rect.width / vb.w, rect.height / vb.h) : 1;
      const dx = (e.clientX - d.startX) * scale;
      const dy = (e.clientY - d.startY) * scale;
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 3) return;
      d.moved = true;
      setOffsets((prev) => ({ ...prev, [d.id]: { x: px(d.ox + dx), y: px(d.oy + dy) } }));
    };
    const onUp = () => {
      if (dragRef.current?.moved) suppressClickRef.current = true;
      dragRef.current = null;
      setDraggingId(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draggingId]);

  // default selection: scope.agent → studio-dev → first builder → HUMAN → first node
  const selectedId = useMemo(() => {
    if (picked && layout.nodes.some((n) => n.id === picked)) return picked;
    const nodes = layout.nodes;
    const preferred =
      (scope.agent ? nodes.find((n) => n.id === scope.agent) : undefined) ??
      nodes.find((n) => !n.human && n.code === 'studio-dev') ??
      nodes.find((n) => !n.human && n.role === 'builder') ??
      nodes.find((n) => n.human) ??
      nodes[0];
    return preferred?.id ?? null;
  }, [picked, layout.nodes, scope.agent]);
  const selectedNode = displayNodes.find((n) => n.id === selectedId) ?? null;

  const neighborsOfHover = useMemo(() => {
    if (!hoverId) return null;
    const set = new Set<string>([hoverId]);
    for (const e of data.edges) {
      if (e.from === hoverId) set.add(e.to);
      if (e.to === hoverId) set.add(e.from);
    }
    return set;
  }, [hoverId, data.edges]);

  const onPick = (node: GraphNode) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setPicked(node.id);
    const conv = pickLatestConvForAgent(snapshot, node.code);
    if (!conv) {
      actions.setToast(centerText(locale, 'graph.noConvToast', { code: node.code }), 'info');
      return;
    }
    actions.openMailBeside(viewKey, conv.conv);
  };

  const onNodeMouseDown = (e: ReactMouseEvent<SVGGElement>, node: { id: string; x: number; y: number }) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    dragRef.current = { id: node.id, startX: e.clientX, startY: e.clientY, ox: node.x, oy: node.y, moved: false };
    setDraggingId(node.id);
  };

  const updateScope = (patch: Partial<CanvasScope>) => {
    setOffsets({});
    setScope((prev) => {
      const next: CanvasScope = { ...prev, ...patch };
      if (!next.branch) delete next.branch;
      if (!next.task || !next.branch) delete next.task;
      if (patch.agent === undefined) delete next.agent;
      return next;
    });
  };

  const roleText = (n: GraphNode): string =>
    n.human ? centerText(locale, 'graph.you') : n.role || centerText(locale, 'graph.agent');

  const agents = snapshot?.agents ?? [];
  const showEmpty = !!snapshot && agents.length === 0;
  const projects = useMemo(() => listProjectNames(snapshot?.conversations), [snapshot]);

  return (
    <div className="center-view canvas-view graph-view" data-testid="graph-view">
      <div className="view-head">
        <div className="view-head-text">
          <h2>{centerText(locale, 'graph.title')}</h2>
          <p>{centerText(locale, 'graph.subtitle')}</p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button
            type="button"
            className={`ghost${unreadOnly ? ' on' : ''}`}
            data-testid="graph-unread-toggle"
            aria-pressed={unreadOnly}
            onClick={() => setUnreadOnly((v) => !v)}
          >
            {centerText(locale, 'graph.unreadOnly')}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="graph-layout-toggle"
            onClick={() => {
              setOffsets({});
              setMode((m) => (m === 'force' ? 'circle' : 'force'));
            }}
          >
            {mode === 'force' ? centerText(locale, 'graph.layoutForce') : centerText(locale, 'graph.layoutCircle')}
          </button>
          <div className="zoom-tools">
            <button type="button" className="ghost zoom-btn" data-testid="graph-zoom-out" title={centerText(locale, 'graph.zoomOut')} aria-label={centerText(locale, 'graph.zoomOut')} onClick={() => pz.zoomBy(1 / 1.25)}>−</button>
            <span className="zoom-pct" data-testid="graph-zoom-pct">{Math.round(pz.zoom * 100)}%</span>
            <button type="button" className="ghost zoom-btn" data-testid="graph-zoom-in" title={centerText(locale, 'graph.zoomIn')} aria-label={centerText(locale, 'graph.zoomIn')} onClick={() => pz.zoomBy(1.25)}>+</button>
          </div>
          <button
            type="button"
            className={`ghost${pz.isDefaultView ? ' on' : ''}`}
            data-testid="graph-reset-view"
            disabled={pz.isDefaultView}
            onClick={pz.resetView}
          >
            {centerText(locale, 'graph.resetView')}
          </button>
        </div>
      </div>

      <ScopeFilterBar
        prefix="graph"
        scope={scope}
        projects={projects}
        totalCount={snapshot?.conversations.length ?? 0}
        shownCount={filteredSnap?.conversations.length ?? 0}
        onChange={updateScope}
        onReset={() => {
          setOffsets({});
          setScope({ ...DEFAULT_CANVAS_SCOPE });
        }}
      />

      {!snapshot ? (
        <div className="center-empty" data-testid="graph-empty">
          <p>{centerText(locale, 'graph.loading')}</p>
        </div>
      ) : showEmpty ? (
        <div className="center-empty" data-testid="graph-empty">
          <h3>{centerText(locale, 'graph.emptyTitle')}</h3>
          <p>{centerText(locale, 'graph.emptyBody')}</p>
        </div>
      ) : (
        <>
          {unreadOnly && renderEdges.length === 0 && displayNodes.length > 0 && (
            <div className="center-note" data-testid="graph-unread-note">
              {centerText(locale, 'graph.emptyUnread')}
            </div>
          )}
          <div className="canvas graph-canvas-wrap" data-testid="graph-canvas">
            {selectedNode ? (
              <div className="canvas-sel-bar" data-no-pan="true">
                <span className="csb-name">{selectedNode.code}</span>
                <span className="csb-meta">{roleText(selectedNode)} · {selectedNode.sent}↑ {selectedNode.received}↓</span>
                <button
                  type="button"
                  className="ghost csb-btn"
                  data-testid="graph-open-detail"
                  onClick={() => actions.openView(`agent:${encodeURIComponent(selectedNode.code)}`)}
                >
                  {centerText(locale, 'graph.openDetail')}
                </button>
                <button
                  type="button"
                  className="ghost csb-btn"
                  data-testid="graph-open-timeline"
                  onClick={() => actions.openView(canvasViewKey('timeline', { ...scope, range: scope.range === 'all' ? '7d' : scope.range, agent: selectedNode.code }))}
                >
                  {centerText(locale, 'graph.openTimeline')}
                </button>
              </div>
            ) : null}
            <svg
              ref={pz.svgRef}
              viewBox={pz.viewBox}
              data-viewbox={pz.viewBox}
              preserveAspectRatio="xMidYMid meet"
              role="img"
              tabIndex={0}
              className={`panzoom-svg${pz.panning ? ' panning' : ''}`}
              aria-label={centerText(locale, 'graph.aria')}
              onMouseDown={pz.onMouseDown}
            >
              <defs>
                <pattern id={dotsId} width="22" height="22" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r="1" fill="var(--border)" />
                </pattern>
                <marker id={arrowAccentId} viewBox="0 0 11 11" refX="9.5" refY="5.5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
                  <path d="M 1.2 1.5 L 10 5.5 L 1.2 9.5 Q 3 5.5 1.2 1.5 Z" fill="var(--accent)" />
                </marker>
                <marker id={arrowMutedId} viewBox="0 0 11 11" refX="9.5" refY="5.5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                  <path d="M 1.2 1.5 L 10 5.5 L 1.2 9.5 Q 3 5.5 1.2 1.5 Z" fill="var(--muted)" />
                </marker>
              </defs>
              <rect x={-3000} y={-3000} width={6800} height={6600} fill={`url(#${dotsId})`} />

              <g strokeLinecap="round" fill="none" data-testid="graph-edges">
                {renderEdges.map((e) => {
                  const isHoverEdge = hoverId !== null && (e.from === hoverId || e.to === hoverId);
                  const dimmed = neighborsOfHover !== null && !isHoverEdge;
                  const accent = e.color === 'var(--accent)';
                  return (
                    <path
                      key={e.id}
                      d={e.d}
                      stroke={isHoverEdge && !accent ? 'var(--accent)' : e.color}
                      strokeWidth={isHoverEdge ? e.width * 1.25 : e.width}
                      opacity={dimmed ? 0.12 : isHoverEdge ? 1 : e.opacity}
                      markerEnd={`url(#${accent || isHoverEdge ? arrowAccentId : arrowMutedId})`}
                    />
                  );
                })}
              </g>

              <g
                fontFamily="var(--font-mono)"
                fontSize="10.5"
                fill="var(--muted)"
                textAnchor="middle"
                style={{ paintOrder: 'stroke' }}
                stroke="var(--bg)"
                strokeWidth="4"
                aria-hidden="true"
              >
                {renderEdges.map((e) => {
                  const dimmed = neighborsOfHover !== null && !(e.from === hoverId || e.to === hoverId);
                  if (!e.label || dimmed) return null;
                  const activeAccent = Boolean(e.strong || (hoverId && (e.from === hoverId || e.to === hoverId)));
                  return (
                    <g key={e.id}>
                      <rect
                        x={e.label.x - 9}
                        y={e.label.y - 11}
                        width={18}
                        height={15}
                        rx={7}
                        fill="var(--bg)"
                        stroke={activeAccent ? 'var(--accent)' : 'var(--border)'}
                        strokeWidth={0.8}
                        opacity={0.95}
                        style={{ stroke: activeAccent ? 'var(--accent)' : 'var(--border)' }}
                      />
                      <text key={e.id} x={e.label.x} y={e.label.y} stroke="none" fill={activeAccent ? 'var(--accent)' : 'var(--muted)'} fontSize="10">
                        {e.label.text}
                      </text>
                    </g>
                  );
                })}
              </g>

              <g data-testid="graph-nodes">
                {displayNodes.map((node) => {
                  const selected = node.id === selectedId;
                  const role = roleText(node);
                  const sub = selected ? `${role} · ${centerText(locale, 'graph.selected')}` : role;
                  const tooltip = `${centerText(locale, 'graph.tooltip', {
                    code: node.code,
                    role,
                    sent: node.sent,
                    received: node.received,
                  })} · ${centerText(locale, 'graph.hintPan')}`;
                  const dimmed = neighborsOfHover !== null && !neighborsOfHover.has(node.id);
                  const onKeyDown = (e: KeyboardEvent<SVGGElement>) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      suppressClickRef.current = false;
                      setPicked(node.id);
                      const conv = pickLatestConvForAgent(snapshot, node.code);
                      if (conv) actions.openMailBeside(viewKey, conv.conv);
                    }
                  };
                  return (
                    <g
                      key={node.id}
                      className={`gnode${selected ? ' selected' : ''}${node.retired ? ' retired' : ''}${draggingId === node.id ? ' dragging' : ''}`}
                      style={{ opacity: dimmed ? 0.35 : undefined }}
                      data-testid={`graph-node-${node.id}`}
                      data-code={node.code}
                      transform={`translate(${node.x},${node.y})`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={selected}
                      aria-label={tooltip}
                      onMouseEnter={() => setHoverId(node.id)}
                      onMouseLeave={() => setHoverId((h) => (h === node.id ? null : h))}
                      onMouseDown={(e) => onNodeMouseDown(e, node)}
                      onClick={() => onPick(node)}
                      onKeyDown={onKeyDown}
                    >
                      <circle
                        r={node.radius}
                        fill={node.human ? 'var(--accent-soft)' : 'var(--elev)'}
                        stroke={node.color}
                        strokeWidth={selected ? 2.2 : 1.8}
                      />
                      {selected && (
                        <circle
                          className="gnode-ring"
                          r={node.radius + 6}
                          fill="none"
                          stroke={node.color}
                          strokeWidth={1}
                          strokeDasharray="2 5"
                          opacity={0.7}
                        />
                      )}
                      <text className="svg-init" textAnchor="middle" y="4">
                        {node.initials}
                      </text>
                      <text className="svg-label" textAnchor="middle" y={px(node.radius + 17)}>
                        {node.code}
                      </text>
                      <text className="svg-sub" textAnchor="middle" y={px(node.radius + 32)}>
                        {sub}
                      </text>
                      <title>{tooltip}</title>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
        </>
      )}

      <div className="legend" data-testid="graph-legend">
        <span>
          <i style={{ background: 'var(--accent)' }} />
          {centerText(locale, 'graph.legendBuilder')}
        </span>
        <span>
          <i style={{ background: 'var(--info)' }} />
          {centerText(locale, 'graph.legendLead')}
        </span>
        <span>
          <i style={{ background: 'var(--teal)' }} />
          {centerText(locale, 'graph.legendReviewer')}
        </span>
        <span>
          <i style={{ background: 'var(--accent-soft)', border: '1px solid var(--accent)' }} />
          {centerText(locale, 'graph.legendHuman')}
        </span>
        <span>
          <i style={{ background: 'var(--faint)' }} />
          {centerText(locale, 'graph.legendRetired')}
        </span>
        <span className="leg-note">{centerText(locale, 'graph.legendNote')} · {centerText(locale, 'graph.hintPan')}</span>
      </div>
    </div>
  );
}

export default GraphView;
