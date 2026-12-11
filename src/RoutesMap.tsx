import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { STRINGS } from "./i18n";
import type { FamilyDag } from "./checks";
import { layoutFamilyDag, layoutIdentity, type MapLayout } from "./routes-layout";
import type { Lang, Narrator } from "./types";

function rankClass(rotba: number | null): string {
  if (rotba == null) return "ungraded";
  if (rotba >= 6) return "weak";
  if (rotba >= 4) return "mid";
  return "strong";
}

const WEAK_ROTBA = 6;

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Wrap a narrator name onto at most two short lines so nodes stay
 *  narrow on wide families (Bukhari 1 has 22 narrators in one
 *  generation) without shrinking the font below readability. */
export function wrapLabel(s: string, maxChars = 23): string[] {
  if (s.length <= maxChars) return [s];
  const words = s.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (cur && (cur + " " + w).length > maxChars) {
      lines.push(cur);
      cur = w;
      if (lines.length === 2) break;
    } else {
      cur = cur ? `${cur} ${w}` : w;
    }
  }
  if (lines.length < 2 && cur) lines.push(cur);
  if (lines.length === 2) {
    const joined = lines.join(" ");
    if (joined.length < s.length) lines[1] = truncate(lines[1], maxChars);
  }
  return lines.slice(0, 2).map((l) => truncate(l, maxChars));
}

interface Transform {
  k: number;
  x: number;
  y: number;
}

/** Fullscreen routes-map modal. The map never renders inline in the
 *  hadith column: it opens over the page (96vw x 92vh on desktop,
 *  full viewport on mobile), focuses the common-link spine at a
 *  readable zoom, and supports pan, wheel/pinch zoom, fit, reset,
 *  current-hadith and weak-route highlighting, and a narrator
 *  drawer (right panel on desktop, bottom sheet on mobile). */
