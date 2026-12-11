// Backbone-first layout for the routes map.
//
// The family DAG is laid out around its common-link spine (the madar
// narrators every route passes through; the open hadith's own chain
// when a family has no single common link). Spine narrators sit on
// the centre axis, branches balance left and right of it, and rows
// are transmission generations: Companions at the top, compilers at
// the bottom.
//
// Primary path: ELK's layered algorithm with our generation depth
// pinned as partitions, backbone ordering fed in as the model order,
// and ORTHOGONAL edge routing (evaluated against SPLINES: orthogonal
// channels cross far less on wide families and read as transmission
// steps). After ELK places the nodes we straighten the spine onto
// one vertical axis, re-balance each row around it, and re-route the
// edges orthogonally with light bundling — edges leaving one teacher
// share a vertical trunk, edges entering one student share a final
// segment, and parallel channels are spread so lines do not overlap.
// Bundling only shares geometry; every drawn edge is a recorded
// teacher->student adjacency from the family DAG, nothing is merged
// or invented. If ELK cannot load or fails, a manual backbone layout
// (same ordering, barycentre sweeps) takes over so the map always
// renders. Everything is deterministic: fixed seed, stable ordering.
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
  /** Generation rows, for guides/labels: depth and the row's y. */
  rows: { depth: number; y: number }[];
  nodeH: number;
}

export const NODE_H = 60;
const ROW_GAP = 62;
const COL_GAP = 20;
const PAD = 28;
const edgeKey = (from: number, to: number) => `${from}-${to}`;

type DagNode = FamilyDag["nodes"][number];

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
 *  chain is the backbone instead, so the map still has a centre. */
