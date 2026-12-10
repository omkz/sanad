import type { HadithReport, Seed } from "./types";
import { checkChain } from "./checks";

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

/** Load the Relate WASM engine from static files and seed it with our graph. */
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
        JSON.stringify({ ...n, born: n.born ?? -9999, died: n.died ?? -9999 })
      );
    }
    const taught = new Set<string>();
    for (const h of seed.hadiths) {
      db.execute(
        `CREATE (:Hadith {bhid: $bhid, book: $book, number: $number, grade: $grade, clusterId: $clusterId})`,
        JSON.stringify(h)
      );
      for (const chain of h.chains) {
        db.execute(
          `MATCH (h:Hadith {bhid: $bhid}), (c:Narrator {id: $cid}) CREATE (h)-[:NARRATED_BY]->(c)`,
          JSON.stringify({ bhid: h.bhid, cid: chain[0] })
        );
        for (let i = 0; i + 1 < chain.length; i++) {
          const key = `${chain[i]}>${chain[i + 1]}`;
          if (taught.has(key)) continue;
          taught.add(key);
          db.execute(
            `MATCH (a:Narrator {id: $a}), (b:Narrator {id: $b}) CREATE (a)-[:TAUGHT]->(b)`,
            JSON.stringify({ a: chain[i], b: chain[i + 1] })
          );
        }
      }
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
    const e = rowsOf(db.execute(`MATCH ()-[r:TAUGHT]->() RETURN count(r) AS n`, null));
    return {
      hadiths: Number(h[0]?.n ?? 0),
      narrators: Number(n[0]?.n ?? 0),
      edges: Number(e[0]?.n ?? 0),
    };
  } catch {
    return null;
  }
}

/** Run the chain checks. With the engine up, the verdicts come from Cypher
 *  traversals over the graph; otherwise the same logic runs on the seed. */
export function checkHadith(seed: Seed, bhid: string): HadithReport {
  const byId = new Map(seed.narrators.map((n) => [n.id, n]));
  const hadith = seed.hadiths.find((h) => h.bhid === bhid);
  if (!hadith) return { chains: [], corroborating: 0, clusterSiblings: 0, engine: "seed-fallback" };
  const siblings = seed.hadiths.filter((h) => h.clusterId === hadith.clusterId).length;

  if (db && engineReady) {
    try {
      const chains = hadith.chains.map((chain) => {
        const report = checkChain(chain, byId);
        // Verify every link of this exact chain exists in the graph.
        report.pathVerified = chain.slice(0, -1).every((id, i) => {
          const p = rowsOf(
            db!.execute(
              `MATCH (a:Narrator {id: $a})-[:TAUGHT]->(b:Narrator {id: $b}) RETURN count(*) AS n`,
              JSON.stringify({ a: id, b: chain[i + 1] })
            )
          );
          return Number(p[0]?.n ?? 0) > 0;
        });
        // Impossible meetings straight from the graph.
        const imp = rowsOf(
          db!.execute(
            `MATCH (t:Narrator)-[:TAUGHT]->(s:Narrator)
             WHERE t.id IN $ids AND s.id IN $ids AND t.died <> -9999 AND s.born <> -9999 AND s.born > t.died
             RETURN t.id AS teacher, s.id AS student`,
            JSON.stringify({ ids: chain })
          )
        );
        report.impossible = imp
          .map((r) => ({ teacher: byId.get(Number(r.teacher))!, student: byId.get(Number(r.student))! }))
          .filter((x) => x.teacher && x.student);
        if (report.impossible.length > 0) report.verdict = "broken";
        return report;
      });
      const sib = rowsOf(
        db.execute(`MATCH (h:Hadith {clusterId: $c}) RETURN count(h) AS n`, JSON.stringify({ c: hadith.clusterId }))
      );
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
