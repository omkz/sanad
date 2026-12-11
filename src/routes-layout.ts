// Backbone-first layout for the routes map.
//
// The family DAG is laid out around its common-link spine (the madar
// narrators every route passes through; the open hadith's own chain
// when a family has no single common link). Spine narrators sit on
// the centre axis, branches balance left and right of it by total
// node width, and rows are transmission generations: Companions at
// the top, compilers at the bottom.
//
// Adaptive generations: a dense generation becomes a band of visual
// sub-rows instead of one very wide row. Spine narrators stay in the
// band's first sub-row on the axis; each branch wraps into sub-rows
// stacked downward inside the band, left sub-rows right-aligned
// toward the axis, right sub-rows left-aligned from it. Wrapping
// never changes transmission order: bands stay in generation order,
// and inside a band each branch's sub-rows read top-to-bottom in the
// same refined sequence the single row used. The width budget is
// 2000px per band at scale 1, so Bukhari 1's 22-narrator generation
// wraps instead of stretching the canvas past 4000px.
//
// Primary path: ELK's layered algorithm with our generation depth
// pinned as partitions and the backbone ordering fed in as the model
// order. After ELK orders the nodes we refine the order with the
// spine pinned, place the bands backbone-first, and route the edges
// orthogonally: down from the teacher into the gap below his
// sub-row, across a channel bundled per student, then a vertical
// drop that searches gutter x positions so it never passes through
// a narrator box, and a short approach into the student. Bundling
// only shares geometry; every drawn edge is a recorded
// teacher->student adjacency from the family DAG, nothing is merged
// or invented. If ELK cannot load or fails, a manual backbone layout
// (same ordering, barycentre sweeps, same band placement) takes
// over so the map always renders. Everything is deterministic:
// fixed seed, stable ordering, no randomness.
//
// Routing comparison on Bukhari 1 (34 routes, 69 edges, banded
// positions; measured by compareRouters in the test suite):
//   orthogonal (shipped): 14 crossings, 0 overlaps, length 28,755
//   simple single-channel: 102 crossings, 61 overlaps, length 26,212
//   spline: 74 crossings, 85 overlaps, length 21,858
// The shipped router trades a little path length for the only
// zero-overlap, lowest-crossing drawing.
import type { FamilyDag } from "./checks-core.mjs";

export interface MapLayout {
  pos: Map<number, { x: number; y: number; w: number }>;
  width: number;
  height: number;
  edgePaths: Map<string, string>;
  engine: "elk" | "manual";
  /** Centre x of the common-link spine axis. */
  spineX: number;
  /** Narrator ids forming the spine, top to bottom. */
  spineIds: number[];
  /** Generation bands, for guides/labels: depth, band top y, band
   *  height, the y of each visual sub-row, and the widest sub-row
   *  width on each branch (for balance checks). */
  rows: { depth: number; y: number; height: number; subRowYs: number[]; leftWidth: number; rightWidth: number; leftTotal: number; rightTotal: number }[];
  nodeH: number;
}

export const NODE_H = 60;
const ROW_GAP = 62;
const SUBROW_GAP = 30;
const COL_GAP = 20;
const PAD = 28;
/** Target maximum width of one generation band at scale 1. */
export const BAND_TARGET_WIDTH = 1960;
const edgeKey = (from: number, to: number) => `${from}-${to}`;

type DagNode = FamilyDag["nodes"][number];
type WidthOf = (n: DagNode) => number;

export interface Backbone {
  spineIds: number[];
  spineSet: Set<number>;
  /** -1 = left branch, 0 = spine, +1 = right branch. */
  side: Map<number, -1 | 0 | 1>;
  /** Ordered node ids per generation depth, spine in the middle. */
  layers: Map<number, number[]>;
}

/** Identify the spine and assign every narrator a branch side.
 *  Spine = common links (every route passes through them). When a
 *  family has no common link beyond the source, the open hadith's
 *  chain is the backbone instead, so the map still has a centre.
 *  Branch sides balance by cumulative node width, not head count:
 *  a narrator inherits his teachers' side when they agree, and
 *  otherwise joins the branch whose total width in his generation
 *  is currently smaller. */
