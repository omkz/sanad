import type { ChainReport, HadithReport, Seed } from "./types";
import { CYPHER, chainId, checkChain, verdictFromParts } from "./checks-core.mjs";

/** Which engine path is active. The UI states this honestly:
 *  "opfs" = persistent store in the browser, reopened across visits;
 *  "memory" = graph built in memory for this visit only;
 *  "fallback" = no engine, shared seed logic only. */
export type EnginePath = "opfs" | "memory" | "fallback";

export interface EngineInfo {
  path: EnginePath;
  /** True when this visit (re)built the graph instead of reopening it. */
  seeded: boolean;
  initMs: number;
  /** Why the preferred path was not used, when it was not. */
  error?: string;
}

let engineInfo: EngineInfo = { path: "fallback", seeded: false, initMs: 0 };
let worker: Worker | null = null;
let memDb: { execute: (s: string, p: string | null) => string } | null = null;
let rpcSeq = 0;
const rpcPending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

/** Content version of the seed data. Any data change produces a new
 *  version, which makes the OPFS store rebuild instead of going stale. */
export function seedVersion(seed: Seed): string {
  const basis = JSON.stringify({
    builtAt: seed.builtAt,
    hadiths: seed.hadiths.map((h) => [h.bhid, h.chains]),
    narrators: seed.narrators.map((n) => [n.id, n.rotba, n.born, n.died]),
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < basis.length; i++) {
    hash ^= basis.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `v${hash.toString(16)}`;
}

export function shouldReseed(storedVersion: string | null, currentVersion: string): boolean {
  return storedVersion !== currentVersion;
}

let lastProgressAt = 0;
let lastStage = "none";

function rpc(type: string, payload: unknown, timeoutMs = 30000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = ++rpcSeq;
    lastProgressAt = Date.now();
    const timer = setInterval(() => {
      // A slow first build keeps reporting progress; only silence fails.
      if (Date.now() - lastProgressAt > timeoutMs) {
        clearInterval(timer);
        rpcPending.delete(id);
        reject(new Error(`relate worker timeout (last stage: ${lastStage})`));
      }
    }, 1000);
    rpcPending.set(id, {
      resolve: (v) => {
        clearInterval(timer);
        resolve(v);
      },
      reject: (e) => {
        clearInterval(timer);
        reject(e);
      },
    });
    worker!.postMessage({ id, type, payload });
  });
}

async function q(statement: string, params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
  if (worker) return (await rpc("exec", { q: statement, p: params })) as Record<string, unknown>[];
  const env = JSON.parse(memDb!.execute(statement, JSON.stringify(params))) as {
    rows?: Record<string, unknown>[];
    error?: unknown;
  };
  if (env.error) throw new Error(JSON.stringify(env.error));
  return env.rows ?? [];
}

function seedMemoryGraph(seed: Seed) {
  for (const n of seed.narrators) {
    memDb!.execute(
      `CREATE (:Narrator {id: $id, name: $name, rank: $rank, rotba: $rotba, born: $born, died: $died})`,
      JSON.stringify({ ...n, rotba: n.rotba ?? -1, born: n.born ?? -9999, died: n.died ?? -9999 })
    );
  }
  const taught = new Set<string>();
  for (const h of seed.hadiths) {
    memDb!.execute(
      `CREATE (:Hadith {bhid: $bhid, book: $book, number: $number, grade: $grade, clusterId: $clusterId})`,
      JSON.stringify(h)
    );
    h.chains.forEach((chain, ci) => {
      const cid = chainId(h.bhid, ci);
      memDb!.execute(
        `MATCH (h:Hadith {bhid: $bhid})
         CREATE (h)-[:HAS_CHAIN]->(:Chain {id: $cid, bhid: $bhid, book: $book, grade: $grade, links: $links})`,
        JSON.stringify({ bhid: h.bhid, cid, book: h.book, grade: h.grade, links: chain.length })
      );
      memDb!.execute(
        `MATCH (h:Hadith {bhid: $bhid}), (c:Narrator {id: $nid}) CREATE (h)-[:NARRATED_BY]->(c)`,
        JSON.stringify({ bhid: h.bhid, nid: chain[0] })
      );
      chain.forEach((nid, pos) => {
        memDb!.execute(
          `MATCH (c:Chain {id: $cid}), (n:Narrator {id: $nid}) CREATE (c)-[:LINK {pos: $pos}]->(n)`,
          JSON.stringify({ cid, nid, pos })
        );
      });
      for (let i = 0; i + 1 < chain.length; i++) {
        const key = `${chain[i]}>${chain[i + 1]}`;
        if (taught.has(key)) continue;
        taught.add(key);
        memDb!.execute(
          `MATCH (a:Narrator {id: $a}), (b:Narrator {id: $b}) CREATE (a)-[:TAUGHT]->(b)`,
          JSON.stringify({ a: chain[i], b: chain[i + 1] })
        );
      }
    });
  }
}

