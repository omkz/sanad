import type { ChainReport, HadithReport, Seed } from "./types";
import { CYPHER, chainId, checkChain, verdictFromParts } from "./checks-core.mjs";

interface RelateDbLike {
  execute: (statement: string, params: string | null) => string;
}

let db: RelateDbLike | null = null;
let engineReady = false;

function rowsOf(text: string): Record<string, unknown>[] {
  const env = JSON.parse(text) as { rows?: Record<string, unknown>[]; error?: unknown };
  if (env.error) throw new Error(JSON.stringify(env.error));
  return env.rows ?? [];
}

function q(statement: string, params: Record<string, unknown>): Record<string, unknown>[] {
  return rowsOf(db!.execute(statement, JSON.stringify(params)));
}

/** Load the Relate WASM engine and build the graph in it.
 *
 *  Store loading, honestly: the WASM package offers an in-memory database
 *  (`new RelateDb()`) and OPFS databases opened inside a dedicated worker
 *  (`RelateDb.open("opfs://…")`). It has no API to load a .rl file's bytes
 *  on the page thread, so the browser builds the same graph from the seed
 *  at startup. The persistent store data/sanad.rl is the identical graph
 *  for inspection and for the MCP server, which opens it directly. */
export async function initRelate(seed: Seed): Promise<boolean> {
  try {
    const base = import.meta.env.BASE_URL || "./";
    // Resolve against the page URL, not the bundled JS file's URL, so the
    // glue is found at <site>/relate/relate.js on any static host.
    const glueUrl = new URL(`${base}relate/relate.js`, document.baseURI).href;
    const glue = (await import(/* @vite-ignore */ glueUrl)) as {
      default: () => Promise<unknown>;
      RelateDb: new () => RelateDbLike;
    };
    await glue.default();
    db = new glue.RelateDb();
    for (const n of seed.narrators) {
      db.execute(
        `CREATE (:Narrator {id: $id, name: $name, rank: $rank, rotba: $rotba, born: $born, died: $died})`,
        JSON.stringify({ ...n, rotba: n.rotba ?? -1, born: n.born ?? -9999, died: n.died ?? -9999 })
      );
    }
    const taught = new Set<string>();
    for (const h of seed.hadiths) {
      db.execute(
        `CREATE (:Hadith {bhid: $bhid, book: $book, number: $number, grade: $grade, clusterId: $clusterId})`,
        JSON.stringify(h)
      );
      h.chains.forEach((chain, ci) => {
        const cid = chainId(h.bhid, ci);
        db!.execute(
          `MATCH (h:Hadith {bhid: $bhid})
           CREATE (h)-[:HAS_CHAIN]->(:Chain {id: $cid, bhid: $bhid, book: $book, grade: $grade, links: $links})`,
          JSON.stringify({ bhid: h.bhid, cid, book: h.book, grade: h.grade, links: chain.length })
        );
        db!.execute(
          `MATCH (h:Hadith {bhid: $bhid}), (c:Narrator {id: $nid}) CREATE (h)-[:NARRATED_BY]->(c)`,
          JSON.stringify({ bhid: h.bhid, nid: chain[0] })
        );
        chain.forEach((nid, pos) => {
          db!.execute(
            `MATCH (c:Chain {id: $cid}), (n:Narrator {id: $nid}) CREATE (c)-[:LINK {pos: $pos}]->(n)`,
            JSON.stringify({ cid, nid, pos })
          );
        });
        for (let i = 0; i + 1 < chain.length; i++) {
          const key = `${chain[i]}>${chain[i + 1]}`;
          if (taught.has(key)) continue;
          taught.add(key);
          db!.execute(
            `MATCH (a:Narrator {id: $a}), (b:Narrator {id: $b}) CREATE (a)-[:TAUGHT]->(b)`,
            JSON.stringify({ a: chain[i], b: chain[i + 1] })
          );
        }
      });
    }
    engineReady = true;
    return true;
  } catch {
    db = null;
    engineReady = false;
    return false;
  }
}

export function relateCounts(): { hadiths: number; narrators: number; edges: number } | null {
  if (!db || !engineReady) return null;
  try {
    const h = rowsOf(db.execute(`MATCH (h:Hadith) RETURN count(h) AS n`, null));
    const n = rowsOf(db.execute(`MATCH (n:Narrator) RETURN count(n) AS n`, null));
    const e = rowsOf(db.execute(`MATCH ()-[r:LINK]->() RETURN count(r) AS n`, null));
    return {
      hadiths: Number(h[0]?.n ?? 0),
      narrators: Number(n[0]?.n ?? 0),
      edges: Number(e[0]?.n ?? 0),
    };
  } catch {
    return null;
  }
}

/** Route influence from the graph: how many recorded Chain routes in this
 *  hadith's family pass through the narrator. Null when the engine is down
 *  (the caller falls back to the identical seed computation). */
export function influenceRelate(
  clusterId: string,
  narratorId: number
): { routesTotal: number; routesThrough: number; routesSurviving: number; corpusRoutes: number } | null {
  if (!db || !engineReady) return null;
  try {
    const total = Number(q(CYPHER.influenceTotal, { c: clusterId })[0]?.n ?? 0);
    const through = Number(q(CYPHER.influenceThrough, { c: clusterId, id: narratorId })[0]?.n ?? 0);
    const corpus = Number(q(CYPHER.influenceCorpus, { id: narratorId })[0]?.n ?? 0);
    return { routesTotal: total, routesThrough: through, routesSurviving: total - through, corpusRoutes: corpus };
  } catch {
    return null;
  }
}

/** Run the chain checks. With the engine up, every part of the verdict
 *  comes from Cypher over that chain's own LINKs (adjacent positions
 *  only); otherwise the shared seed logic in checks-core runs. Both paths
 *  assemble the verdict with the same verdictFromParts. */
export function checkHadith(seed: Seed, bhid: string): HadithReport {
  const byId = new Map(seed.narrators.map((n) => [n.id, n]));
  const hadith = seed.hadiths.find((h) => h.bhid === bhid);
  if (!hadith) return { chains: [], corroborating: 0, clusterSiblings: 0, engine: "seed-fallback" };
  const siblings = seed.hadiths.filter((h) => h.clusterId === hadith.clusterId).length;

  if (db && engineReady) {
    try {
      const chains: ChainReport[] = hadith.chains.map((chain, ci) => {
        const cid = chainId(bhid, ci);
        const linkCount = Number(q(CYPHER.chainLinkCount, { cid })[0]?.n ?? 0);
        const weakestRow = q(CYPHER.chainWeakest, { cid })[0];
        const weakIds = q(CYPHER.chainWeak, { cid }).map((r) => Number(r.id));
        const ungradedIds = q(CYPHER.chainUngraded, { cid }).map((r) => Number(r.id));
        const impossible = q(CYPHER.chainImpossibleAdjacent, { cid })
          .map((r) => ({ teacher: byId.get(Number(r.teacher))!, student: byId.get(Number(r.student))! }))
          .filter((x) => x.teacher && x.student);
        const tightMeetings = q(CYPHER.chainTightAdjacent, { cid })
          .map((r) => ({
            teacher: byId.get(Number(r.teacher))!,
            student: byId.get(Number(r.student))!,
            age: Number(r.age),
          }))
          .filter((x) => x.teacher && x.student);
        const hasBreakMarker = chain.includes(30000);
        const hasSuspension = chain.includes(30001);
        return {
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
        };
      });
      const sib = q(CYPHER.clusterCount, { c: hadith.clusterId });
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
