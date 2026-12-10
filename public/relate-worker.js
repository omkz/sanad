// Sanad's Relate worker. The WASM package opens OPFS databases only
// inside a dedicated worker, so the engine lives here: the first visit
// builds the graph into a persistent OPFS store, later visits reopen it.
// A Meta node carries the seed version; when the data changes, the store
// is reset and rebuilt instead of serving stale data.
import init, { RelateDb } from "./relate/relate.js";

let db = null;

function rowsOf(text) {
  const env = JSON.parse(text);
  if (env.error) throw new Error(JSON.stringify(env.error));
  return env.rows ?? [];
}

function exec(q, p) {
  return rowsOf(db.execute(q, p ? JSON.stringify(p) : null));
}

function seedGraph(seed, version) {
  for (const n of seed.narrators) {
    db.execute(
      `CREATE (:Narrator {id: $id, name: $name, rank: $rank, rotba: $rotba, born: $born, died: $died})`,
      JSON.stringify({ ...n, rotba: n.rotba ?? -1, born: n.born ?? -9999, died: n.died ?? -9999 })
    );
  }
  const taught = new Set();
  for (const h of seed.hadiths) {
    db.execute(
      `CREATE (:Hadith {bhid: $bhid, book: $book, number: $number, grade: $grade, clusterId: $clusterId})`,
      JSON.stringify(h)
    );
    h.chains.forEach((chain, ci) => {
      const cid = `${h.bhid}#${ci}`;
      db.execute(
        `MATCH (h:Hadith {bhid: $bhid})
         CREATE (h)-[:HAS_CHAIN]->(:Chain {id: $cid, bhid: $bhid, book: $book, grade: $grade, links: $links})`,
        JSON.stringify({ bhid: h.bhid, cid, book: h.book, grade: h.grade, links: chain.length })
      );
      db.execute(
        `MATCH (h:Hadith {bhid: $bhid}), (c:Narrator {id: $nid}) CREATE (h)-[:NARRATED_BY]->(c)`,
        JSON.stringify({ bhid: h.bhid, nid: chain[0] })
      );
      chain.forEach((nid, pos) => {
        db.execute(
          `MATCH (c:Chain {id: $cid}), (n:Narrator {id: $nid}) CREATE (c)-[:LINK {pos: $pos}]->(n)`,
          JSON.stringify({ cid, nid, pos })
        );
      });
      for (let i = 0; i + 1 < chain.length; i++) {
        const key = `${chain[i]}>${chain[i + 1]}`;
        if (taught.has(key)) continue;
        taught.add(key);
        db.execute(
          `MATCH (a:Narrator {id: $a}), (b:Narrator {id: $b}) CREATE (a)-[:TAUGHT]->(b)`,
          JSON.stringify({ a: chain[i], b: chain[i + 1] })
        );
      }
    });
  }
  db.execute(`CREATE (:Meta {key: 'seedVersion', value: $v})`, JSON.stringify({ v: version }));
}

self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    if (type === "init") {
      await init();
      db = await RelateDb.open("opfs://sanad");
      let stored = null;
      try {
        const r = exec(`MATCH (m:Meta {key: 'seedVersion'}) RETURN m.value AS v`);
        stored = r[0]?.v ?? null;
      } catch {
        stored = null;
      }
      let seeded = false;
      if (stored !== payload.version) {
        if (stored !== null) db.reset();
        seedGraph(payload.seed, payload.version);
        seeded = true;
      }
      self.postMessage({ id, ok: true, result: { path: "opfs", seeded, storedVersion: stored } });
    } else if (type === "exec") {
      self.postMessage({ id, ok: true, result: exec(payload.q, payload.p) });
    } else {
      throw new Error(`unknown message ${type}`);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
