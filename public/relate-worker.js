// Sanad's Relate worker. The WASM package opens OPFS databases only
// inside a dedicated worker, so the engine lives here: the first visit
// builds the graph into a persistent OPFS store, later visits reopen it.
// A Meta node carries the seed version; when the data changes, the store
// is reset and rebuilt instead of serving stale data. Seeding posts
// progress (and a heartbeat) so the page can tell a slow first build
// from a dead worker.
import init, { RelateDb } from "./relate/relate.js";

let db = null;
let stage = "starting";

function rowsOf(text) {
  const env = JSON.parse(text);
  if (env.error) throw new Error(JSON.stringify(env.error));
  return env.rows ?? [];
}

function exec(q, p) {
  return rowsOf(db.execute(q, p ? JSON.stringify(p) : null));
}

function progress(s) {
  if (s) stage = s;
  self.postMessage({ type: "progress", stage });
}

/** Create nodes in batches: one statement per 100 nodes keeps the OPFS
 *  write count (and the first-visit wait) far below one-statement-per-row. */
function createBatch(label, rows, fields) {
  const BATCH = 100;
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    const params = {};
    const patterns = slice.map((row, j) => {
      const props = fields.map((f) => `${f}: $p${j}_${f}`).join(", ");
      for (const f of fields) params[`p${j}_${f}`] = row[f];
      return `(:${label} {${props}})`;
    });
    db.execute(`CREATE ${patterns.join(", ")}`, JSON.stringify(params));
  }
}

/** Create relationships with UNWIND: one statement per 200 rows, and the
 *  engine iterates instead of planning hundreds of MATCH clauses. */
function linkBatch(statement, rows) {
  const BATCH = 200;
  for (let i = 0; i < rows.length; i += BATCH) {
    db.execute(statement, JSON.stringify({ rows: rows.slice(i, i + BATCH) }));
  }
}

function seedGraph(seed, version) {
  const heartbeat = setInterval(() => progress(), 5000);
  try {
    progress("seeding narrators");
    createBatch(
      "Narrator",
      seed.narrators.map((n) => ({
        id: n.id,
        name: n.name,
        shortName: n.shortName || "",
        rank: n.rank,
        rotba: n.rotba ?? -1,
        born: n.born ?? -9999,
        died: n.died ?? -9999,
        place: n.place || "",
        latin: n.latin || "",
        opinionsJson: JSON.stringify(n.opinions ?? []),
      })),
      ["id", "name", "shortName", "rank", "rotba", "born", "died", "place", "latin", "opinionsJson"]
    );
    progress("seeding hadiths");
    createBatch(
      "Hadith",
      seed.hadiths.map((h) => ({
        bhid: h.bhid,
        book: h.book,
        number: h.number,
        grade: h.grade,
        clusterId: h.clusterId,
      })),
      ["bhid", "book", "number", "grade", "clusterId"]
    );
    progress("seeding chains");
    const chainRows = [];
    const linkRows = [];
    const narratedRows = [];
    const taught = new Set();
    const taughtRows = [];
    for (const h of seed.hadiths) {
      h.chains.forEach((chain, ci) => {
        const cid = `${h.bhid}#${ci}`;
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
    progress("linking chains");
    linkBatch(
      `UNWIND $rows AS r MATCH (c:Chain {id: r.cid}), (n:Narrator {id: r.nid}) CREATE (c)-[:LINK {pos: r.pos}]->(n)`,
      linkRows
    );
    progress("linking hadiths");
    linkBatch(
      `UNWIND $rows AS r MATCH (h:Hadith {bhid: r.bhid}), (c:Chain {id: r.id}) CREATE (h)-[:HAS_CHAIN]->(c)`,
      chainRows
    );
    linkBatch(
      `UNWIND $rows AS r MATCH (h:Hadith {bhid: r.bhid}), (n:Narrator {id: r.nid}) CREATE (h)-[:NARRATED_BY]->(n)`,
      narratedRows
    );
    linkBatch(
      `UNWIND $rows AS r MATCH (a:Narrator {id: r.a}), (b:Narrator {id: r.b}) CREATE (a)-[:TAUGHT]->(b)`,
      taughtRows
    );
    db.execute(`CREATE (:Meta {key: 'seedVersion', value: $v})`, JSON.stringify({ v: version }));
    progress("seeded");
  } finally {
    clearInterval(heartbeat);
  }
}

self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    if (type === "init") {
      progress("loading engine");
      // The wasm download can take a while on slow networks; keep the
      // heartbeat going so the page does not mistake it for a dead worker.
      const heartbeat = setInterval(() => progress(), 5000);
      try {
        await init();
      } finally {
        clearInterval(heartbeat);
      }
      progress("opening store");
      // Probe OPFS first: some browser environments expose the API but
      // cannot give sync access handles, and the engine hangs or traps
      // there. Failing fast here sends those browsers to the in-memory
      // path in seconds instead of after a long timeout.
      try {
        const root = await navigator.storage.getDirectory();
        const probe = await root.getFileHandle("sanad-probe", { create: true });
        const handle = await probe.createSyncAccessHandle();
        handle.close();
        await root.removeEntry("sanad-probe");
      } catch (probeErr) {
        throw new Error(`OPFS unavailable in this browser: ${probeErr && probeErr.message}`);
      }
      const openHeartbeat = setInterval(() => progress(), 5000);
      try {
        db = await RelateDb.open("opfs://sanad");
      } finally {
        clearInterval(openHeartbeat);
      }
      let stored = null;
      try {
        const r = exec(`MATCH (m:Meta {key: 'seedVersion'}) RETURN m.value AS v`);
        stored = r[0]?.v ?? null;
      } catch {
        stored = null;
      }
      if (stored === payload.version) {
        // Store is current: the page never needs to download the seed.
        self.postMessage({ id, ok: true, result: { path: "opfs", seeded: false, storedVersion: stored } });
      } else {
        self.postMessage({ id, ok: true, result: { path: "opfs", needsSeed: true, storedVersion: stored } });
      }
    } else if (type === "seed") {
      // Always start from an empty store: a previous visit may have
      // died mid-seed and left partial data behind, and seeding on top
      // of it would duplicate every node.
      db.reset();
      seedGraph(payload.seed, payload.version);
      self.postMessage({ id, ok: true, result: { path: "opfs", seeded: true } });
    } else if (type === "exec") {
      self.postMessage({ id, ok: true, result: exec(payload.q, payload.p) });
    } else {
      throw new Error(`unknown message ${type}`);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