export function computeBackbone(dag: FamilyDag, widthOf: WidthOf): Backbone {
  const byId = new Map(dag.nodes.map((n) => [n.id, n]));
  const common = dag.nodes.filter((n) => n.isCommonLink).sort((a, b) => a.depth - b.depth || a.id - b.id);
  let spine: DagNode[];
  if (common.length >= 2) {
    spine = common;
  } else {
    // Backbone = the open hadith's chain: one narrator per depth,
    // preferring the one carrying the most routes at that depth.
    const perDepth = new Map<number, DagNode>();
    for (const n of dag.nodes.filter((x) => x.inCurrent)) {
      const cur = perDepth.get(n.depth);
      if (!cur || n.routesThrough > cur.routesThrough || (n.routesThrough === cur.routesThrough && n.id < cur.id)) {
        perDepth.set(n.depth, n);
      }
    }
    spine = [...perDepth.values()].sort((a, b) => a.depth - b.depth);
    if (spine.length === 0 && dag.nodes.length > 0) {
      spine = [[...dag.nodes].sort((a, b) => b.routesThrough - a.routesThrough || a.id - b.id)[0]];
    }
    // Keep any true common links on the spine too.
    for (const n of common) if (!spine.some((s) => s.id === n.id)) spine.push(n);
    spine.sort((a, b) => a.depth - b.depth || a.id - b.id);
  }
  const spineSet = new Set(spine.map((n) => n.id));

  const parents = new Map<number, number[]>();
  const children = new Map<number, number[]>();
  for (const e of dag.edges) {
    if (!parents.has(e.to)) parents.set(e.to, []);
    parents.get(e.to)!.push(e.from);
    if (!children.has(e.from)) children.set(e.from, []);
    children.get(e.from)!.push(e.to);
  }

  // Branch sides, top-down, balanced by cumulative width per
  // generation so wide narrators count for more than narrow ones.
  const side = new Map<number, -1 | 0 | 1>();
  const sorted = [...dag.nodes].sort((a, b) => a.depth - b.depth || a.firstSeen - b.firstSeen || a.id - b.id);
  const layerSideWidth = new Map<number, { l: number; r: number }>();
  for (const n of sorted) {
    if (spineSet.has(n.id)) {
      side.set(n.id, 0);
      continue;
    }
    const parentSides = (parents.get(n.id) ?? []).map((p) => side.get(p) ?? 0).filter((s) => s !== 0);
    let s: -1 | 1;
    if (parentSides.length > 0 && parentSides.every((x) => x === parentSides[0])) {
      s = parentSides[0] as -1 | 1;
    } else {
      const widths = layerSideWidth.get(n.depth) ?? { l: 0, r: 0 };
      s = widths.l <= widths.r ? -1 : 1;
    }
    side.set(n.id, s);
    const widths = layerSideWidth.get(n.depth) ?? { l: 0, r: 0 };
    if (s < 0) widths.l += widthOf(n) + COL_GAP;
    else widths.r += widthOf(n) + COL_GAP;
    layerSideWidth.set(n.depth, widths);
  }

  // Order inside each generation: left branch, spine, right branch.
  // Two barycentre sweeps (down then up) reorder each branch by the
  // average position of its neighbours, which removes most crossings
  // while the spine stays pinned in the middle.
  const layers = new Map<number, number[]>();
  for (const n of sorted) {
    if (!layers.has(n.depth)) layers.set(n.depth, []);
    layers.get(n.depth)!.push(n.id);
  }
  const orderOf = (ids: number[]) => new Map(ids.map((id, i) => [id, i]));
  const barycentre = (id: number, neighbours: number[], neighbourOrder: Map<number, number>, fallback: number) => {
    const vals = neighbours.map((x) => neighbourOrder.get(x)).filter((v): v is number => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : fallback;
  };
  const sortLayer = (ids: number[], key: (id: number) => number) => {
    const left = ids.filter((id) => side.get(id) === -1).sort((a, b) => key(a) - key(b) || a - b);
    const mid = ids.filter((id) => side.get(id) === 0).sort((a, b) => (byId.get(a)?.firstSeen ?? 0) - (byId.get(b)?.firstSeen ?? 0) || a - b);
    const right = ids.filter((id) => side.get(id) === 1).sort((a, b) => key(a) - key(b) || a - b);
    return [...left, ...mid, ...right];
  };
  const depths = [...layers.keys()].sort((a, b) => a - b);
  for (const d of depths) layers.set(d, sortLayer(layers.get(d)!, (id) => byId.get(id)?.firstSeen ?? id));
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let i = 1; i < depths.length; i++) {
      const prevOrder = orderOf(layers.get(depths[i - 1])!);
      const cur = layers.get(depths[i])!;
      const curOrder = orderOf(cur);
      layers.set(depths[i], sortLayer(cur, (id) => barycentre(id, parents.get(id) ?? [], prevOrder, curOrder.get(id) ?? 0)));
    }
    for (let i = depths.length - 2; i >= 0; i--) {
      const nextOrder = orderOf(layers.get(depths[i + 1])!);
      const cur = layers.get(depths[i])!;
      const curOrder = orderOf(cur);
      layers.set(depths[i], sortLayer(cur, (id) => barycentre(id, children.get(id) ?? [], nextOrder, curOrder.get(id) ?? 0)));
    }
  }

  return { spineIds: spine.map((n) => n.id), spineSet, side, layers };
}

export function buildElkGraph(dag: FamilyDag, widthOf: WidthOf) {
  const backbone = computeBackbone(dag, widthOf);
  const ordered: DagNode[] = [];
  const byId = new Map(dag.nodes.map((n) => [n.id, n]));
  for (const d of [...backbone.layers.keys()].sort((a, b) => a - b)) {
    for (const id of backbone.layers.get(d)!) ordered.push(byId.get(id)!);
  }
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.partitioning.activate": "true",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.spacing.nodeNode": "30",
      "elk.layered.spacing.nodeNodeBetweenLayers": "66",
      "elk.spacing.edgeNode": "20",
      "elk.spacing.edgeEdge": "14",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
      "elk.layered.spacing.edgeNodeBetweenLayers": "20",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.crossingMinimization.thoroughness": "12",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.nodePlacement.bk.fixedAlignment": "CENTER",
      "elk.layered.nodePlacement.bk.edgeStraightening": "IMPROVE_STRAIGHTNESS",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.randomSeed": "1",
    },
    children: ordered.map((n) => ({
      id: String(n.id),
      width: widthOf(n),
      height: NODE_H,
      layoutOptions: { "elk.partitioning.partition": String(n.depth) },
    })),
    edges: dag.edges.map((e) => ({
      id: edgeKey(e.from, e.to),
      sources: [String(e.from)],
      targets: [String(e.to)],
    })),
  };
}

/** One orthogonal edge: down from the teacher, across a shared
 *  channel, down into the student, with rounded corners. `channelY`
 *  is the horizontal segment's y; edges sharing a teacher or a
 *  student share their vertical segments, which is the bundling. */
export function orthogonalPath(x1: number, y1: number, x2: number, y2: number, channelY: number): string {
  if (Math.abs(x2 - x1) < 0.5) return `M ${x1} ${y1} L ${x2} ${y2}`;
  const r = Math.min(9, Math.abs(channelY - y1) / 2, Math.abs(y2 - channelY) / 2, Math.abs(x2 - x1) / 2);
  const dir = x2 > x1 ? 1 : -1;
  return [
    `M ${x1} ${y1}`,
    `L ${x1} ${channelY - r}`,
    `Q ${x1} ${channelY}, ${x1 + dir * r} ${channelY}`,
    `L ${x2 - dir * r} ${channelY}`,
    `Q ${x2} ${channelY}, ${x2} ${channelY + r}`,
    `L ${x2} ${y2}`,
  ].join(" ");
}

/** Emit an orthogonal polyline through `points` with rounded
 *  corners. Consecutive duplicate/collinear points are collapsed. */