export function RoutesMapModal({
  dag,
  lang,
  title,
  familyKey,
  selectedId,
  onSelect,
  onClose,
  narratorPanel,
}: {
  dag: FamilyDag | null;
  lang: Lang;
  title: string;
  /** Cluster + hadith + data version; part of the layout identity
   *  so switching families always recomputes and re-focuses. */
  familyKey: string;
  selectedId: number | null;
  onSelect: (n: Narrator) => void;
  onClose: () => void;
  narratorPanel: ReactNode;
}) {
  const t = STRINGS[lang];
  const [layout, setLayout] = useState<MapLayout | null>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [lockedId, setLockedId] = useState<number | null>(null);
  const [highlightCurrent, setHighlightCurrent] = useState(true);
  const [highlightWeak, setHighlightWeak] = useState(false);
  const [drawerClosedFor, setDrawerClosedFor] = useState<number | null>(null);
  const [transform, setTransform] = useState<Transform>({ k: 1, x: 0, y: 0 });
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const viewRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ moved: boolean; lastX: number; lastY: number; pinchDist: number }>({
    moved: false,
    lastX: 0,
    lastY: 0,
    pinchDist: 0,
  });
  const transformRef = useRef(transform);
  transformRef.current = transform;
  const initialisedFor = useRef<string>("");
  const [layoutReady, setLayoutReady] = useState(false);
  const prevViewport = useRef({ w: 0, h: 0 });

  const label = useCallback(
    (n: FamilyDag["nodes"][number]) => (lang === "en" && n.latin ? n.latin : n.shortName),
    [lang]
  );

  // Lock page scroll while the modal is open; Esc closes.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Measure the graph viewport.
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewport({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setViewport({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Compute the backbone layout (loading state shows meanwhile).
  useEffect(() => {
    if (!dag) {
      setLayout(null);
      return;
    }
    let alive = true;
    setLayout(null);
    setLayoutReady(false);
    const widthOf = (n: FamilyDag["nodes"][number]) => {
      const main = Math.max(...wrapLabel(label(n)).map((l) => l.length)) * 6.9;
      const sub = (lang === "en" && n.latin ? truncate(n.shortName, 26).length : 11) * 6.1;
      return Math.min(198, Math.max(118, Math.max(main, sub) + 24));
    };
    layoutFamilyDag(dag, widthOf).then((l) => {
      if (alive) setLayout(l);
    });
    return () => {
      alive = false;
    };
  }, [dag, lang, label]);

  const fitView = useCallback(() => {
    if (!layout || viewport.w === 0) return;
    const k = Math.min((viewport.w - 24) / layout.width, (viewport.h - 24) / layout.height, 2.2);
    setTransform({ k, x: (viewport.w - layout.width * k) / 2, y: (viewport.h - layout.height * k) / 2 });
  }, [layout, viewport]);

  const focusSpine = useCallback(() => {
    if (!layout || viewport.w === 0) return;
    // Small families fit whole; large ones open on the spine at a
    // zoom where names stay readable instead of shrinking to fit.
    const fitK = Math.min((viewport.w - 24) / layout.width, (viewport.h - 24) / layout.height);
    if (fitK >= 0.82) {
      fitView();
      return;
    }
    const k = Math.min(1.15, Math.max(0.78, viewport.w / 980));
    const spineYs = layout.spineIds.map((id) => (layout.pos.get(id)?.y ?? 0) + layout.nodeH / 2);
    // Frame the whole spine plus the first fan-out row beneath it,
    // so the opening view shows source -> spine -> branches.
    const focusY = spineYs.length
      ? (Math.min(...spineYs) + Math.max(...spineYs) + layout.nodeH + 62) / 2
      : layout.height / 2;
    setTransform({ k, x: viewport.w / 2 - layout.spineX * k, y: viewport.h / 2 - focusY * k });
  }, [layout, viewport, fitView]);

  // Overview: show as much of the whole network as fits while
  // narrator labels stay readable. When fitting everything would
  // shrink labels past legibility (large families on narrow
  // screens), hold a readable zoom floor and centre on the spine
  // and the graph's vertical middle; the rest is one pan away.
  const overviewView = useCallback(() => {
    if (!layout || viewport.w === 0) return;
    const fitK = Math.min((viewport.w - 24) / layout.width, (viewport.h - 24) / layout.height, 2.2);
    const readableFloor = 0.62;
    // When the whole graph nearly fits at a readable zoom, fit it:
    // a complete overview beats a marginally larger one with the
    // compiler rows cut off. The floor only takes over when
    // fitting would shrink labels well past legibility.
    if (fitK >= readableFloor * 0.85) {
      fitView();
      return;
    }
    const k = readableFloor;
    // Frame from the source down through the spine and its first
    // fan-out: the transmission story reads top-down, so the
    // opening view starts at the top rather than mid-graph. When
    // the graph fits vertically at this zoom, centre it instead.
    const spineYs = layout.spineIds.map((id) => (layout.pos.get(id)?.y ?? 0) + layout.nodeH / 2);
    const focusY =
      layout.height * k <= viewport.h
        ? layout.height / 2
        : spineYs.length
          ? (Math.min(...spineYs) + Math.max(...spineYs) + layout.nodeH + 62) / 2
          : layout.height / 2;
    setTransform({ k, x: viewport.w / 2 - layout.spineX * k, y: viewport.h / 2 - focusY * k });
  }, [layout, viewport, fitView]);

  // First view for each family: the overview. The identity covers
  // the family key, language, and the node/edge sets, so switching
  // families (even to one with equal counts) always re-frames.
  useEffect(() => {
    if (!layout || !dag || viewport.w === 0) return;
    const key = layoutIdentity(dag, lang, familyKey);
    if (initialisedFor.current === key) return;
    initialisedFor.current = key;
    overviewView();
    setLayoutReady(true);
  }, [layout, dag, viewport, lang, familyKey, overviewView]);

  // Drawer toggle resizes the graph viewport (flex). Keep the scale
  // and shift the transform by half the viewport delta so the spine
  // stays centred where the user left it; on the mobile bottom
  // sheet, also nudge the view so the selected narrator stays
  // visible. Zoom is never reset by opening or closing the drawer.
  const drawerOpenNow = selectedId != null && drawerClosedFor !== selectedId;
  useEffect(() => {
    const prev = prevViewport.current;
    prevViewport.current = viewport;
    if (!layout || !layoutReady || prev.w === 0 || viewport.w === 0) return;
    const dw = viewport.w - prev.w;
    const dh = viewport.h - prev.h;
    if (dw === 0 && dh === 0 && !drawerOpenNow) return;
    setTransform((cur) => {
      let { x, y } = cur;
      x += dw / 2;
      y += dh / 2;
      if (drawerOpenNow && selectedId != null) {
        const p = layout.pos.get(selectedId);
        if (p) {
          const margin = 20;
          const nx = p.x * cur.k + x;
          const ny = p.y * cur.k + y;
          const nw = p.w * cur.k;
          const nh = layout.nodeH * cur.k;
          if (nx < margin) x += margin - nx;
          else if (nx + nw > viewport.w - margin) x -= nx + nw - (viewport.w - margin);
          if (ny < margin) y += margin - ny;
          else if (ny + nh > viewport.h - margin) y -= ny + nh - (viewport.h - margin);
        }
      }
      return { ...cur, x, y };
    });
  }, [viewport, drawerOpenNow, selectedId, layout, layoutReady]);

  const zoomBy = useCallback(
    (factor: number, cx?: number, cy?: number) => {
      const cur = transformRef.current;
      const k = Math.min(3.2, Math.max(0.18, cur.k * factor));
      const px = cx ?? viewport.w / 2;
      const py = cy ?? viewport.h / 2;
      const ratio = k / cur.k;
      setTransform({ k, x: px - (px - cur.x) * ratio, y: py - (py - cur.y) * ratio });
    },
    [viewport]
  );

  // Wheel zoom (non-passive so the page behind never scrolls).
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0016), e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  const resetView = useCallback(() => {
    setLockedId(null);
    setHoverId(null);
    setHighlightCurrent(true);
    setHighlightWeak(false);
    overviewView();
  }, [overviewView]);

  // Route sets for highlighting.
  const sets = useMemo(() => {
    if (!dag) return { current: new Set<number>(), weak: new Set<number>(), weakNodes: new Set<number>() };
    const weakNodes = new Set(dag.nodes.filter((n) => n.rotba != null && n.rotba >= WEAK_ROTBA).map((n) => n.id));
    const weak = new Set<number>();
    for (const n of dag.nodes) if (weakNodes.has(n.id)) for (const ci of n.chainIndexes) weak.add(ci);
    // A route also counts as weak/broken when the source marks a
    // break or suspension in it (the DAG then has fewer adjacencies
    // than narrators) or when a student was born after his teacher
    // died. This mirrors the chain verdicts without re-deriving them.
    const byId = new Map(dag.nodes.map((n) => [n.id, n]));
    dag.chainEdges.forEach((edgeKeys, ci) => {
      const nodeCount = dag.nodes.filter((n) => n.chainIndexes.includes(ci)).length;
      if (edgeKeys.length < nodeCount - 1) weak.add(ci);
      for (const key of edgeKeys) {
        const [from, to] = key.split("->").map(Number);
        const teacher = byId.get(from);
        const student = byId.get(to);
        if (teacher?.died != null && student?.born != null && student.born > teacher.died) weak.add(ci);
      }
    });
    const current = new Set<number>();
    for (let ci = 0; ci < dag.totalRoutes; ci++) {
      const nodesHere = dag.nodes.filter((n) => n.chainIndexes.includes(ci));
      if (nodesHere.length > 0 && nodesHere.every((n) => n.inCurrent)) current.add(ci);
    }
    return { current, weak, weakNodes };
  }, [dag]);

  const activeId = hoverId ?? lockedId;
  const activeChains = useMemo(() => {
    if (!dag) return null;
    if (activeId != null) {
      const node = dag.nodes.find((n) => n.id === activeId);
      return node ? new Set(node.chainIndexes) : null;
    }
    if (highlightWeak) return sets.weak;
    if (highlightCurrent && sets.current.size > 0) return sets.current;
    return null;
  }, [dag, activeId, highlightWeak, highlightCurrent, sets]);

  const dimOthers = activeChains != null;
  const edgeLit = (e: FamilyDag["edges"][number]) => !activeChains || e.chainIndexes.some((ci) => activeChains.has(ci));
  const nodeLit = (n: FamilyDag["nodes"][number]) => !activeChains || n.chainIndexes.some((ci) => activeChains.has(ci));

  const drawerOpen = selectedId != null && drawerClosedFor !== selectedId;

  const onPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag.current = { moved: false, lastX: e.clientX, lastY: e.clientY, pinchDist: 0 };
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      drag.current.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (drag.current.pinchDist > 0) {
        const rect = viewRef.current?.getBoundingClientRect();
        zoomBy(dist / drag.current.pinchDist, (a.x + b.x) / 2 - (rect?.left ?? 0), (a.y + b.y) / 2 - (rect?.top ?? 0));
      }
      drag.current.pinchDist = dist;
      drag.current.moved = true;
      return;
    }
    const dx = e.clientX - drag.current.lastX;
    const dy = e.clientY - drag.current.lastY;
    if (Math.abs(e.clientX - drag.current.lastX) + Math.abs(e.clientY - drag.current.lastY) > 0) {
      if (Math.hypot(dx, dy) > 2) drag.current.moved = true;
    }
    drag.current.lastX = e.clientX;
    drag.current.lastY = e.clientY;
    if (drag.current.moved) {
      setTransform((cur) => ({ ...cur, x: cur.x + dx, y: cur.y + dy }));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0 && !drag.current.moved) {
      // Plain tap/click on empty canvas clears the locked highlight.
      setLockedId(null);
    }
    drag.current.pinchDist = 0;
  };

  const selectNode = (n: FamilyDag["nodes"][number]) => {
    setLockedId((cur) => (cur === n.id ? null : n.id));
    setDrawerClosedFor(null);
    onSelect({
      id: n.id,
      name: n.name,
      shortName: n.shortName,
      latin: n.latin ?? undefined,
      rank: "",
      rotba: n.rotba,
      born: n.born,
      died: n.died,
      place: "",
      opinions: [],
    });
  };

  const commonCount = dag?.nodes.filter((n) => n.isCommonLink).length ?? 0;

  return (
    <div className="routes-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="routes-modal" role="dialog" aria-modal="true" aria-label={`${t.routesMap} — ${title}`}>
        <div className="routes-modal-head">
          <div className="routes-modal-title">
            <strong>
              {t.routesMap} — {title}
            </strong>
            <span>
              {dag ? t.routesCount(dag.totalRoutes) : t.loadingMap}
              {dag && commonCount > 0 ? ` · ${commonCount} ${t.commonLinks}` : ""}
            </span>
          </div>
          <button ref={closeRef} className="routes-modal-close" onClick={onClose} aria-label={t.close}>
            × {t.close}
          </button>
        </div>

        <div className="routes-toolbar" role="toolbar" aria-label={t.routesMap}>
          <span className="routes-toolgroup">
            <button aria-label={t.zoomOut} onClick={() => zoomBy(1 / 1.3)}>
              −
            </button>
            <span className="routes-zoomlevel">{Math.round(transform.k * 100)}%</span>
            <button aria-label={t.zoomIn} onClick={() => zoomBy(1.3)}>
              +
            </button>
          </span>
          <button onClick={fitView}>{t.fitView}</button>
          <button onClick={focusSpine}>{t.focusSpine}</button>
          <button onClick={resetView}>{t.resetView}</button>
          <button
            aria-pressed={highlightCurrent}
            className={highlightCurrent ? "on" : ""}
            onClick={() => setHighlightCurrent((v) => !v)}
          >
            {t.highlightCurrent}
          </button>
          <span title={sets.weak.size === 0 ? t.noWeakRoutes : undefined}>
            <button
              aria-pressed={highlightWeak}
              className={highlightWeak ? "on" : ""}
              disabled={sets.weak.size === 0}
              aria-label={sets.weak.size === 0 ? `${t.highlightWeak} (0) — ${t.noWeakRoutes}` : undefined}
              onClick={() => setHighlightWeak((v) => !v)}
            >
              {t.highlightWeak} ({sets.weak.size})
            </button>
          </span>
          {lockedId != null && <button onClick={() => setLockedId(null)}>{t.resetHighlight}</button>}
        </div>

        <div className="routes-legend" aria-label={t.legend}>
          <span className="legend-item">
            <span className="legend-swatch common" /> {t.madarLabel}
          </span>
          <span className="legend-item">
            <span className="legend-line main" /> {t.mainPath}
          </span>
          <span className="legend-item">
            <span className="legend-line thick" /> {t.legendThickness}
          </span>
          <span className="legend-item">
            <span className="legend-swatch weak" /> {t.legendWeak}
          </span>
          <span className="legend-item">
            <span className="legend-swatch ungraded" /> {t.legendUngraded}
          </span>
          <span className="routes-legend-hint">{t.routesMapHintShort}</span>
        </div>

        <div className="routes-modal-body">
          <div
            className="routes-viewport"
            data-layout-ready={layoutReady ? "true" : "false"}
            ref={viewRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            {!layout || !dag ? (
              <div className="routes-loading" role="status">
                <span className="routes-spinner" aria-hidden />
                {t.loadingMap}
              </div>
            ) : (
              <svg
                className="routes-svg"
                width={viewport.w}
                height={viewport.h}
                role="img"
                aria-label={t.routesMap}
              >
                <defs>
                  {/* Fixed-size arrowheads (userSpaceOnUse): marker
                      size must not scale with stroke width, or the
                      thick spine edges turn into giant wedges. */}
                  <marker id="routes-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" className="map-arrowhead" />
                  </marker>
                  <marker id="routes-arrow-main" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" className="map-arrowhead-main" />
                  </marker>
                  <marker id="routes-arrow-weak" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" className="map-arrowhead-weak" />
                  </marker>
                </defs>
                <g transform={`translate(${transform.x} ${transform.y}) scale(${transform.k})`}>
                  {/* Generation guides */}
                  {layout.rows.map((row, i) => (
                    <g key={row.depth}>
                      <line x1={8} x2={layout.width - 8} y1={row.y - 14} y2={row.y - 14} className="map-genline" />
                      <text x={12} y={row.y - 19} className="map-genlabel">
                        {i === 0 ? t.genSource : t.genLabel(row.depth + 1)}
                      </text>
                      {row.subRowYs.slice(1).map((sy) => (
                        <line key={sy} x1={8} x2={layout.width - 8} y1={sy - 8} y2={sy - 8} className="map-subline" />
                      ))}
                    </g>
                  ))}
                  {/* Common-link spine guide */}
                  <line
                    x1={layout.spineX}
                    x2={layout.spineX}
                    y1={layout.rows[0]?.y ?? 0}
                    y2={layout.height - 12}
                    className="map-spine"
                  />
                  <text x={layout.spineX} y={(layout.rows[0]?.y ?? 0) - 22} textAnchor="middle" className="map-spinelabel">
                    {t.spineLabel}
                  </text>
                  {dag.nodes
                    .filter((n) => {
                      // A break stub marks a narrator whose recorded
                      // chain continues past him in the data but the
                      // adjacency was cut by a break/suspension
                      // marker. Chain endpoints (compilers) end their
                      // chains naturally and get no stub: in every
                      // chain containing them they are the deepest
                      // narrator, or they hand the chain on.
                      const byId = new Map(dag.nodes.map((x) => [x.id, x]));
                      return n.chainIndexes.some((ci) => {
                        const keys = dag.chainEdges[ci] ?? [];
                        const handsOn = keys.some((k) => Number(k.split("->")[0]) === n.id);
                        if (handsOn) return false;
                        return dag.nodes.some(
                          (x) => x.chainIndexes.includes(ci) && x.depth > n.depth && byId.get(x.id)
                        );
                      });
                    })
                    .map((n) => {
                      const p = layout.pos.get(n.id)!;
                      const cx = p.x + p.w / 2;
                      return (
                        <g key={`break-${n.id}`} className="map-breakstub">
                          <line x1={cx} x2={cx} y1={p.y + layout.nodeH} y2={p.y + layout.nodeH + 26} />
                          <text x={cx + 8} y={p.y + layout.nodeH + 40} textAnchor="start">
                            {t.chainBreak}
                          </text>
                        </g>
                      );
                    })}
                  {dag.edges.map((e) => {
                    const d = layout.edgePaths.get(`${e.from}-${e.to}`);
                    if (!d) return null;
                    const lit = edgeLit(e);
                    const isWeakRoute = highlightWeak && e.chainIndexes.some((ci) => sets.weak.has(ci));
                    return (
                      <path
                        key={`${e.from}-${e.to}`}
                        d={d}
                        className={`map-edge${e.inCurrent ? " main" : ""}${isWeakRoute ? " weakroute" : ""}`}
                        strokeWidth={Math.min(9, 1.1 + 1.5 * Math.sqrt(e.count))}
                        opacity={lit ? 1 : dimOthers ? 0.34 : 1}
                        markerEnd={isWeakRoute ? "url(#routes-arrow-weak)" : e.inCurrent ? "url(#routes-arrow-main)" : "url(#routes-arrow)"}
                      >
                        <title>{`${t.edgeRoutes(e.count)}`}</title>
                      </path>
                    );
                  })}
                  {dag.nodes.map((n) => {
                    const p = layout.pos.get(n.id)!;
                    const lit = nodeLit(n);
                    const cls = [
                      "map-node",
                      rankClass(n.rotba),
                      n.isCommonLink ? "common" : "",
                      n.inCurrent ? "current" : "",
                      selectedId === n.id ? "selected" : "",
                      activeId === n.id ? "active" : "",
                    ].join(" ");
                    const mainLines = wrapLabel(label(n));
                    const sub = lang === "en" && n.latin ? truncate(n.shortName, 26) : `${n.born ?? "?"}–${n.died ?? "?"} H`;
                    return (
                      <g
                        key={n.id}
                        className={cls}
                        opacity={lit ? 1 : 0.5}
                        onMouseEnter={() => setHoverId(n.id)}
                        onMouseLeave={() => setHoverId(null)}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectNode(n);
                        }}
                      >
                        <title>{`${label(n)} — ${t.routesThroughNode(n.routesThrough, dag.totalRoutes)}`}</title>
                        {n.isCommonLink && (
                          <rect x={p.x - 4} y={p.y - 4} width={p.w + 8} height={layout.nodeH + 8} rx={13} className="map-ring" />
                        )}
                        <rect x={p.x} y={p.y} width={p.w} height={layout.nodeH} rx={10} className="map-box" />
                        {mainLines.map((line, li) => (
                          <text
                            key={li}
                            x={p.x + p.w / 2}
                            y={p.y + (mainLines.length > 1 ? 19 + li * 15 : 25)}
                            textAnchor="middle"
                            className="map-name"
                          >
                            {line}
                          </text>
                        ))}
                        <text x={p.x + p.w / 2} y={p.y + (mainLines.length > 1 ? 50 : 45)} textAnchor="middle" className="map-name-ar" lang={lang === "en" && n.latin ? "ar" : undefined}>
                          {sub}
                        </text>
                        {n.isCommonLink && (
                          <g className="map-badge">
                            <circle cx={p.x + p.w - 2} cy={p.y - 2} r={9} />
                            <text x={p.x + p.w - 2} y={p.y + 2.5} textAnchor="middle">
                              ◆
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })}
                </g>
              </svg>
            )}
          </div>

          {drawerOpen && (
            <aside className="routes-drawer" aria-label={t.narratorRecord}>
              <button
                className="routes-drawer-close"
                onClick={() => selectedId != null && setDrawerClosedFor(selectedId)}
                aria-label={t.close}
              >
                ×
              </button>
              {narratorPanel}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
