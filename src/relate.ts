import type {
  ChainReport,
  GraphCounts,
  Hadith,
  HadithDetail,
  HadithReport,
  HadithStub,
  HadithTexts,
  Narrator,
  NarratorDetail,
  Seed,
} from "./types";
import {
  CYPHER,
  buildFamilyDag,
  chainId,
  checkChain,
  checksumOk,
  manifestVersionOk,
  pasteIndexMatches,
  searchIndexCandidates,
  seedVersion,
  shouldReseed,
  verdictFromParts,
  type DataManifest,
  type FamilyDag,
  type TextIndex,
} from "./checks-core.mjs";
import { SEED_VERSION } from "./data-version";

export { seedVersion, shouldReseed };

/** Which engine path is active. The UI states this honestly:
 *  "opfs" = persistent store in the browser, reopened across visits;
 *  "memory" = graph built in memory for this visit only;
 *  "fallback" = no engine, shared seed logic only. */
export type EnginePath = "opfs" | "memory" | "fallback";

export interface EngineInfo {
  path: EnginePath;
  /** True when this visit (re)built the graph instead of reopening it. */
  seeded: boolean;
  /** True when this visit downloaded seed.json. On a healthy OPFS hit
   *  this stays false: the seed is only fetched to build the store. */
  seedDownloaded: boolean;
  initMs: number;
  /** Why the preferred path was not used, when it was not. */
  error?: string;
}

let engineInfo: EngineInfo = { path: "fallback", seeded: false, seedDownloaded: false, initMs: 0 };
let worker: Worker | null = null;
let memDb: { execute: (s: string, p: string | null) => string } | null = null;
let seedCache: Seed | null = null;
let textsCache: (HadithTexts & HadithStub)[] | null = null;
let textIndexCache: TextIndex | null = null;
let stubCache: HadithStub[] = [];
const clusterCache = new Map<string, (HadithTexts & HadithStub)[]>();
let rpcSeq = 0;
const rpcPending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

const base = import.meta.env.BASE_URL || "./";
const dataUrl = (name: string) => new URL(`${base}data/${name}`, document.baseURI).href;

/** Data integrity: every data file is verified against the build's
 *  manifest (one version + SHA-256 per file) before use. A mismatch
 *  triggers one cache-busted refetch; a persistent mismatch is an
 *  error, never silently mixed data. */