/** Start the Relate engine. Preferred path: a persistent OPFS store in a
 *  dedicated worker — the first visit builds the graph, later visits
 *  reopen it. The WASM package has no API to import a .rl file's bytes
 *  into OPFS (its OPFS layout is a catalog plus WAL slots, a different
 *  container), so the store is seeded from the same data data/sanad.rl
 *  was built from; a seed-version marker forces a rebuild when the data
 *  changes. Browsers without OPFS/worker support fall back to building
 *  the graph in memory, and then to the shared seed logic. */
export async function initRelate(seed: Seed): Promise<EngineInfo> {
  const t0 = performance.now();
  const base = import.meta.env.BASE_URL || "./";
  try {
    const workerUrl = new URL(`${base}relate-worker.js?v=w5-${seedVersion(seed)}`, document.baseURI).href;
    const preflight = await fetch(workerUrl, { method: "GET" }).catch(() => null);
    if (!preflight || !preflight.ok) {
      throw new Error(`worker script fetch failed: ${preflight ? preflight.status : "network"}`);
    }
    lastStage = "worker script fetched";
    worker = new Worker(workerUrl, { type: "module" });
    worker.onerror = (e: ErrorEvent) => {
      const message = e.message || "relate worker failed to load";
      for (const [, pending] of rpcPending) pending.reject(new Error(message));
      rpcPending.clear();
    };
    worker.onmessage = (e: MessageEvent) => {
      if ((e.data as { type?: string }).type === "progress") {
        lastProgressAt = Date.now();
        lastStage = (e.data as { stage?: string }).stage ?? lastStage;
        return;
      }
      const { id, ok, result, error } = e.data as { id: number; ok: boolean; result?: unknown; error?: string };
      const pending = rpcPending.get(id);
      if (!pending) return;
      rpcPending.delete(id);
      if (ok) pending.resolve(result);
      else pending.reject(new Error(error || "relate worker error"));
    };
    const version = seedVersion(seed);
    const result = (await rpc("init", { seed, version }, 60000)) as { seeded: boolean };
    engineInfo = { path: "opfs", seeded: result.seeded, initMs: Math.round(performance.now() - t0) };
  } catch (err) {
    const opfsError = err instanceof Error ? err.message : String(err);
    worker?.terminate();
    worker = null;
    try {
      const glueUrl = new URL(`${base}relate/relate.js`, document.baseURI).href;
      const glue = (await import(/* @vite-ignore */ glueUrl)) as {
        default: () => Promise<unknown>;
        RelateDb: new () => { execute: (s: string, p: string | null) => string };
      };
      await glue.default();
      memDb = new glue.RelateDb();
      seedMemoryGraph(seed);
      engineInfo = { path: "memory", seeded: true, initMs: Math.round(performance.now() - t0), error: opfsError };
    } catch (err2) {
      memDb = null;
      engineInfo = {
        path: "fallback",
        seeded: false,
        initMs: Math.round(performance.now() - t0),
        error: `${opfsError} | ${err2 instanceof Error ? err2.message : String(err2)}`,
      };
    }
  }
  (window as unknown as { __sanadEngine?: EngineInfo }).__sanadEngine = engineInfo;
  return engineInfo;
}

export function getEngineInfo(): EngineInfo {
  return engineInfo;
}

export async function relateCounts(): Promise<{ hadiths: number; narrators: number; edges: number } | null> {
  if (engineInfo.path === "fallback") return null;
  try {
    const h = await q(`MATCH (h:Hadith) RETURN count(h) AS n`, {});
    const n = await q(`MATCH (n:Narrator) RETURN count(n) AS n`, {});
    const e = await q(`MATCH ()-[r:LINK]->() RETURN count(r) AS n`, {});
    return {
      hadiths: Number(h[0]?.n ?? 0),
      narrators: Number(n[0]?.n ?? 0),
      edges: Number(e[0]?.n ?? 0),
    };
  } catch {
    return null;
  }
}