function polylinePath(points: { x: number; y: number }[], gaps?: Gap[]): string {
  const pts: { x: number; y: number }[] = [];
  for (const p of points) {
    const last = pts[pts.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    pts.push(p);
  }
  // Collapse collinear middles.
  for (let i = pts.length - 2; i >= 1; i--) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    if ((Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01) || (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01)) {
      pts.splice(i, 1);
    }
  }
  if (pts.length < 2) return "";
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const gap = gaps?.find((g) => cur.y > g.top && cur.y < g.bottom);
    const cap = gap ? Math.min(cur.y - gap.top, gap.bottom - cur.y) : 8;
    const r = Math.min(cap, 8, Math.hypot(cur.x - prev.x, cur.y - prev.y) / 2, Math.hypot(next.x - cur.x, next.y - cur.y) / 2);
    const inX = cur.x - Math.sign(cur.x - prev.x) * r;
    const inY = cur.y - Math.sign(cur.y - prev.y) * r;
    const outX = cur.x + Math.sign(next.x - cur.x) * r;
    const outY = cur.y + Math.sign(next.y - cur.y) * r;
    d += ` L ${inX} ${inY} Q ${cur.x} ${cur.y}, ${outX} ${outY}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

interface Box {
  id: number;
  x: number;
  y: number;
  w: number;
}

interface Gap {
  top: number;
  bottom: number;
}

/** Gaps between sub-rows and bands, derived from placed positions:
 *  every horizontal band of free space between one sub-row's bottom
 *  and the next sub-row's top. */
function computeGaps(pos: Map<number, { x: number; y: number; w: number }>): { subRowYs: number[]; gaps: Gap[]; gapBelow: Map<number, Gap>; gapAbove: Map<number, Gap> } {
  const subRowYs = [...new Set([...pos.values()].map((p) => p.y))].sort((a, b) => a - b);
  const gaps: Gap[] = [];
  for (let i = 0; i + 1 < subRowYs.length; i++) {
    gaps.push({ top: subRowYs[i] + NODE_H, bottom: subRowYs[i + 1] });
  }
  const gapBelow = new Map<number, Gap>();
  const gapAbove = new Map<number, Gap>();
  for (const [id, p] of pos) {
    const below = gaps.find((g) => Math.abs(g.top - (p.y + NODE_H)) < 0.01);
    gapBelow.set(id, below ?? { top: p.y + NODE_H, bottom: p.y + NODE_H + ROW_GAP });
    const above = gaps.find((g) => Math.abs(g.bottom - p.y) < 0.01);
    gapAbove.set(id, above ?? { top: p.y - ROW_GAP, bottom: p.y });
  }
  return { subRowYs, gaps, gapBelow, gapAbove };
}

export type RouterMode = "orthogonal" | "simple" | "spline";

/** Route every recorded edge. "orthogonal" is the shipped router:
 *  channel in the gap below the teacher's sub-row (bundled per
 *  student), a vertical drop whose x is searched through gutter
 *  candidates so it never crosses a narrator box, then an approach
 *  channel in the gap above the student's sub-row. "simple" is the
 *  pre-sub-row router (one channel above the student, drop at the
 *  student's centre) and "spline" a plain cubic; both exist so the
 *  test suite can compare crossings, overlaps, and path length on
 *  identical positions. */
export function buildEdgePaths(
  dag: FamilyDag,
  pos: Map<number, { x: number; y: number; w: number }>,
  mode: RouterMode
): Map<string, string> {
  const paths = new Map<string, string>();
  const boxes: Box[] = [...pos.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y, w: p.w }));
  const { gaps, gapBelow, gapAbove } = computeGaps(pos);
  const centre = (id: number) => pos.get(id)!.x + pos.get(id)!.w / 2;

  if (mode === "spline") {
    for (const e of dag.edges) {
      const a = pos.get(e.from)!;
      const b = pos.get(e.to)!;
      const x1 = centre(e.from);
      const y1 = a.y + NODE_H;
      const x2 = centre(e.to);
      const y2 = b.y;
      const dy = Math.max(24, (y2 - y1) / 2);
      paths.set(edgeKey(e.from, e.to), `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`);
    }
    return paths;
  }

  // Spread channels inside a gap: one per student, ordered by the
  // student's centre so channels do not cross each other needlessly.
  const spreadInGap = (gap: Gap, targets: number[]): Map<number, number> => {
    const sorted = [...targets].sort((a, b) => centre(a) - centre(b) || a - b);
    const m = new Map<number, number>();
    sorted.forEach((to, i) => {
      m.set(to, gap.top + ((i + 1) / (sorted.length + 1)) * (gap.bottom - gap.top));
    });
    return m;
  };

  // Approach channels: one per student in the gap above his sub-row.
  const approachOf = new Map<number, number>();
  {
    const byGap = new Map<string, { gap: Gap; targets: Set<number> }>();
    for (const e of dag.edges) {
      const gap = gapAbove.get(e.to)!;
      const key = `${gap.top}`;
      if (!byGap.has(key)) byGap.set(key, { gap, targets: new Set() });
      byGap.get(key)!.targets.add(e.to);
    }
    for (const { gap, targets } of byGap.values()) {
      for (const [to, y] of spreadInGap(gap, [...targets])) approachOf.set(to, y);
    }
  }

  if (mode === "simple") {
    for (const e of dag.edges) {
      const a = pos.get(e.from)!;
      const b = pos.get(e.to)!;
      paths.set(edgeKey(e.from, e.to), orthogonalPath(centre(e.from), a.y + NODE_H, centre(e.to), b.y, approachOf.get(e.to)!));
    }
    return paths;
  }

  // Lane slots inside a gap. Approach lanes are shared per student
  // (the bundling); intermediate gap lanes are shared per
  // (gap, student). Slots are chosen greedily to minimise crossings.
  const LANE_SLOTS = 7;
  const slotY = (gap: Gap, slot: number) => gap.top + ((slot + 1) / (LANE_SLOTS + 1)) * (gap.bottom - gap.top);
  const approachLane = new Map<number, number>();
  const gapLane = new Map<string, number>();

  const boxesByRow = new Map<number, Box[]>();
  for (const box of boxes) {
    if (!boxesByRow.has(box.y)) boxesByRow.set(box.y, []);
    boxesByRow.get(box.y)!.push(box);
  }
  /** Clear x intervals for crossing one sub-row: x ranges that pass
   *  between its narrator boxes with 2px clearance. Always non-empty
   *  (the margins beyond the outermost boxes are clear). */
  const clearIntervals = (rowY: number, from: number, to: number): [number, number][] => {
    const blocked = (boxesByRow.get(rowY) ?? [])
      .filter((b) => b.id !== from && b.id !== to)
      .map((b) => [b.x - 2, b.x + b.w + 2] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    const intervals: [number, number][] = [];
    let cursor = -Infinity;
    for (const [b1, b2] of blocked) {
      if (b1 > cursor) intervals.push([cursor, b1]);
      cursor = Math.max(cursor, b2);
    }
    intervals.push([cursor, Infinity]);
    return intervals;
  };
  const clampToIntervals = (x: number, intervals: [number, number][]): number[] => {
    const out: number[] = [];
    for (const [lo, hi] of intervals) {
      const c = Math.min(Math.max(x, lo === -Infinity ? x : lo + 1), hi === Infinity ? x : hi - 1);
      if (c > lo && c < hi) out.push(c);
      if (lo !== -Infinity && hi !== Infinity) out.push((lo + hi) / 2);
    }
    return out;
  };

  // Route in a deterministic order. Each edge descends gap by gap:
  // in every gap it may shift x on a lane slot, and it crosses each
  // intervening sub-row at an x that clears that sub-row's boxes —
  // so no vertical ever passes through a narrator, even when no
  // single straight drop exists. Choices minimise crossings against
  // edges already routed, then horizontal travel.
  const ordered = [...dag.edges].sort(
    (a, b) => pos.get(a.from)!.y - pos.get(b.from)!.y || centre(a.to) - centre(b.to) || centre(a.from) - centre(b.from) || a.from - b.from || a.to - b.to
  );
  const routedSegments: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const segmentsOf = (pts: { x: number; y: number }[]) => {
    const segs: { x1: number; y1: number; x2: number; y2: number }[] = [];
    for (let i = 0; i + 1 < pts.length; i++) segs.push({ x1: pts[i].x, y1: pts[i].y, x2: pts[i + 1].x, y2: pts[i + 1].y });
    return segs;
  };

  for (const e of ordered) {
    const a = pos.get(e.from)!;
    const b = pos.get(e.to)!;
    const x1 = centre(e.from);
    const y1 = a.y + NODE_H;
    const x2 = centre(e.to);
    const y2 = b.y;
    // Gaps the edge passes through, top to bottom: the gap below
    // the teacher's sub-row first, the gap above the student's last.
    const edgeGaps = gaps.filter((g) => g.top >= y1 - 0.01 && g.bottom <= y2 + 0.01);
    const pts: { x: number; y: number }[] = [{ x: x1, y: y1 }];
    let curX = x1;
    edgeGaps.forEach((gap, gi) => {
      const isLast = gi === edgeGaps.length - 1;
      const subRowBelow = gap.bottom; // y of the sub-row under this gap (the student's, when last)
      const laneKey = `${gap.top}:${e.to}`;
      const sharedSlot = isLast ? approachLane.get(e.to) : gapLane.get(laneKey);
      const slots = sharedSlot != null ? [sharedSlot] : [...Array(LANE_SLOTS).keys()];
      // Candidate crossing x for the sub-row below this gap (none
      // needed after the last gap: the edge enters the student).
      let crossCandidates: number[];
      if (isLast) {
        crossCandidates = [x2];
      } else {
        const intervals = clearIntervals(subRowBelow, e.from, e.to);
        const raw = [...clampToIntervals(curX, intervals), ...clampToIntervals(x2, intervals), ...clampToIntervals(x1, intervals)];
        crossCandidates = [...new Set(raw.map((c) => Math.round(c * 10) / 10))];
      }
      let best: { cx: number; slot: number; crossings: number; travel: number } | null = null;
      for (const cx of crossCandidates) {
        for (const slot of slots) {
          const laneY = slotY(gap, slot);
          const trial = [...pts, { x: curX, y: laneY }, { x: cx, y: laneY }];
          const crossings = countSegmentCrossings(segmentsOf(trial.slice(-2)), routedSegments);
          const travel = Math.abs(cx - curX);
          if (!best || crossings < best.crossings || (crossings === best.crossings && travel < best.travel)) {
            best = { cx, slot, crossings, travel };
          }
        }
      }
      const chosen = best!;
      if (sharedSlot == null) {
        if (isLast) approachLane.set(e.to, chosen.slot);
        else gapLane.set(laneKey, chosen.slot);
      }
      const laneY = slotY(gap, chosen.slot);
      pts.push({ x: curX, y: laneY }, { x: chosen.cx, y: laneY });
      curX = chosen.cx;
    });
    pts.push({ x: x2, y: y2 });
    routedSegments.push(...segmentsOf(pts));
    // Corner radii are capped by distance to the gap edges inside
    // polylinePath, so a rounded turn never leaves its channel.
    paths.set(edgeKey(e.from, e.to), polylinePath(pts, gaps));
  }
  return paths;
}

function routeEdges(
  dag: FamilyDag,
  pos: Map<number, { x: number; y: number; w: number }>
): Map<string, string> {
  return buildEdgePaths(dag, pos, "orthogonal");
}

/** Crossing reduction with the spine pinned. Spine narrators keep
 *  their slots in each generation; every other narrator may move
 *  among the remaining slots (including across the spine) when that
 *  untangles edges — a compiler who heard from both branches cannot
 *  avoid crossings from the wrong side. Barycentre reordering plus
 *  adjacent-swap hill climbing, starting from ELK's order when
 *  available. Deterministic and bounded. Spine-less generations
 *  split at the axis by width: the split index minimises the
 *  left/right total-width difference. */
function refineOrder(
  dag: FamilyDag,
  backbone: Backbone,
  initial: Map<number, number[]>,
  widthOf: WidthOf
): { layers: Map<number, number[]>; side: Map<number, -1 | 0 | 1> } {
  const layers = new Map([...initial.entries()].map(([d, ids]) => [d, [...ids]]));
  const depths = [...layers.keys()].sort((a, b) => a - b);
  const depthOf = new Map(dag.nodes.map((n) => [n.id, n.depth]));
  const byId = new Map(dag.nodes.map((n) => [n.id, n]));
  const adjEdges = dag.edges.filter((e) => (depthOf.get(e.to) ?? 0) === (depthOf.get(e.from) ?? 0) + 1);
  const orderIndex = () => {
    const m = new Map<number, number>();
    for (const ids of layers.values()) ids.forEach((id, i) => m.set(id, i));
    return m;
  };
  const crossingsBetween = (dFrom: number, idx: Map<number, number>) => {
    const edges = adjEdges.filter((e) => depthOf.get(e.from) === dFrom);
    let c = 0;
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length; j++) {
        const a = edges[i];
        const b = edges[j];
        if (a.from === b.from || a.to === b.to) continue;
        if ((idx.get(a.from)! - idx.get(b.from)!) * (idx.get(a.to)! - idx.get(b.to)!) < 0) c++;
      }
    }
    return c;
  };
  const localCost = (depth: number, idx: Map<number, number>) =>
    crossingsBetween(depth - 1, idx) + crossingsBetween(depth, idx);

  const neighbours = new Map<number, number[]>();
  for (const e of adjEdges) {
    if (!neighbours.has(e.from)) neighbours.set(e.from, []);
    if (!neighbours.has(e.to)) neighbours.set(e.to, []);
    neighbours.get(e.from)!.push(e.to);
    neighbours.get(e.to)!.push(e.from);
  }
  const resortLayer = (d: number) => {
    const idx = orderIndex();
    const norm = (id: number) => {
      const layer = layers.get(depthOf.get(id)!)!;
      return layer.length > 1 ? idx.get(id)! / (layer.length - 1) : 0.5;
    };
    const key = (id: number) => {
      const vals = (neighbours.get(id) ?? []).map(norm);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : norm(id);
    };
    const ids = layers.get(d)!;
    const free = ids.filter((id) => !backbone.spineSet.has(id)).sort((a, b) => key(a) - key(b) || a - b);
    let fi = 0;
    layers.set(d, ids.map((id) => (backbone.spineSet.has(id) ? id : free[fi++])));
  };
  const hillClimb = () => {
    for (let iter = 0; iter < 300; iter++) {
      let improved = false;
      for (const d of depths) {
        const ids = layers.get(d)!;
        for (let i = 0; i + 1 < ids.length; i++) {
          if (backbone.spineSet.has(ids[i]) || backbone.spineSet.has(ids[i + 1])) continue;
          const before = localCost(d, orderIndex());
          [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
          if (localCost(d, orderIndex()) < before) {
            improved = true;
          } else {
            [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
          }
        }
      }
      if (!improved) break;
    }
  };
  for (let pass = 0; pass < 4; pass++) {
    for (const d of depths) resortLayer(d);
    hillClimb();
  }

  // Derive branch sides from the final order: narrators before the
  // first spine slot are the left branch, after the last spine slot
  // the right branch. Spine-less generations split at the axis by
  // total width, so their branches stay balanced around it.
  const side = new Map<number, -1 | 0 | 1>();
  for (const d of depths) {
    const ids = layers.get(d)!;
    const spineIdx = ids.map((id, i) => (backbone.spineSet.has(id) ? i : -1)).filter((i) => i >= 0);
    let split = ids.length;
    if (spineIdx.length === 0) {
      const total = ids.reduce((a, id) => a + widthOf(byId.get(id)!) + COL_GAP, 0);
      let acc = 0;
      let bestDiff = Infinity;
      split = Math.ceil(ids.length / 2);
      for (let i = 0; i <= ids.length; i++) {
        const diff = Math.abs(total - 2 * acc);
        if (diff < bestDiff) {
          bestDiff = diff;
          split = i;
        }
        if (i < ids.length) acc += widthOf(byId.get(ids[i])!) + COL_GAP;
      }
    }
    ids.forEach((id, i) => {
      if (backbone.spineSet.has(id)) side.set(id, 0);
      else if (spineIdx.length > 0) side.set(id, i < spineIdx[0] ? -1 : i > spineIdx[spineIdx.length - 1] ? 1 : 0);
      else side.set(id, i < split ? -1 : 1);
    });
  }
  return { layers, side };
}

/** Split one branch's ordered narrators into k contiguous groups
 *  whose widths are as equal as possible (balanced partition by
 *  cumulative width, order preserved). */
function partitionBranch(ids: number[], widths: Map<number, number>, k: number, budget: number): number[][] {
  if (ids.length === 0) return [];
  const groups: number[][] = [];
  let idx = 0;
  for (let g = 0; g < k && idx < ids.length; g++) {
    const groupsLeft = k - g;
    const remaining = ids.slice(idx).reduce((a, id) => a + widths.get(id)! + COL_GAP, 0);
    const target = remaining / groupsLeft;
    const group: number[] = [];
    let groupW = 0;
    while (idx < ids.length) {
      const w = widths.get(ids[idx])! + COL_GAP;
      const nodesLeftAfter = ids.length - idx - 1;
      // Hard cap: never exceed the side budget while later groups
      // can still take the remaining narrators.
      if (group.length > 0 && groupsLeft > 1 && groupW + w > budget + COL_GAP && nodesLeftAfter >= groupsLeft - 1) break;
      if (group.length > 0 && groupsLeft > 1 && groupW + w > target && Math.abs(groupW + w - target) > Math.abs(groupW - target)) break;
      group.push(ids[idx]);
      groupW += w;
      idx++;
      if (groupsLeft === 1) continue;
      if (groupW >= target) break;
    }
    groups.push(group);
  }
  return groups;
}

export interface BandInfo {
  depth: number;
  y: number;
  height: number;
  subRowYs: number[];
  /** Widest sub-row width on each branch. */
  leftWidth: number;
  rightWidth: number;
  /** Total branch width (all narrators + gaps) on each side. */
  leftTotal: number;
  rightTotal: number;
}

/** Place one generation band around the spine axis (raw space has
 *  the axis at x = 0). The spine block sits centred on the axis in
 *  the band's first sub-row. Each branch wraps into sub-rows under
 *  a width budget: k = ceil(branchWidth / sideBudget) contiguous
 *  groups balanced by cumulative width, left groups right-aligned
 *  toward the axis, right groups left-aligned from it. */
function placeBand(
  depth: number,
  ordered: number[],
  side: Map<number, -1 | 0 | 1>,
  widths: Map<number, number>,
  bandTop: number
): { pos: Map<number, { x: number; y: number; w: number }>; band: BandInfo } {
  const pos = new Map<number, { x: number; y: number; w: number }>();
  const left = ordered.filter((id) => side.get(id) === -1);
  const mid = ordered.filter((id) => side.get(id) === 0);
  const right = ordered.filter((id) => side.get(id) === 1);
  const midW = mid.reduce((a, id) => a + widths.get(id)!, 0) + COL_GAP * Math.max(0, mid.length - 1);
  const sideBudget = Math.max(160, (BAND_TARGET_WIDTH - midW - (mid.length ? 2 * COL_GAP : COL_GAP)) / 2);
  const branchGroups = (ids: number[]) => {
    if (ids.length === 0) return [];
    const totalW = ids.reduce((a, id) => a + widths.get(id)!, 0) + COL_GAP * (ids.length - 1);
    const budget = Math.max(sideBudget, Math.max(...ids.map((id) => widths.get(id)!)));
    const k = Math.min(ids.length, Math.max(1, Math.ceil(totalW / budget)));
    return partitionBranch(ids, widths, k, budget);
  };
  const leftGroups = branchGroups(left);
  const rightGroups = branchGroups(right);
  const subRows = Math.max(1, leftGroups.length, rightGroups.length);
  const subRowYs = Array.from({ length: subRows }, (_, r) => bandTop + r * (NODE_H + SUBROW_GAP));
  const groupWidth = (g: number[]) => g.reduce((a, id) => a + widths.get(id)!, 0) + COL_GAP * Math.max(0, g.length - 1);

  // Spine block: first sub-row, centred on the axis.
  let x = -midW / 2;
  for (const id of mid) {
    const w = widths.get(id)!;
    pos.set(id, { x, y: subRowYs[0], w });
    x += w + COL_GAP;
  }
  const rightStart = mid.length ? midW / 2 + COL_GAP : COL_GAP / 2;
  rightGroups.forEach((group, r) => {
    let gx = rightStart;
    for (const id of group) {
      const w = widths.get(id)!;
      pos.set(id, { x: gx, y: subRowYs[r], w });
      gx += w + COL_GAP;
    }
  });
  const leftEnd = mid.length ? -midW / 2 - COL_GAP : -COL_GAP / 2;
  leftGroups.forEach((group, r) => {
    let gx = leftEnd - groupWidth(group);
    for (const id of group) {
      const w = widths.get(id)!;
      pos.set(id, { x: gx, y: subRowYs[r], w });
      gx += w + COL_GAP;
    }
  });

  const height = subRows * NODE_H + (subRows - 1) * SUBROW_GAP;
  return {
    pos,
    band: {
      depth,
      y: bandTop,
      height,
      subRowYs,
      leftWidth: leftGroups.length ? Math.max(...leftGroups.map(groupWidth)) : 0,
      rightWidth: rightGroups.length ? Math.max(...rightGroups.map(groupWidth)) : 0,
      leftTotal: left.length ? left.reduce((a, id) => a + widths.get(id)!, 0) + COL_GAP * (left.length - 1) : 0,
      rightTotal: right.length ? right.reduce((a, id) => a + widths.get(id)!, 0) + COL_GAP * (right.length - 1) : 0,
    },
  };
}

/** Place every generation band top to bottom; later bands shift
 *  down by accumulated band heights, so transmission order is
 *  preserved exactly. */
function placeBands(
  dag: FamilyDag,
  backbone: Backbone,
  layers: Map<number, number[]>,
  widthOf: WidthOf
): { pos: Map<number, { x: number; y: number; w: number }>; bands: BandInfo[] } {
  const widths = new Map(dag.nodes.map((n) => [n.id, widthOf(n)]));
  const pos = new Map<number, { x: number; y: number; w: number }>();
  const bands: BandInfo[] = [];
  let bandTop = PAD;
  for (const [depth, ordered] of [...layers.entries()].sort((a, b) => a[0] - b[0])) {
    const placed = placeBand(depth, ordered, backbone.side, widths, bandTop);
    for (const [id, p] of placed.pos) pos.set(id, p);
    bands.push(placed.band);
    bandTop += placed.band.height + ROW_GAP;
  }
  return { pos, bands };
}

/** Derive branch sides from a generation sequence: narrators before
 *  the first spine slot are the left branch, after the last spine
 *  slot the right branch; spine-less generations split by width. */
function deriveSide(
  ids: number[],
  spineSet: Set<number>,
  widths: Map<number, number>
): Map<number, -1 | 0 | 1> {
  const side = new Map<number, -1 | 0 | 1>();
  const spineIdx = ids.map((id, i) => (spineSet.has(id) ? i : -1)).filter((i) => i >= 0);
  let split = ids.length;
  if (spineIdx.length === 0) {
    const total = ids.reduce((a, id) => a + widths.get(id)! + COL_GAP, 0);
    let acc = 0;
    let bestDiff = Infinity;
    split = Math.ceil(ids.length / 2);
    for (let i = 0; i <= ids.length; i++) {
      const diff = Math.abs(total - 2 * acc);
      if (diff < bestDiff) {
        bestDiff = diff;
        split = i;
      }
      if (i < ids.length) acc += widths.get(ids[i])! + COL_GAP;
    }
  }
  ids.forEach((id, i) => {
    if (spineSet.has(id)) side.set(id, 0);
    else if (spineIdx.length > 0) side.set(id, i < spineIdx[0] ? -1 : i > spineIdx[spineIdx.length - 1] ? 1 : 0);
    else side.set(id, i < split ? -1 : 1);
  });
  return side;
}

/** Wrap-aware ordering refinement. The sequence-level refinement
 *  cannot see that wrapping changes node centres, so after the
 *  bands are placed we run a bounded local search per band:
 *  adjacent swaps and relocations of free narrators (spine slots
 *  never move), scored by centre-inversion crossings against the
 *  neighbouring generations using the actual wrapped positions.
 *  Deterministic; keeps the best improving move each pass. */
function wrapAwareRefine(
  dag: FamilyDag,
  backbone: Backbone,
  layers: Map<number, number[]>,
  widthOf: WidthOf
): { layers: Map<number, number[]>; side: Map<number, -1 | 0 | 1> } {
  const widths = new Map(dag.nodes.map((n) => [n.id, widthOf(n)]));
  const depthOf = new Map(dag.nodes.map((n) => [n.id, n.depth]));
  const depths = [...layers.keys()].sort((a, b) => a - b);
  const seq = new Map([...layers.entries()].map(([d, ids]) => [d, [...ids]]));
  const sideAll = new Map<number, -1 | 0 | 1>();
  for (const d of depths) for (const [id, s] of deriveSide(seq.get(d)!, backbone.spineSet, widths)) sideAll.set(id, s);

  const bandPos = new Map<number, Map<number, { x: number; y: number; w: number }>>();
  const placeAll = () => {
    let top = PAD;
    for (const d of depths) {
      const placed = placeBand(d, seq.get(d)!, sideAll, widths, top);
      bandPos.set(d, placed.pos);
      top += placed.band.height + ROW_GAP;
    }
  };
  placeAll();

  const centre = (id: number) => {
    const p = bandPos.get(depthOf.get(id)!)!.get(id)!;
    return p.x + p.w / 2;
  };
  const pairCost = (dFrom: number): number => {
    const edges = dag.edges.filter((e) => depthOf.get(e.from) === dFrom && depthOf.get(e.to) === dFrom + 1);
    let c = 0;
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length; j++) {
        const a = edges[i];
        const b = edges[j];
        if (a.from === b.from || a.to === b.to) continue;
        if ((centre(a.from) - centre(b.from)) * (centre(a.to) - centre(b.to)) < 0) c++;
      }
    }
    return c;
  };
  const bandCost = (d: number) => pairCost(d - 1) + pairCost(d);

  const trySequence = (d: number, candidate: number[]): number => {
    const savedSeq = seq.get(d)!;
    const savedSide = new Map(sideAll);
    const savedPos = bandPos.get(d)!;
    seq.set(d, candidate);
    for (const [id, s] of deriveSide(candidate, backbone.spineSet, widths)) sideAll.set(id, s);
    bandPos.set(d, placeBand(d, candidate, sideAll, widths, 0).pos);
    const cost = bandCost(d);
    seq.set(d, savedSeq);
    sideAll.clear();
    for (const [k, v] of savedSide) sideAll.set(k, v);
    bandPos.set(d, savedPos);
    return cost;
  };

  for (let pass = 0; pass < 8; pass++) {
    let improvedAny = false;
    for (const d of depths) {
      const ids = seq.get(d)!;
      if (ids.length < 2) continue;
      let bestCost = bandCost(d);
      let bestSeq: number[] | null = null;
      // Adjacent swaps of free narrators.
      for (let i = 0; i + 1 < ids.length; i++) {
        if (backbone.spineSet.has(ids[i]) || backbone.spineSet.has(ids[i + 1])) continue;
        const cand = [...ids];
        [cand[i], cand[i + 1]] = [cand[i + 1], cand[i]];
        const cost = trySequence(d, cand);
        if (cost < bestCost) {
          bestCost = cost;
          bestSeq = cand;
        }
      }
      // Relocations: move one free narrator to another slot.
      for (let i = 0; i < ids.length; i++) {
        if (backbone.spineSet.has(ids[i])) continue;
        for (let j = 0; j < ids.length; j++) {
          if (j === i) continue;
          const cand = [...ids];
          const [moved] = cand.splice(i, 1);
          cand.splice(j, 0, moved);
          const cost = trySequence(d, cand);
          if (cost < bestCost) {
            bestCost = cost;
            bestSeq = cand;
          }
        }
      }
      if (bestSeq) {
        seq.set(d, bestSeq);
        for (const [id, s] of deriveSide(bestSeq, backbone.spineSet, widths)) sideAll.set(id, s);
        bandPos.set(d, placeBand(d, bestSeq, sideAll, widths, 0).pos);
        improvedAny = true;
      }
    }
    if (!improvedAny) break;
  }
  return { layers: seq, side: sideAll };
}

function finalize(
  dag: FamilyDag,
  backbone: Backbone,
  placed: { pos: Map<number, { x: number; y: number; w: number }>; bands: BandInfo[] },
  engine: "elk" | "manual"
): MapLayout {
  let minX = Infinity;
  let maxX = -Infinity;
  let maxY = 0;
  for (const p of placed.pos.values()) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x + p.w);
    maxY = Math.max(maxY, p.y + NODE_H);
  }
  // Raw space has the spine axis at x = 0; shift into positive
  // canvas space with equal padding on both ends. The spine stays
  // exactly on its axis (spineX), wherever the branches end.
  const shift = -minX + PAD;
  const pos = new Map<number, { x: number; y: number; w: number }>();
  for (const [id, p] of placed.pos) pos.set(id, { x: p.x + shift, y: p.y, w: p.w });
  return {
    pos,
    width: maxX - minX + PAD * 2,
    height: maxY + PAD,
    edgePaths: routeEdges(dag, pos),
    engine,
    spineX: shift,
    spineIds: backbone.spineIds,
    rows: placed.bands,
    nodeH: NODE_H,
  };
}

export async function layoutWithElk(
  dag: FamilyDag,
  widthOf: WidthOf
): Promise<MapLayout> {
  const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
  const elk = new ELK();
  const backbone = computeBackbone(dag, widthOf);
  const graph = buildElkGraph(dag, widthOf);
  interface ElkLaidOut {
    children?: { id: string; x?: number }[];
  }
  const laid = (await elk.layout(graph as never)) as unknown as ElkLaidOut;
  const elkX = new Map<number, number>();
  for (const child of laid.children ?? []) elkX.set(Number(child.id), child.x ?? 0);
  if (elkX.size !== dag.nodes.length) throw new Error("ELK layout incomplete");
  // Start from ELK's crossing-minimised order, refine it with the
  // spine pinned, then place the bands backbone-first so the spine
  // is straight and dense generations wrap within the budget.
  const elkOrder = new Map(
    [...backbone.layers.entries()].map(([d, ids]) => [
      d,
      [...ids].sort((a, b) => (elkX.get(a) ?? 0) - (elkX.get(b) ?? 0) || a - b),
    ])
  );
  const refined = refineOrder(dag, backbone, elkOrder, widthOf);
  const wrapped = wrapAwareRefine(dag, backbone, refined.layers, widthOf);
  const refinedBackbone: Backbone = { ...backbone, side: wrapped.side, layers: wrapped.layers };
  const placed = placeBands(dag, refinedBackbone, wrapped.layers, widthOf);
  return finalize(dag, refinedBackbone, placed, "elk");
}

export function manualLayout(
  dag: FamilyDag,
  widthOf: WidthOf
): MapLayout {
  const backbone = computeBackbone(dag, widthOf);
  const refined = refineOrder(dag, backbone, backbone.layers, widthOf);
  const wrapped = wrapAwareRefine(dag, backbone, refined.layers, widthOf);
  const refinedBackbone: Backbone = { ...backbone, side: wrapped.side, layers: wrapped.layers };
  const placed = placeBands(dag, refinedBackbone, wrapped.layers, widthOf);
  return finalize(dag, refinedBackbone, placed, "manual");
}

export async function layoutFamilyDag(
  dag: FamilyDag,
  widthOf: WidthOf
): Promise<MapLayout> {
  try {
    return await layoutWithElk(dag, widthOf);
  } catch {
    return manualLayout(dag, widthOf);
  }
}

/** Stable identity for one family's layout: a hash of the family
 *  key (cluster + hadith + data version, when the caller knows it),
 *  the language (labels change widths), and the sorted node/edge
 *  sets. Two families with equal route and node counts still get
 *  different identities, so switching families always recomputes
 *  the layout and re-runs the initial spine focus. */
export function layoutIdentity(dag: FamilyDag, lang: string, familyKey?: string): string {
  const nodes = dag.nodes.map((n) => n.id).sort((a, b) => a - b).join(",");
  const edges = dag.edges.map((e) => `${e.from}>${e.to}`).sort().join(",");
  const s = `${familyKey ?? ""}|${lang}|${nodes}|${edges}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `fam-${(h >>> 0).toString(16)}`;
}