export function computeBackbone(dag: FamilyDag): Backbone {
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

  // Branch sides, top-down: a narrator inherits the side of its
  // teachers when they agree; otherwise it joins the emptier side
  // of its generation, which keeps the two branches balanced.
  const side = new Map<number, -1 | 0 | 1>();
  const sorted = [...dag.nodes].sort((a, b) => a.depth - b.depth || a.firstSeen - b.firstSeen || a.id - b.id);
  const layerSideCount = new Map<number, { l: number; r: number }>();
  for (const n of sorted) {
    if (spineSet.has(n.id)) {
      side.set(n.id, 0);
      continue;
    }
    const parentSides = (parents.get(n.id) ?? []).map((p) => side.get(p) ?? 0).filter((s) => s !== 0);
    let s: -1 | 1;
    if (parentSides.length > 0 && parentSides.every((x) => x === parentSides[0])) {
      s = parentSides[0] as -1 | 1;
    } else if (parentSides.length > 0) {
      s = parentSides.reduce((a, b) => a + b, 0) >= 0 ? 1 : -1;
    } else {
      const counts = layerSideCount.get(n.depth) ?? { l: 0, r: 0 };
      s = counts.l <= counts.r ? -1 : 1;
    }
    side.set(n.id, s);
    const counts = layerSideCount.get(n.depth) ?? { l: 0, r: 0 };
    if (s < 0) counts.l++;
    else counts.r++;
    layerSideCount.set(n.depth, counts);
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

export function buildElkGraph(dag: FamilyDag, widthOf: (n: DagNode) => number) {
  const backbone = computeBackbone(dag);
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

function routeEdges(
  dag: FamilyDag,
  pos: Map<number, { x: number; y: number; w: number }>
): Map<string, string> {
  const paths = new Map<string, string>();
  // Group edges by the generation gap they cross; spread their
  // horizontal channels inside the gap so parallel lines stay apart.
  const byGap = new Map<number, FamilyDag["edges"]>();
  const byId = new Map(dag.nodes.map((n) => [n.id, n]));
  for (const e of dag.edges) {
    const gap = byId.get(e.from)?.depth ?? 0;
    if (!byGap.has(gap)) byGap.set(gap, []);
    byGap.get(gap)!.push(e);
  }
  for (const edges of byGap.values()) {
    // Bundle by student: every edge into the same narrator shares
    // one horizontal channel, so routes converge into a visible
    // trunk instead of crossing as separate lines. Channels are
    // spread across the gap in student order.
    const targets = [...new Set(edges.map((e) => e.to))].sort(
      (a, b) => pos.get(a)!.x - pos.get(b)!.x || a - b
    );
    const channelOf = new Map<number, number>();
    targets.forEach((to, i) => {
      const b = pos.get(to)!;
      const y2 = b.y;
      const y1 = y2 - ROW_GAP;
      const spread = targets.length > 1 ? (i / (targets.length - 1) - 0.5) * Math.min(34, ROW_GAP * 0.55) : 0;
      channelOf.set(to, (y1 + y2) / 2 + spread);
    });
    for (const e of edges) {
      const a = pos.get(e.from)!;
      const b = pos.get(e.to)!;
      const x1 = a.x + a.w / 2;
      const y1 = a.y + NODE_H;
      const x2 = b.x + b.w / 2;
      const y2 = b.y;
      paths.set(edgeKey(e.from, e.to), orthogonalPath(x1, y1, x2, y2, channelOf.get(e.to)!));
    }
  }
  return paths;
}


/** Crossing reduction with the spine pinned. Spine narrators keep
 *  their slots in each generation; every other narrator may move
 *  among the remaining slots (including across the spine) when that
 *  untangles edges — a compiler who heard from both branches cannot
 *  avoid crossings from the wrong side. Barycentre reordering plus
 *  adjacent-swap hill climbing, starting from ELK's order when
 *  available. Deterministic and bounded. */
function refineOrder(
  dag: FamilyDag,
  backbone: Backbone,
  initial: Map<number, number[]>,
  initialLeftCount: Map<number, number>
): { layers: Map<number, number[]>; side: Map<number, -1 | 0 | 1> } {
  const layers = new Map([...initial.entries()].map(([d, ids]) => [d, [...ids]]));
  const depths = [...layers.keys()].sort((a, b) => a - b);
  const depthOf = new Map(dag.nodes.map((n) => [n.id, n.depth]));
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
  // the right branch. Spine-less generations keep their initial
  // split point, so their branches stay balanced around the axis.
  const side = new Map<number, -1 | 0 | 1>();
  for (const d of depths) {
    const ids = layers.get(d)!;
    const spineIdx = ids.map((id, i) => (backbone.spineSet.has(id) ? i : -1)).filter((i) => i >= 0);
    ids.forEach((id, i) => {
      if (backbone.spineSet.has(id)) side.set(id, 0);
      else if (spineIdx.length > 0) side.set(id, i < spineIdx[0] ? -1 : i > spineIdx[spineIdx.length - 1] ? 1 : 0);
      else side.set(id, i < (initialLeftCount.get(d) ?? Math.ceil(ids.length / 2)) ? -1 : 1);
    });
  }
  return { layers, side };
}

/** Place each generation row around the spine axis: the spine block
 *  centred on the axis, the left branch ending before it, the right
 *  branch starting after it, preserving the refined order. Rows
 *  without a spine narrator split at the axis. Raw space has the
 *  spine axis at x = 0. */
function placeRows(
  dag: FamilyDag,
  backbone: Backbone,
  layers: Map<number, number[]>,
  widthOf: (n: DagNode) => number
): Map<number, { x: number; y: number; w: number }> {
  const byId = new Map(dag.nodes.map((n) => [n.id, n]));
  const pos = new Map<number, { x: number; y: number; w: number }>();
  for (const [depth, ordered] of [...layers.entries()].sort((a, b) => a[0] - b[0])) {
    const left = ordered.filter((id) => backbone.side.get(id) === -1);
    const mid = ordered.filter((id) => backbone.side.get(id) === 0);
    const right = ordered.filter((id) => backbone.side.get(id) === 1);
    const y = depth * (NODE_H + ROW_GAP) + PAD;
    const midW = mid.reduce((a, id) => a + widthOf(byId.get(id)!), 0) + COL_GAP * Math.max(0, mid.length - 1);
    let x = -midW / 2;
    for (const id of mid) {
      const w = widthOf(byId.get(id)!);
      pos.set(id, { x, y, w });
      x += w + COL_GAP;
    }
    let rightX = mid.length ? midW / 2 + COL_GAP : COL_GAP / 2;
    for (const id of right) {
      const w = widthOf(byId.get(id)!);
      pos.set(id, { x: rightX, y, w });
      rightX += w + COL_GAP;
    }
    let leftX = mid.length ? -midW / 2 - COL_GAP : -COL_GAP / 2;
    for (let i = left.length - 1; i >= 0; i--) {
      const w = widthOf(byId.get(left[i])!);
      leftX -= w;
      pos.set(left[i], { x: leftX, y, w });
      leftX -= COL_GAP;
    }
  }
  return pos;
}

function finalize(
  dag: FamilyDag,
  backbone: Backbone,
  raw: Map<number, { x: number; y: number; w: number }>,
  engine: "elk" | "manual"
): MapLayout {
  let minX = Infinity;
  let maxX = -Infinity;
  let maxY = 0;
  for (const p of raw.values()) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x + p.w);
    maxY = Math.max(maxY, p.y + NODE_H);
  }
  // Raw space has the spine axis at x = 0; shift into positive
  // canvas space with equal padding on both ends. The spine stays
  // exactly on its axis (spineX), wherever the branches end.
  const shift = -minX + PAD;
  const pos = new Map<number, { x: number; y: number; w: number }>();
  for (const [id, p] of raw) pos.set(id, { x: p.x + shift, y: p.y, w: p.w });
  const rows = [...backbone.layers.keys()]
    .sort((a, b) => a - b)
    .map((depth) => ({ depth, y: depth * (NODE_H + ROW_GAP) + PAD }));
  return {
    pos,
    width: maxX - minX + PAD * 2,
    height: maxY + PAD,
    edgePaths: routeEdges(dag, pos),
    engine,
    spineX: shift,
    spineIds: backbone.spineIds,
    rows,
    nodeH: NODE_H,
  };
}

export async function layoutWithElk(
  dag: FamilyDag,
  widthOf: (n: DagNode) => number
): Promise<MapLayout> {
  const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
  const elk = new ELK();
  const backbone = computeBackbone(dag);
  const graph = buildElkGraph(dag, widthOf);
  interface ElkLaidOut {
    children?: { id: string; x?: number }[];
  }
  const laid = (await elk.layout(graph as never)) as unknown as ElkLaidOut;
  const elkX = new Map<number, number>();
  for (const child of laid.children ?? []) elkX.set(Number(child.id), child.x ?? 0);
  if (elkX.size !== dag.nodes.length) throw new Error("ELK layout incomplete");
  // Start from ELK's crossing-minimised order, refine it with the
  // spine pinned, then re-place the rows backbone-first so the
  // spine is straight and the branches stay balanced.
  const elkOrder = new Map(
    [...backbone.layers.entries()].map(([d, ids]) => [
      d,
      [...ids].sort((a, b) => (elkX.get(a) ?? 0) - (elkX.get(b) ?? 0) || a - b),
    ])
  );
  const spineCentres = backbone.spineIds.map((id) => (elkX.get(id) ?? 0) + widthOf(dag.nodes.find((n) => n.id === id)!) / 2);
  const elkAxis = spineCentres.length ? [...spineCentres].sort((a, b) => a - b)[Math.floor(spineCentres.length / 2)] : 0;
  const initialLeftCount = new Map<number, number>();
  for (const [d, ids] of elkOrder) {
    initialLeftCount.set(d, ids.filter((id) => !backbone.spineSet.has(id) && (elkX.get(id) ?? 0) + widthOf(dag.nodes.find((n) => n.id === id)!) / 2 < elkAxis).length);
  }
  const refined = refineOrder(dag, backbone, elkOrder, initialLeftCount);
  const refinedBackbone: Backbone = { ...backbone, side: refined.side, layers: refined.layers };
  const raw = placeRows(dag, refinedBackbone, refined.layers, widthOf);
  return finalize(dag, refinedBackbone, raw, "elk");
}

export function manualLayout(
  dag: FamilyDag,
  widthOf: (n: DagNode) => number
): MapLayout {
  const backbone = computeBackbone(dag);
  const initialLeftCount = new Map<number, number>();
  for (const [d, ids] of backbone.layers) {
    initialLeftCount.set(d, ids.filter((id) => backbone.side.get(id) === -1).length);
  }
  const refined = refineOrder(dag, backbone, backbone.layers, initialLeftCount);
  const refinedBackbone: Backbone = { ...backbone, side: refined.side, layers: refined.layers };
  const raw = placeRows(dag, refinedBackbone, refined.layers, widthOf);
  return finalize(dag, refinedBackbone, raw, "manual");
}

export async function layoutFamilyDag(
  dag: FamilyDag,
  widthOf: (n: DagNode) => number
): Promise<MapLayout> {
  try {
    return await layoutWithElk(dag, widthOf);
  } catch {
    return manualLayout(dag, widthOf);
  }
}

/** Edge crossings between adjacent generations, counted as order
 *  inversions. Used by tests to prove the backbone ordering keeps
 *  crossings low; the map itself never draws an edge the DAG does
 *  not contain. */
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