/** Route influence from the graph. Null when no engine is up (the caller
 *  falls back to the identical seed computation). */
export async function influenceRelate(
  clusterId: string,
  narratorId: number
): Promise<{ routesTotal: number; routesThrough: number; routesSurviving: number; corpusRoutes: number } | null> {
  if (engineInfo.path === "fallback") return null;
  try {
    const total = Number((await q(CYPHER.influenceTotal, { c: clusterId }))[0]?.n ?? 0);
    const through = Number((await q(CYPHER.influenceThrough, { c: clusterId, id: narratorId }))[0]?.n ?? 0);
    const corpus = Number((await q(CYPHER.influenceCorpus, { id: narratorId }))[0]?.n ?? 0);
    return { routesTotal: total, routesThrough: through, routesSurviving: total - through, corpusRoutes: corpus };
  } catch {
    return null;
  }
}

/** Run the chain checks. With an engine up, every part of the verdict
 *  comes from Cypher over that chain's own LINKs (adjacent positions
 *  only); otherwise the shared seed logic in checks-core runs. Both paths
 *  assemble the verdict with the same verdictFromParts. */
export async function checkHadith(seed: Seed, bhid: string): Promise<HadithReport> {
  const byId = new Map(seed.narrators.map((n) => [n.id, n]));
  const hadith = seed.hadiths.find((h) => h.bhid === bhid);
  if (!hadith) return { chains: [], corroborating: 0, clusterSiblings: 0, engine: "seed-fallback" };
  const siblings = seed.hadiths.filter((h) => h.clusterId === hadith.clusterId).length;

  if (engineInfo.path !== "fallback") {
    try {
      const chains: ChainReport[] = [];
      for (let ci = 0; ci < hadith.chains.length; ci++) {
        const chain = hadith.chains[ci];
        const cid = chainId(bhid, ci);
        const linkCount = Number((await q(CYPHER.chainLinkCount, { cid }))[0]?.n ?? 0);
        const weakestRow = (await q(CYPHER.chainWeakest, { cid }))[0];
        const weakIds = (await q(CYPHER.chainWeak, { cid })).map((r) => Number(r.id));
        const ungradedIds = (await q(CYPHER.chainUngraded, { cid })).map((r) => Number(r.id));
        const impossible = (await q(CYPHER.chainImpossibleAdjacent, { cid }))
          .map((r) => ({ teacher: byId.get(Number(r.teacher))!, student: byId.get(Number(r.student))! }))
          .filter((x) => x.teacher && x.student);
        const tightMeetings = (await q(CYPHER.chainTightAdjacent, { cid }))
          .map((r) => ({
            teacher: byId.get(Number(r.teacher))!,
            student: byId.get(Number(r.student))!,
            age: Number(r.age),
          }))
          .filter((x) => x.teacher && x.student);
        const hasBreakMarker = chain.includes(30000);
        const hasSuspension = chain.includes(30001);
        chains.push({
          chain,
          pathVerified: linkCount === chain.length,
          weakest: weakestRow ? byId.get(Number(weakestRow.id)) ?? null : null,
          weakNarrators: weakIds.map((id) => byId.get(id)!).filter(Boolean),
          ungraded: ungradedIds.map((id) => byId.get(id)!).filter(Boolean),
          impossible,
          hasBreakMarker,
          hasSuspension,
          tightMeetings,
          verdict: verdictFromParts({
            hasBreakMarker,
            hasSuspension,
            weakCount: weakIds.length,
            impossibleCount: impossible.length,
          }),
        });
      }
      const sib = await q(CYPHER.clusterCount, { c: hadith.clusterId });
      return {
        chains,
        corroborating: hadith.chains.length,
        clusterSiblings: Number(sib[0]?.n ?? siblings),
        engine: "relate-wasm",
      };
    } catch {
      /* fall through to seed checks */
    }
  }
  return {
    chains: hadith.chains.map((c) => checkChain(c, byId)),
    corroborating: hadith.chains.length,
    clusterSiblings: siblings,
    engine: "seed-fallback",
  };
}