/** Edge crossings between adjacent generations, counted as order
 *  inversions of node centres. With sub-rows this remains a useful
 *  ordering-quality signal, but the visual crossing count is
 *  countSegmentCrossings over the drawn paths. */
export function countCrossings(dag: FamilyDag, layout: MapLayout): number {
  const byId = new Map(dag.nodes.map((n) => [n.id, n]));
  const centre = (id: number) => {
    const p = layout.pos.get(id)!;
    return p.x + p.w / 2;
  };
  let crossings = 0;
  const edges = dag.edges.filter((e) => (byId.get(e.to)?.depth ?? 0) === (byId.get(e.from)?.depth ?? 0) + 1);
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i];
      const b = edges[j];
      if (a.from === b.from || a.to === b.to) continue;
      if ((byId.get(a.from)?.depth ?? 0) !== (byId.get(b.from)?.depth ?? 0)) continue;
      const dFrom = centre(a.from) - centre(b.from);
      const dTo = centre(a.to) - centre(b.to);
      if (dFrom * dTo < 0) crossings++;
    }
  }
  return crossings;
}

type Seg = { x1: number; y1: number; x2: number; y2: number };

/** Parse an SVG path (M/L/Q/C, absolute) into polyline segments.
 *  Curves are sampled; corners are approximated by their endpoints,
 *  which is exact enough for crossing/overlap counting. */
