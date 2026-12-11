// Layout for the routes map. Primary path: ELK's layered algorithm
// (Sugiyama) with our generation depth pinned as partitions, so
// Companions stay on top and compilers at the bottom while ELK
// minimizes edge crossings inside each generation. The layout is
// deterministic (fixed seed, stable input order). If ELK cannot load
// or fails, a simple manual layered layout takes over so the map
// always renders.
import type { FamilyDag } from "./checks-core.mjs";

export interface MapLayout {
  pos: Map<number, { x: number; y: number; w: number }>;
  width: number;
  height: number;
  edgePaths: Map<string, string>;
  engine: "elk" | "manual";
}

const NODE_H = 40;
const edgeKey = (from: number, to: number) => `${from}-${to}`;

export function buildElkGraph(dag: FamilyDag, widthOf: (n: FamilyDag["nodes"][number]) => number) {
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.partitioning.activate": "true",
      "elk.edgeRouting": "SPLINES",
      "elk.spacing.nodeNode": "18",
      "elk.layered.spacing.nodeNodeBetweenLayers": "46",
      "elk.spacing.edgeNode": "14",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.randomSeed": "1",
    },
    children: dag.nodes.map((n) => ({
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

function smoothPath(points: { x: number; y: number }[]): string {
  if (points.length < 2) return "";
  if (points.length === 2) return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    d += ` Q ${points[i].x} ${points[i].y}, ${midX} ${midY}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export async function layoutWithElk(
  dag: FamilyDag,
  widthOf: (n: FamilyDag["nodes"][number]) => number
): Promise<MapLayout> {
  const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
  const elk = new ELK();
  const graph = buildElkGraph(dag, widthOf);
  interface ElkPoint { x: number; y: number }
  interface ElkLaidOut {
    width?: number;
    height?: number;
    children?: { id: string; x?: number; y?: number; width?: number }[];
    edges?: { id: string; sections?: { startPoint: ElkPoint; bendPoints?: ElkPoint[]; endPoint: ElkPoint }[] }[];
  }
  const laid = (await elk.layout(graph as never)) as unknown as ElkLaidOut;
  const pos = new Map<number, { x: number; y: number; w: number }>();
  for (const child of laid.children ?? []) {
    pos.set(Number(child.id), { x: child.x ?? 0, y: child.y ?? 0, w: child.width ?? widthOf(dag.nodes[0]) });
  }
  if (pos.size !== dag.nodes.length) throw new Error("ELK layout incomplete");
  const edgePaths = new Map<string, string>();
  for (const edge of laid.edges ?? []) {
    const section = edge.sections?.[0];
    if (!section) continue;
    const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
    edgePaths.set(edge.id, smoothPath(points));
  }
  return {
    pos,
    width: (laid.width ?? 640) + 8,
    height: (laid.height ?? 400) + 8,
    edgePaths,
    engine: "elk",
  };
}

export function manualLayout(
  dag: FamilyDag,
  widthOf: (n: FamilyDag["nodes"][number]) => number
): MapLayout {
  const rows = new Map<number, FamilyDag["nodes"]>();
  for (const n of dag.nodes) {
    if (!rows.has(n.depth)) rows.set(n.depth, []);
    rows.get(n.depth)!.push(n);
  }
  const gap = 14;
  const rowHeight = 78;
  let width = 640;
  for (const row of rows.values()) {
    width = Math.max(width, row.reduce((a, n) => a + widthOf(n), 0) + gap * (row.length - 1) + 24);
  }
  const pos = new Map<number, { x: number; y: number; w: number }>();
  for (const [depth, row] of [...rows.entries()].sort((a, b) => a[0] - b[0])) {
    const total = row.reduce((a, n) => a + widthOf(n), 0) + gap * (row.length - 1);
    let x = (width - total) / 2;
    for (const n of row) {
      const w = widthOf(n);
      pos.set(n.id, { x, y: depth * rowHeight + 10, w });
      x += w + gap;
    }
  }
  const height = (Math.max(...rows.keys()) + 1) * rowHeight + 16;
  const edgePaths = new Map<string, string>();
  for (const e of dag.edges) {
    const a = pos.get(e.from)!;
    const b = pos.get(e.to)!;
    const x1 = a.x + a.w / 2;
    const y1 = a.y + NODE_H;
    const x2 = b.x + b.w / 2;
    const y2 = b.y;
    const midY = (y1 + y2) / 2;
    edgePaths.set(edgeKey(e.from, e.to), `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`);
  }
  return { pos, width, height, edgePaths, engine: "manual" };
}

export async function layoutFamilyDag(
  dag: FamilyDag,
  widthOf: (n: FamilyDag["nodes"][number]) => number
): Promise<MapLayout> {
  try {
    return await layoutWithElk(dag, widthOf);
  } catch {
    return manualLayout(dag, widthOf);
  }
}