let manifestPromise: Promise<DataManifest> | null = null;
function fetchManifest(): Promise<DataManifest> {
  if (!manifestPromise) {
    manifestPromise = (async () => {
      for (const suffix of ["", `?v=${SEED_VERSION}`]) {
        const res = await fetch(dataUrl(`manifest.json${suffix}`));
        if (!res.ok) continue;
        const manifest = (await res.json()) as DataManifest;
        if (manifestVersionOk(manifest, SEED_VERSION)) return manifest;
      }
      throw new Error("data integrity check failed: manifest version mismatch");
    })();
  }
  return manifestPromise;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifiedFetchJson<T>(name: string): Promise<T> {
  const manifest = await fetchManifest();
  for (const suffix of ["", `?v=${SEED_VERSION}`]) {
    const res = await fetch(dataUrl(`${name}${suffix}`));
    if (!res.ok) throw new Error(`${name} fetch failed: ${res.status}`);
    const bytes = await res.arrayBuffer();
    if (checksumOk(manifest, name, await sha256Hex(bytes))) {
      return JSON.parse(new TextDecoder().decode(bytes)) as T;
    }
  }
  throw new Error(`data integrity check failed for ${name}`);
}

async function fetchSeed(): Promise<Seed> {
  if (seedCache) return seedCache;
  const seed = await verifiedFetchJson<Seed>("seed.json");
  if (seed.version !== SEED_VERSION) throw new Error("data integrity check failed: seed version mismatch");
  seedCache = seed;
  engineInfo.seedDownloaded = true;
  return seedCache;
}

async function fetchTexts(): Promise<(HadithTexts & HadithStub)[]> {
  if (textsCache) return textsCache;
  textsCache = await verifiedFetchJson<(HadithTexts & HadithStub)[]>("texts.json");
  return textsCache;
}

/** The inverted text index: search and paste matching read this instead
 *  of downloading every hadith text. Fetched lazily on first use. */
async function fetchTextIndex(): Promise<TextIndex> {
  if (textIndexCache) return textIndexCache;
  const index = await verifiedFetchJson<TextIndex & { version: string }>("text-index.json");
  if (index.version !== SEED_VERSION) throw new Error("data integrity check failed: text index version mismatch");
  textIndexCache = index;
  return textIndexCache;
}

async function fetchClusterTexts(clusterId: string): Promise<(HadithTexts & HadithStub)[]> {
  const hit = clusterCache.get(clusterId);
  if (hit) return hit;
  const body = await verifiedFetchJson<{ version: string; hadiths: (HadithTexts & HadithStub)[] }>(
    `clusters/${clusterId}.json`
  );
  if (body.version !== SEED_VERSION) throw new Error("data integrity check failed: cluster version mismatch");
  clusterCache.set(clusterId, body.hadiths);
  return body.hadiths;
}

let lastProgressAt = 0;
let lastStage = "none";

function rpc(type: string, payload: unknown, timeoutMs = 60000): Promise<unknown> {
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

function memExec(statement: string, params: unknown) {
  memDb!.execute(statement, params ? JSON.stringify(params) : null);
}

function seedMemoryGraph(seed: Seed) {
  const BATCH = 100;
  const createBatch = (label: string, rows: Record<string, unknown>[], fields: string[]) => {
    for (let i = 0; i < rows.length; i += BATCH) {
      const slice = rows.slice(i, i + BATCH);
      const params: Record<string, unknown> = {};
      const patterns = slice.map((row, j) => {
        const props = fields.map((f) => `${f}: $p${j}_${f}`).join(", ");
        for (const f of fields) params[`p${j}_${f}`] = row[f];
        return `(:${label} {${props}})`;
      });
      memExec(`CREATE ${patterns.join(", ")}`, params);
    }
  };
  const linkBatch = (statement: string, rows: unknown[]) => {
    for (let i = 0; i < rows.length; i += 200) {
      memExec(statement, { rows: rows.slice(i, i + 200) });
    }
  };
  createBatch(
    "Narrator",
    seed.narrators.map((n) => ({
      id: n.id, name: n.name, shortName: n.shortName || "", rank: n.rank,
      rotba: n.rotba ?? -1, born: n.born ?? -9999, died: n.died ?? -9999,
      place: n.place || "", latin: n.latin || "", opinionsJson: JSON.stringify(n.opinions ?? []),
    })),
    ["id", "name", "shortName", "rank", "rotba", "born", "died", "place", "latin", "opinionsJson"]
  );
  createBatch(
    "Hadith",
    seed.hadiths.map((h) => ({ bhid: h.bhid, book: h.book, number: h.number, grade: h.grade, clusterId: h.clusterId })),
    ["bhid", "book", "number", "grade", "clusterId"]
  );
  const chainRows: Record<string, unknown>[] = [];
  const linkRows: Record<string, unknown>[] = [];
  const narratedRows: Record<string, unknown>[] = [];
  const taught = new Set<string>();
  const taughtRows: Record<string, unknown>[] = [];
  for (const h of seed.hadiths) {
    h.chains.forEach((chain, ci) => {
      const cid = chainId(h.bhid, ci);
      chainRows.push({ id: cid, bhid: h.bhid, book: h.book, grade: h.grade, links: chain.length });
      narratedRows.push({ bhid: h.bhid, nid: chain[0] });
      chain.forEach((nid, pos) => linkRows.push({ cid, nid, pos }));
      for (let i = 0; i + 1 < chain.length; i++) {
        const key = `${chain[i]}>${chain[i + 1]}`;
        if (taught.has(key)) continue;
        taught.add(key);
        taughtRows.push({ a: chain[i], b: chain[i + 1] });
      }
    });
  }
  createBatch("Chain", chainRows, ["id", "bhid", "book", "grade", "links"]);
  linkBatch(`UNWIND $rows AS r MATCH (c:Chain {id: r.cid}), (n:Narrator {id: r.nid}) CREATE (c)-[:LINK {pos: r.pos}]->(n)`, linkRows);
  linkBatch(`UNWIND $rows AS r MATCH (h:Hadith {bhid: r.bhid}), (c:Chain {id: r.id}) CREATE (h)-[:HAS_CHAIN]->(c)`, chainRows);
  linkBatch(`UNWIND $rows AS r MATCH (h:Hadith {bhid: r.bhid}), (n:Narrator {id: r.nid}) CREATE (h)-[:NARRATED_BY]->(n)`, narratedRows);
  linkBatch(`UNWIND $rows AS r MATCH (a:Narrator {id: r.a}), (b:Narrator {id: r.b}) CREATE (a)-[:TAUGHT]->(b)`, taughtRows);
}

/** Start the Relate engine. Preferred path: a persistent OPFS store in a
 *  dedicated worker. The worker compares the store's version marker with
 *  SEED_VERSION (a tiny generated constant); only when the store is
 *  missing or stale does the page download seed.json and hand it over
 *  for seeding. Browsers without OPFS/worker support build the graph in
 *  memory (seed downloaded for that visit), and then fall back to the
 *  shared seed logic. The WASM package has no API to import a .rl file's
 *  bytes into OPFS (its OPFS layout is a catalog plus WAL slots, a
 *  different container), so the browser store is seeded from the same
 *  data data/sanad.rl was built from. */
export async function initRelate(): Promise<EngineInfo> {
  const t0 = performance.now();
  try {
    const workerUrl = new URL(`${base}relate-worker.js?v=w7-${SEED_VERSION}`, document.baseURI).href;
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
    // The schema suffix forces one clean reseed for stores built by
    // earlier builds, whose version marker alone cannot prove the
    // store's contents are unduplicated.
    const storeVersion = `${SEED_VERSION}:s2`;
    const opened = (await rpc("init", { version: storeVersion })) as {
      seeded?: boolean;
      needsSeed?: boolean;
      storedVersion?: string | null;
    };
    if (opened.needsSeed) {
      const seed = await fetchSeed();
      await rpc("seed", { seed, version: storeVersion, reset: true });
      engineInfo = { path: "opfs", seeded: true, seedDownloaded: true, initMs: Math.round(performance.now() - t0) };
    } else {
      engineInfo = { path: "opfs", seeded: false, seedDownloaded: false, initMs: Math.round(performance.now() - t0) };
    }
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
      seedMemoryGraph(await fetchSeed());
      engineInfo = { path: "memory", seeded: true, seedDownloaded: true, initMs: Math.round(performance.now() - t0), error: opfsError };
    } catch (err2) {
      memDb = null;
      engineInfo = {
        path: "fallback",
        seeded: false,
        seedDownloaded: engineInfo.seedDownloaded,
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

const engineUp = () => engineInfo.path !== "fallback";

function narratorFromRow(r: Record<string, unknown>): Narrator {
  const num = (v: unknown) => (v == null ? null : Number(v));
  const rotba = num(r.rotba);
  const born = num(r.born);
  const died = num(r.died);
  let opinions: Narrator["opinions"] = [];
  if (typeof r.opinionsJson === "string" && r.opinionsJson) {
    try {
      opinions = JSON.parse(r.opinionsJson) as Narrator["opinions"];
    } catch {
      opinions = [];
    }
  }
  return {
    id: Number(r.id ?? r.nid),
    name: String(r.name ?? ""),
    shortName: String(r.shortName ?? ""),
    latin: r.latin ? String(r.latin) : undefined,
    rank: String(r.rank ?? ""),
    rotba: rotba === -1 ? null : rotba,
    born: born === -9999 ? null : born,
    died: died === -9999 ? null : died,
    place: String(r.place ?? ""),
    opinions,
  };
}

export async function listHadiths(): Promise<HadithStub[]> {
  if (engineUp()) {
    const rows = await q(CYPHER.hadithList, {});
    stubCache = rows.map((r) => ({
      bhid: String(r.bhid),
      book: String(r.book),
      number: Number(r.number),
      grade: Number(r.grade),
      clusterId: String(r.clusterId),
    }));
    return stubCache;
  }
  const seed = await fetchSeed();
  stubCache = seed.hadiths.map((h) => ({ bhid: h.bhid, book: h.book, number: h.number, grade: h.grade, clusterId: h.clusterId }));
  return stubCache;
}

function stubByBhid(bhid: string): HadithStub | undefined {
  return stubCache.find((s) => s.bhid === bhid);
}

export async function getCounts(): Promise<GraphCounts> {
  if (engineUp()) {
    const hadiths = Number((await q(CYPHER.graphStats, {}))[0]?.n ?? 0);
    const narrators = Number((await q(`MATCH (n:Narrator) RETURN count(n) AS n`, {}))[0]?.n ?? 0);
    const chains = Number((await q(CYPHER.chainCount, {}))[0]?.n ?? 0);
    const rows = await q(CYPHER.cleanCountRows, {});
    const byChain = new Map<string, { bhid: string; links: { nid: number; rotba: number; born: number; died: number }[] }>();
    for (const r of rows) {
      const cid = String(r.cid);
      if (!byChain.has(cid)) byChain.set(cid, { bhid: String(r.bhid), links: [] });
      byChain.get(cid)!.links.push({ nid: Number(r.nid), rotba: Number(r.rotba), born: Number(r.born), died: Number(r.died) });
    }
    const cleanHadiths = new Set<string>();
    for (const { bhid, links } of byChain.values()) {
      let impossible = 0;
      for (let i = 0; i + 1 < links.length; i++) {
        if (links[i].died !== -9999 && links[i + 1].born !== -9999 && links[i + 1].born > links[i].died) impossible++;
      }
      const verdict = verdictFromParts({
        hasBreakMarker: links.some((l) => l.nid === 30000),
        hasSuspension: links.some((l) => l.nid === 30001),
        weakCount: links.filter((l) => l.rotba >= 6).length,
        impossibleCount: impossible,
      });
      if (verdict === "intact") cleanHadiths.add(bhid);
    }
    return { hadiths, narrators, chains, cleanChains: cleanHadiths.size };
  }
  const seed = await fetchSeed();
  const byId = new Map(seed.narrators.map((n) => [n.id, n]));
  return {
    hadiths: seed.hadiths.length,
    narrators: seed.narrators.length,
    chains: seed.hadiths.reduce((a, h) => a + h.chains.length, 0),
    cleanChains: seed.hadiths.filter((h) => h.chains.some((c) => checkChain(c, byId).verdict === "intact")).length,
  };
}

export async function getHadithDetail(stub: HadithStub): Promise<HadithDetail> {
  if (engineUp()) {
    const rows = await q(CYPHER.hadithChains, { bhid: stub.bhid });
    const byChain = new Map<string, Narrator[]>();
    for (const r of rows) {
      const cid = String(r.cid);
      if (!byChain.has(cid)) byChain.set(cid, []);
      byChain.get(cid)!.push(narratorFromRow(r));
    }
    const chains = [...byChain.values()].map((narrators) => ({
      chain: narrators.map((n) => n.id),
      narrators,
    }));
    const siblingRows = await q(CYPHER.clusterSiblings, { c: stub.clusterId });
    const siblings = siblingRows
      .map((r) => ({
        bhid: String(r.bhid), book: String(r.book), number: Number(r.number),
        grade: Number(r.grade), clusterId: stub.clusterId, chainCount: Number(r.chains ?? 0),
      }))
      .filter((s) => s.bhid !== stub.bhid);
    const clusterTexts = await fetchClusterTexts(stub.clusterId);
    const texts = clusterTexts.find((t) => t.bhid === stub.bhid) ?? { bhid: stub.bhid, arabic: "", indonesian: "", english: "" };
    return { ...stub, texts, chains, siblings };
  }
  const seed = await fetchSeed();
  const byId = new Map(seed.narrators.map((n) => [n.id, n]));
  const h = seed.hadiths.find((x) => x.bhid === stub.bhid)!;
  return {
    ...stub,
    texts: { bhid: h.bhid, arabic: h.arabic, indonesian: h.indonesian, english: h.english },
    chains: h.chains.map((chain) => ({ chain, narrators: chain.map((id) => byId.get(id)!) })),
    siblings: seed.hadiths
      .filter((x) => x.clusterId === stub.clusterId && x.bhid !== stub.bhid)
      .map((x) => ({ bhid: x.bhid, book: x.book, number: x.number, grade: x.grade, clusterId: x.clusterId, chainCount: x.chains.length })),
  };
}

export async function getNarratorDetail(id: number): Promise<NarratorDetail | null> {
  if (engineUp()) {
    const rows = await q(CYPHER.narratorById, { id });
    if (!rows[0]) return null;
    const stub = (r: Record<string, unknown>) => ({
      id: Number(r.id), name: String(r.name ?? ""), shortName: String(r.shortName ?? ""),
      latin: r.latin ? String(r.latin) : undefined,
    });
    const teachers = (await q(CYPHER.teachersOf, { id })).map(stub);
    const students = (await q(CYPHER.studentsOf, { id })).map(stub);
    const hadithRows = await q(CYPHER.hadithsOfNarrator, { id });
    const numberOf = (bhid: string) => Number(bhid.split("_")[1] ?? 0);
    return {
      narrator: narratorFromRow(rows[0]),
      teachers,
      students,
      hadiths: hadithRows.map((r) => ({
        bhid: String(r.bhid), book: String(r.book), number: numberOf(String(r.bhid)), grade: Number(r.grade),
      })),
    };
  }
  const seed = await fetchSeed();
  const byId = new Map(seed.narrators.map((n) => [n.id, n]));
  const narrator = byId.get(id);
  if (!narrator) return null;
  const teachers = new Map<number, Narrator>();
  const students = new Map<number, Narrator>();
  const hadiths: NarratorDetail["hadiths"] = [];
  for (const h of seed.hadiths) {
    let inHadith = false;
    for (const chain of h.chains) {
      chain.forEach((nid, i) => {
        if (nid !== id) return;
        inHadith = true;
        if (i > 0) teachers.set(chain[i - 1], byId.get(chain[i - 1])!);
        if (i + 1 < chain.length) students.set(chain[i + 1], byId.get(chain[i + 1])!);
      });
    }
    if (inHadith) hadiths.push({ bhid: h.bhid, book: h.book, number: h.number, grade: h.grade });
  }
  const stub = (n: Narrator) => ({ id: n.id, name: n.name, shortName: n.shortName, latin: n.latin });
  return { narrator, teachers: [...teachers.values()].map(stub), students: [...students.values()].map(stub), hadiths };
}

/** Route influence from the graph. Falls back to the identical seed
 *  computation only when no engine is up. */
export async function influenceRelate(
  clusterId: string,
  narratorId: number
): Promise<{ routesTotal: number; routesThrough: number; routesSurviving: number; corpusRoutes: number }> {
  if (engineUp()) {
    const total = Number((await q(CYPHER.influenceTotal, { c: clusterId }))[0]?.n ?? 0);
    const through = Number((await q(CYPHER.influenceThrough, { c: clusterId, id: narratorId }))[0]?.n ?? 0);
    const corpus = Number((await q(CYPHER.influenceCorpus, { id: narratorId }))[0]?.n ?? 0);
    return { routesTotal: total, routesThrough: through, routesSurviving: total - through, corpusRoutes: corpus };
  }
  const { narratorInfluence } = await import("./checks-core.mjs");
  const seed = await fetchSeed();
  return narratorInfluence(seed.hadiths, clusterId, narratorId);
}

/** Text search over hadith texts, substring semantics unchanged. The
 *  inverted index narrows the corpus to candidates first: a
 *  single-token needle is exact from postings alone; a phrase needle
 *  is verified against the candidates' cluster files. Only a needle
 *  with no word tokens, or one whose candidates span most of the
 *  corpus, falls back to scanning texts.json. */
export async function searchTextBhids(query: string): Promise<Set<string>> {
  const needle = query.trim().toLowerCase();
  if (!needle) return new Set();
  const index = await fetchTextIndex();
  const { mode, bhids } = searchIndexCandidates(index, needle);
  if (mode === "exact") return new Set(bhids);
  if (mode === "verify") {
    const clusterIds = new Set<string>();
    for (const bhid of bhids) {
      const stub = stubByBhid(bhid);
      if (stub) clusterIds.add(stub.clusterId);
    }
    if (textsCache) {
      const wanted = new Set(bhids);
      return new Set(
        textsCache
          .filter((t) => wanted.has(t.bhid))
          .filter((t) => [t.english, t.indonesian, t.arabic].join(" ").toLowerCase().includes(needle))
          .map((t) => t.bhid)
      );
    }
    if (clusterIds.size > 0 && clusterIds.size <= 60) {
      const wanted = new Set(bhids);
      const out = new Set<string>();
      for (const clusterId of clusterIds) {
        for (const t of await fetchClusterTexts(clusterId)) {
          if (wanted.has(t.bhid) && [t.english, t.indonesian, t.arabic].join(" ").toLowerCase().includes(needle)) {
            out.add(t.bhid);
          }
        }
      }
      return out;
    }
  }
  const texts = await fetchTexts();
  return new Set(
    texts
      .filter((t) => [t.english, t.indonesian, t.arabic].join(" ").toLowerCase().includes(needle))
      .map((t) => t.bhid)
  );
}

/** One hadith's texts, from its cluster file (fetched on demand). */
export async function getTextEntry(bhid: string): Promise<(HadithTexts & HadithStub) | null> {
  const stub = stubByBhid(bhid);
  if (stub) {
    const entries = await fetchClusterTexts(stub.clusterId);
    return entries.find((t) => t.bhid === bhid) ?? null;
  }
  const texts = await fetchTexts();
  return texts.find((t) => t.bhid === bhid) ?? null;
}

export interface PasteCandidate {
  stub: HadithStub;
  score: number;
  matchedWords: number;
}

/** Paste-a-forward matching: word overlap over the inverted index
 *  locates candidates (identical scoring to the full-text scan); the
 *  graph judges them. */
export async function pasteCandidates(pasted: string): Promise<PasteCandidate[]> {
  const index = await fetchTextIndex();
  const matches = pasteIndexMatches(index, pasted, 5);
  const out: PasteCandidate[] = [];
  for (const m of matches) {
    const stub = stubByBhid(m.bhid);
    if (stub) out.push({ stub, score: m.score, matchedWords: m.matchedWords });
  }
  return out;
}

/** The routes map data: every recorded chain of the hadith's family,
 *  merged into one DAG. With an engine up the chains come from Chain
 *  LINK rows in the graph; the fallback merges the seed's chains with
 *  the same builder, so both paths draw the same map. */
export async function getFamilyDag(clusterId: string, currentBhid: string): Promise<FamilyDag> {
  if (engineUp()) {
    try {
      const rows = await q(CYPHER.familyChains, { c: clusterId });
      const byId = new Map<number, Narrator>();
      const chainMap = new Map<string, { bhid: string; chain: number[] }>();
      for (const r of rows) {
        const id = Number(r.id);
        if (!byId.has(id)) byId.set(id, narratorFromRow(r));
        const cid = String(r.cid);
        if (!chainMap.has(cid)) chainMap.set(cid, { bhid: String(r.bhid), chain: [] });
        chainMap.get(cid)!.chain.push(id);
      }
      return buildFamilyDag([...chainMap.values()], byId, currentBhid);
    } catch {
      // fall through to the seed builder below
    }
  }
  const seed = await fetchSeed();
  const byId = new Map(seed.narrators.map((n) => [n.id, n]));
  const chains = seed.hadiths
    .filter((h) => h.clusterId === clusterId)
    .flatMap((h) => h.chains.map((chain) => ({ bhid: h.bhid, chain })));
  return buildFamilyDag(chains, byId, currentBhid);
}

/** Run the chain checks. With an engine up, every part of the verdict
 *  comes from Cypher over that chain's own LINKs (adjacent positions
 *  only); otherwise the shared seed logic in checks-core runs. Both paths
 *  assemble the verdict with the same verdictFromParts. */
export async function checkHadith(detail: HadithDetail): Promise<HadithReport> {
  if (engineUp()) {
    try {
      const chains: ChainReport[] = [];
      for (let ci = 0; ci < detail.chains.length; ci++) {
        const { chain, narrators } = detail.chains[ci];
        const byId = new Map(narrators.map((n) => [n.id, n]));
        const cid = chainId(detail.bhid, ci);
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
      const sib = await q(CYPHER.clusterCount, { c: detail.clusterId });
      return {
        chains,
        corroborating: detail.chains.length,
        clusterSiblings: Number(sib[0]?.n ?? detail.siblings.length + 1),
        engine: "relate-wasm",
      };
    } catch {
      /* fall through to seed checks */
    }
  }
  const seed = await fetchSeed();
  const byId = new Map(seed.narrators.map((n) => [n.id, n]));
  return {
    chains: detail.chains.map((c) => checkChain(c.chain, byId)),
    corroborating: detail.chains.length,
    clusterSiblings: detail.siblings.length + 1,
    engine: "seed-fallback",
  };
}