export function pathSegments(d: string): Seg[] {
  const tokens = d.match(/[MLQC]|-?\d+(?:\.\d+)?/g) ?? [];
  const pts: { x: number; y: number }[] = [];
  let i = 0;
  let cmd = "";
  let cur = { x: 0, y: 0 };
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const tok = tokens[i];
    if (/[MLQC]/.test(tok)) {
      cmd = tok;
      i++;
      continue;
    }
    if (cmd === "M" || cmd === "L") {
      cur = { x: num(), y: num() };
      pts.push(cur);
      if (cmd === "M") cmd = "L";
    } else if (cmd === "Q") {
      num();
      num();
      cur = { x: num(), y: num() };
      pts.push(cur);
    } else if (cmd === "C") {
      const c1 = { x: num(), y: num() };
      const c2 = { x: num(), y: num() };
      const end = { x: num(), y: num() };
      for (let s = 1; s <= 16; s++) {
        const t = s / 16;
        const mt = 1 - t;
        pts.push({
          x: mt * mt * mt * cur.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * end.x,
          y: mt * mt * mt * cur.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * end.y,
        });
      }
      cur = end;
    } else {
      i++;
    }
  }
  const segs: Seg[] = [];
  for (let j = 0; j + 1 < pts.length; j++) segs.push({ x1: pts[j].x, y1: pts[j].y, x2: pts[j + 1].x, y2: pts[j + 1].y });
  return segs;
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** Proper interior crossing of two segments: they intersect at a
 *  point that is not an endpoint of either and are not collinear.
 *  Bundled trunks (collinear overlaps, T-junctions) do not count. */
