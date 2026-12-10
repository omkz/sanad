// Sanad's Relate worker. The WASM package opens OPFS databases only
// inside a dedicated worker, so the engine lives here: the first visit
// builds the graph into a persistent OPFS store, later visits reopen it.
// A Meta node carries the seed version; when the data changes, the store
// is reset and rebuilt instead of serving stale data. Seeding posts
// progress so the page can tell a slow first build from a dead worker.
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

function progress(stage) {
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

function seedGraph(seed, version) {
  progress("seeding narrators");
  createBatch(
    "Narrator",
    seed.narrators.map((n) => ({
      id: n.id,
      name: n.name,
      rank: n.rank,
      rotba: n.rotba ?? -1,
      born: n.born ?? -9999,
      died: n.died ?? -9999,
    })),
    ["id", "name", "rank", "rotba", "born", "died"]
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
  const BATCH = 100;
  for (let i = 0; i < linkRows.length; i += BATCH) {
    const slice = linkRows.slice(i, i + BATCH);
    const params = {};
    const parts = slice.map((r, j) => {
      params[`c${j}`] = r.cid;
      params[`n${j}`] = r.nid;
      params[`p${j}`] = r.pos;
      return `MATCH (c${j}:Chain {id: $c${j}}), (n${j}:Narrator {id: $n${j}}) CREATE (c${j})-[:LINK {pos: $p${j}}]->(n${j})`;
    });
    db.execute(parts.join(" "), JSON.stringify(params));
    if (i % (BATCH * 20) === 0) progress(`linking chains ${i}/${linkRows.length}`);
  }
  progress("linking hadiths");
  for (let i = 0; i < chainRows.length; i += BATCH) {
    const slice = chainRows.slice(i, i + BATCH);
    const params = {};
    const parts = slice.map((r, j) => {
      params[`b${j}`] = r.bhid;
      params[`c${j}`] = r.id;
      return `MATCH (h${j}:Hadith {bhid: $b${j}}), (c${j}:Chain {id: $c${j}}) CREATE (h${j})-[:HAS_CHAIN]->(c${j})`;
    });
    db.execute(parts.join(" "), JSON.stringify(params));
  }
  for (let i = 0; i < narratedRows.length; i += BATCH) {
    const slice = narratedRows.slice(i, i + BATCH);
    const params = {};
    const parts = slice.map((r, j) => {
      params[`b${j}`] = r.bhid;
      params[`n${j}`] = r.nid;
      return `MATCH (h${j}:Hadith {bhid: $b${j}}), (n${j}:Narrator {id: $n${j}}) CREATE (h${j})-[:NARRATED_BY]->(n${j})`;
    });
    db.execute(parts.join(" "), JSON.stringify(params));
  }
  for (let i = 0; i < taughtRows.length; i += BATCH) {
    const slice = taughtRows.slice(i, i + BATCH);
    const params = {};
    const parts = slice.map((r, j) => {
      params[`a${j}`] = r.a;
      params[`b${j}`] = r.b;
      return `MATCH (a${j}:Narrator {id: $a${j}}), (b${j}:Narrator {id: $b${j}}) CREATE (a${j})-[:TAUGHT]->(b${j})`;
    });
    db.execute(parts.join(" "), JSON.stringify(params));
  }
  db.execute(`CREATE (:Meta {key: 'seedVersion', value: $v})`, JSON.stringify({ v: version }));
  progress("seeded");
}

self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    if (type === "init") {
      progress("loading engine");
      // The wasm download can take a while on slow networks; keep the
      // heartbeat going so the page does not mistake it for a dead worker.
      const heartbeat = setInterval(() => progress("loading engine"), 5000);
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
      const openHeartbeat = setInterval(() => progress("opening store"), 5000);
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