function segmentsCross(a: Seg, b: Seg): boolean {
  const o1 = orient(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
  const o2 = orient(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
  const o3 = orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
  const o4 = orient(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
  const eps = 1e-9;
  return ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps));
}

/** Count proper crossings between two segment sets (used both for
 *  the greedy drop search and the layout metric). */
export function countSegmentCrossings(aSegs: Seg[], bSegs: Seg[]): number {
  let c = 0;
  for (const a of aSegs) for (const b of bSegs) if (segmentsCross(a, b)) c++;
  return c;
}

/** Visual crossings of the drawn paths: proper interior crossings
 *  between segments of different edges. */
export function countPathCrossings(dag: FamilyDag, layout: MapLayout): number {
  const perEdge = dag.edges.map((e) => pathSegments(layout.edgePaths.get(edgeKey(e.from, e.to)) ?? ""));
  let c = 0;
  for (let i = 0; i < perEdge.length; i++) {
    for (let j = i + 1; j < perEdge.length; j++) {
      c += countSegmentCrossings(perEdge[i], perEdge[j]);
    }
  }
  return c;
}

/** Edge/node overlaps: (edge, box) pairs where a drawn segment
 *  passes through a narrator box other than the edge's own teacher
 *  and student boxes. Zero means no line ever crosses a narrator. */
export function countEdgeNodeOverlaps(dag: FamilyDag, layout: MapLayout): number {
  const boxes: Box[] = [...layout.pos.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y, w: p.w }));
  const segHitsBox = (s: Seg, box: Box): boolean => {
    // Sample-free axis-aligned test with a small shrink so touching
    // a box edge does not count as passing through it.
    const shrink = 0.5;
    const bx1 = box.x + shrink;
    const bx2 = box.x + box.w - shrink;
    const by1 = box.y + shrink;
    const by2 = box.y + NODE_H - shrink;
    // Liang-Barsky clip against the shrunk box; overlap if the
    // clipped segment has positive length inside.
    const dx = s.x2 - s.x1;
    const dy = s.y2 - s.y1;
    let t0 = 0;
    let t1 = 1;
    const clip = (p: number, q: number): boolean => {
      if (Math.abs(p) < 1e-12) return q >= 0;
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
      return true;
    };
    if (!clip(-dx, s.x1 - bx1)) return false;
    if (!clip(dx, bx2 - s.x1)) return false;
    if (!clip(-dy, s.y1 - by1)) return false;
    if (!clip(dy, by2 - s.y1)) return false;
    return t1 - t0 > 1e-6 && Math.hypot(dx, dy) * (t1 - t0) > 0.5;
  };
  let overlaps = 0;
  for (const e of dag.edges) {
    const segs = pathSegments(layout.edgePaths.get(edgeKey(e.from, e.to)) ?? "");
    for (const box of boxes) {
      if (box.id === e.from || box.id === e.to) continue;
      if (segs.some((s) => segHitsBox(s, box))) overlaps++;
    }
  }
  return overlaps;
}

/** Total drawn path length across all edges. */
export function totalPathLength(layout: MapLayout): number {
  let total = 0;
  for (const d of layout.edgePaths.values()) {
    for (const s of pathSegments(d)) total += Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  }
  return Math.round(total);
}

/** Compare the three routers on identical positions: crossings,
 *  overlaps, and total path length. Used by tests to keep the
 *  shipped router honest. */
export function compareRouters(
  dag: FamilyDag,
  pos: Map<number, { x: number; y: number; w: number }>
): { mode: RouterMode; crossings: number; overlaps: number; length: number }[] {
  return (["orthogonal", "simple", "spline"] as RouterMode[]).map((mode) => {
    const edgePaths = buildEdgePaths(dag, pos, mode);
    const probe: MapLayout = {
      pos,
      width: 0,
      height: 0,
      edgePaths,
      engine: "manual",
      spineX: 0,
      spineIds: [],
      rows: [],
      nodeH: NODE_H,
    };
    return {
      mode,
      crossings: countPathCrossings(dag, probe),
      overlaps: countEdgeNodeOverlaps(dag, probe),
      length: totalPathLength(probe),
    };
  });
}

/** Spine deviation: per generation band, the distance from the
 *  spine block's centre to the axis. Zero means the spine is one
 *  straight vertical line (a band holding several spine narrators
 *  centres its block on the axis). */
export function spineDeviation(dag: FamilyDag, layout: MapLayout): number {
  const depthOf = new Map(dag.nodes.map((n) => [n.id, n.depth]));
  const byDepth = new Map<number, number[]>();
  for (const id of layout.spineIds) {
    const d = depthOf.get(id) ?? 0;
    if (!byDepth.has(d)) byDepth.set(d, []);
    byDepth.get(d)!.push(id);
  }
  let dev = 0;
  for (const ids of byDepth.values()) {
    const left = Math.min(...ids.map((id) => layout.pos.get(id)!.x));
    const right = Math.max(...ids.map((id) => layout.pos.get(id)!.x + layout.pos.get(id)!.w));
    dev = Math.max(dev, Math.abs((left + right) / 2 - layout.spineX));
  }
  return dev;
}
