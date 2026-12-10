// Sanad — data builder.
// Fetches a clean slice from the open Jawami' al-Kalim API, adds Indonesian
// and English translations from the open fawazahmed0 hadith-api editions,
// writes data/seed.json, builds data/sanad.rl with Relate, and
// prints a plain report of what was loaded and what the checks found.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Database } = require("@relate/relate");

const API = "https://hadith.adhamzahran.com/api";
const CDN = "https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions";
const OUT = path.resolve("data");
fs.mkdirSync(OUT, { recursive: true });

const CACHE = path.resolve(".cache");
fs.mkdirSync(CACHE, { recursive: true });
async function getJson(url) {
  const file = path.join(CACHE, Buffer.from(url).toString("base64url") + ".json");
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  const j = await r.json();
  fs.writeFileSync(file, JSON.stringify(j));
  return j;
}
const rows = (j) => j.rows || j.data || j;
const one = (j) => j.row || j.data || j;

const EDITION_BY_BOOK = {
  146: "bukhari",
  158: "muslim",
  195: "tirmidhi",
  184: "abudawud",
  319: "nasai",
  173: "ibnmajah",
};

// Full-edition maps for Bukhari/Muslim, matched by arabicnumber (the
// numbering Jawami uses), because per-number files drift for Muslim.
const editionMaps = new Map();
async function editionMap(edition) {
  if (!editionMaps.has(edition)) {
    const j = await getJson(`${CDN}/${edition}.min.json`);
    const byArabic = new Map();
    for (const h of j.hadiths || []) {
      if (h.arabicnumber != null && h.text) byArabic.set(Number(h.arabicnumber), h.text);
    }
    editionMaps.set(edition, byArabic);
  }
  return editionMaps.get(edition);
}

async function translation(edition, n) {
  try {
    if (edition.endsWith("bukhari") || edition.endsWith("muslim")) {
      const m = await editionMap(edition);
      if (m.has(n)) return m.get(n);
    }
    const j = await getJson(`${CDN}/${edition}/${n}.min.json`);
    const h = (j.hadiths || [])[0] || j;
    return h.text || "";
  } catch {
    return "";
  }
}

const narrators = new Map();
async function narrator(id) {
  if (!narrators.has(id)) {
    const n = one(await getJson(`${API}/narrators/${id}`));
    narrators.set(id, {
      id: Number(n.id),
      name: n.name,
      shortName: n.shohra || "",
      rank: n.wasf_rotba || "",
      // No rank in the source stays null (ungraded). It must never default
      // to 0, which the checks would read as the strongest grade.
      rotba: n.rotba ? Number(n.rotba) : null,
      born: n.date_of_birth ? Number(n.date_of_birth) : null,
      died: n.death_year ? Number(n.death_year) : null,
      place: n.baladekama || "",
    });
  }
  return narrators.get(id);
}

async function loadHadith(bhid, bookLabel) {
  const editionBase = EDITION_BY_BOOK[Number(bhid.split("_")[0])] || null;
  const h = one(await getJson(`${API}/hadith/${bhid}`));
  const t = one(await getJson(`${API}/hadith_text/${bhid}`));
  const sanads = rows(await getJson(`${API}/sanad?bhid=${bhid}&limit=20`));
  const chains = [];
  for (const s of sanads) {
    const ids = s.rawy_ids.split(",").map((x) => x.trim()).filter(Boolean);
    const chain = [];
    for (const id of [...ids].reverse()) chain.push(await narrator(id));
    chains.push(chain.map((n) => n.id));
  }
  const num = Number(h.hadith_num);
  const [idText, enText] = editionBase
    ? await Promise.all([
        translation(`ind-${editionBase}`, num),
        translation(`eng-${editionBase}`, num),
      ])
    : ["", ""];
  return {
    bhid,
    book: bookLabel,
    number: num,
    grade: Number(h.hokm),
    clusterId: h.cluster_id,
    arabic: t.clean_text || "",
    indonesian: idText,
    english: enText,
    chains,
  };
}

const hadiths = [];
async function tryLoad(bhid, book) {
  try {
    hadiths.push(await loadHadith(bhid, book));
  } catch (e) {
    console.log("skipped", bhid, "-", e.message);
  }
}
// Sahih al-Bukhari (book 146) 1..100, Sahih Muslim (book 158) 1..100 (some numbers absent)
for (let n = 1; n <= 300; n++) await tryLoad(`146_${n}`, "Sahih al-Bukhari");
for (let n = 1; n <= 300; n++) await tryLoad(`158_${n}`, "Sahih Muslim");
// Weak (hokm 2) and fabricated (hokm 5) examples from the wider corpus
for (const grade of [5, 2]) {
  const list = rows(await getJson(`${API}/hadith?hokm=${grade}&limit=20`));
  for (const h of list) {
    const b = one(await getJson(`${API}/books/${h.book_id}`));
    await tryLoad(h.bhid, b.name || `Book ${h.book_id}`);
  }
}
// Comparison material: every narration sharing Bukhari 1's cluster
const clusterId = hadiths[0].clusterId;
const siblings = rows(await getJson(`${API}/hadith?cluster_id=${clusterId}&limit=20`));
for (const h of siblings) {
  if (hadiths.some((x) => x.bhid === h.bhid)) continue;
  const b = one(await getJson(`${API}/books/${h.book_id}`));
  await tryLoad(h.bhid, b.name || `Book ${h.book_id}`);
}

// Classical critics' verdicts per narrator (skip the chain-marker pseudo-narrators).
const latin = JSON.parse(fs.readFileSync("scripts/latin-names.json", "utf8"));
const criticNames = new Map();
async function criticName(alemId) {
  if (!criticNames.has(alemId)) {
    try {
      const c = one(await getJson(`${API}/critics?alem_id=${alemId}&limit=1`));
      const row = Array.isArray(c) ? c[0] : c;
      criticNames.set(alemId, row?.rawy_shohra || row?.name || "");
    } catch {
      criticNames.set(alemId, "");
    }
  }
  return criticNames.get(alemId);
}
for (const n of narrators.values()) {
  n.latin = latin[String(n.id)] || "";
  n.opinions = [];
  if (n.id === 30000 || n.id === 30001) continue;
  try {
    const ops = rows(await getJson(`${API}/critic_opinions?rawy_id=${n.id}&limit=6`));
    for (const o of ops) {
      n.opinions.push({ critic: await criticName(String(o.alem_id)), opinion: o.opinion });
    }
  } catch {
    /* opinions are enrichment; a miss must not sink the build */
  }
}

const seed = {
  builtAt: new Date().toISOString(),
  sources: [
    "Jawami' al-Kalim open dataset via hadith.adhamzahran.com API (chains, narrator biographies, verdicts)",
    "fawazahmed0/hadith-api editions (Unlicense) for Indonesian and English translations",
  ],
  hadiths,
  narrators: [...narrators.values()],
};
// One content version ties every artifact together: seed, texts, text
// index, cluster files, the OPFS store marker, and the manifest.
const { seedVersion, buildTextIndex } = await import("../src/checks-core.mjs");
const VERSION = seedVersion(seed);
seed.version = VERSION;
fs.writeFileSync(path.join(OUT, "seed.json"), JSON.stringify(seed, null, 1));
// The app never bundles the seed. It ships as static files the browser
// fetches only when needed: seed.json for first-visit seeding and the
// no-engine fallback, text-index.json for paste matching and text
// search, and one small file per cluster for the hadith a reader opens.
fs.mkdirSync(path.resolve("public/data/clusters"), { recursive: true });
fs.writeFileSync(path.resolve("public/data/seed.json"), JSON.stringify(seed));
const textEntries = hadiths.map((h) => ({
  bhid: h.bhid, book: h.book, number: h.number, grade: h.grade,
  clusterId: h.clusterId, arabic: h.arabic, indonesian: h.indonesian, english: h.english,
}));
fs.writeFileSync(path.resolve("public/data/texts.json"), JSON.stringify(textEntries));
fs.writeFileSync(
  path.resolve("public/data/text-index.json"),
  JSON.stringify({ version: VERSION, ...buildTextIndex(textEntries) })
);
const byCluster = new Map();
for (const h of hadiths) {
  if (!byCluster.has(h.clusterId)) byCluster.set(h.clusterId, []);
  byCluster.get(h.clusterId).push({
    bhid: h.bhid, book: h.book, number: h.number, grade: h.grade,
    arabic: h.arabic, indonesian: h.indonesian, english: h.english,
  });
}
for (const [clusterId, list] of byCluster) {
  fs.writeFileSync(
    path.resolve(`public/data/clusters/${clusterId}.json`),
    JSON.stringify({ version: VERSION, clusterId, hadiths: list })
  );
}
// The seed version ships as a tiny generated module so the browser can
// tell whether its OPFS store is current without downloading the seed.
fs.writeFileSync(
  path.resolve("src/data-version.ts"),
  `// Generated by scripts/build-data.mjs. Content version of the seed data;\n// the browser compares it with the version stored in its OPFS store.\nexport const SEED_VERSION = "${VERSION}";\n`
);

// Build the Relate store judges can inspect.
const storePath = path.join(OUT, "sanad.rl");
if (fs.existsSync(storePath)) fs.unlinkSync(storePath);
const db = Database.open(storePath);
const conn = db.connect();
for (const n of seed.narrators) {
  conn.query(
    `CREATE (:Narrator {id: $id, name: $name, shortName: $shortName, rank: $rank,
                        rotba: $rotba, born: $born, died: $died, place: $place,
                        latin: $latin, opinionsJson: $opinionsJson})`,
    {
      ...n,
      rotba: n.rotba ?? -1,
      born: n.born ?? -9999,
      died: n.died ?? -9999,
      latin: n.latin || "",
      opinionsJson: JSON.stringify(n.opinions ?? []),
    }
  );
}
// Each recorded transmission is a Chain node owning its ordered LINKs, so
// checks traverse one real chain instead of combinations stitched together
// from the global TAUGHT edges. TAUGHT stays as a derived convenience for
// teacher/student listings; verdicts never read it.
const taught = new Set();
for (const h of hadiths) {
  conn.query(
    `CREATE (:Hadith {bhid: $bhid, book: $book, number: $number, grade: $grade, clusterId: $clusterId})`,
    h
  );
  h.chains.forEach((chain, ci) => {
    const cid = `${h.bhid}#${ci}`;
    conn.query(
      `MATCH (h:Hadith {bhid: $bhid})
       CREATE (h)-[:HAS_CHAIN]->(:Chain {id: $cid, bhid: $bhid, book: $book, grade: $grade, links: $links})`,
      { bhid: h.bhid, cid, book: h.book, grade: h.grade, links: chain.length }
    );
    conn.query(
      `MATCH (h:Hadith {bhid: $bhid}), (c:Narrator {id: $nid}) CREATE (h)-[:NARRATED_BY]->(c)`,
      { bhid: h.bhid, nid: chain[0] }
    );
    chain.forEach((nid, pos) => {
      conn.query(
        `MATCH (c:Chain {id: $cid}), (n:Narrator {id: $nid}) CREATE (c)-[:LINK {pos: $pos}]->(n)`,
        { cid, nid, pos }
      );
    });
    for (let i = 0; i + 1 < chain.length; i++) {
      const key = `${chain[i]}>${chain[i + 1]}`;
      if (taught.has(key)) continue;
      taught.add(key);
      conn.query(
        `MATCH (a:Narrator {id: $a}), (b:Narrator {id: $b}) CREATE (a)-[:TAUGHT]->(b)`,
        { a: chain[i], b: chain[i + 1] }
      );
    }
  });
}
db.checkpoint();

// Keep the downloadable copy in public/ in sync, so the deployed site and
// the repo never ship a stale store next to fresh seed data.
fs.mkdirSync(path.resolve("public/data"), { recursive: true });
fs.copyFileSync(storePath, path.resolve("public/data/sanad.rl"));

// Integrity manifest: one version + a SHA-256 per artifact. The browser
// verifies every data file it fetches against this manifest, and the
// MCP server refuses to start if the store's checksum differs, so a
// stale or corrupted artifact is refetched/rebuilt, never mixed in.
const { createHash } = await import("node:crypto");
const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const manifestFiles = {};
for (const name of ["seed.json", "texts.json", "text-index.json", "sanad.rl"]) {
  manifestFiles[name] = sha256(path.resolve(`public/data/${name}`));
}
for (const clusterId of byCluster.keys()) {
  manifestFiles[`clusters/${clusterId}.json`] = sha256(path.resolve(`public/data/clusters/${clusterId}.json`));
}
const manifest = { version: VERSION, files: manifestFiles };
fs.writeFileSync(path.resolve("public/data/manifest.json"), JSON.stringify(manifest));
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1));
console.log(`manifest: version ${VERSION}, ${Object.keys(manifestFiles).length} files checksummed`);

// Plain report: what loaded, and what the checks find in real data.
// Counts use the same shared verdict logic as the app, so the report,
// the UI, and the README can never disagree.
const { checkChain } = await import("../src/checks-core.mjs");
const byId = new Map(seed.narrators.map((n) => [n.id, n]));
let intact = 0, withWeak = 0, impossible = 0;
for (const h of hadiths) {
  const reports = h.chains.map((c) => checkChain(c, byId));
  if (reports.some((r) => r.verdict === "intact")) intact++;
  if (reports.some((r) => r.weakNarrators.length > 0)) withWeak++;
  impossible += reports.reduce((a, r) => a + r.impossible.length, 0);
}
console.log("=== Sanad data report ===");
console.log("hadiths:", hadiths.length);
console.log("narrators:", seed.narrators.length);
console.log("chains:", hadiths.reduce((a, h) => a + h.chains.length, 0));
console.log("hadiths with at least one clean chain:", intact);
console.log("hadiths touching a weak narrator (rotba>=6):", withWeak);
console.log("narrators ungraded in source (rotba null):", seed.narrators.filter((n) => n.rotba == null).length);
console.log("impossible meetings found (student born after teacher died):", impossible);
console.log("translations filled (ID):", hadiths.filter((h) => h.indonesian).length, "/", hadiths.length);
console.log("translations filled (EN):", hadiths.filter((h) => h.english).length, "/", hadiths.length);
console.log("cluster siblings for Bukhari 1:", siblings.length);
console.log("chains with source break marker (30000):", hadiths.reduce((a, h) => a + h.chains.filter((c) => c.includes(30000)).length, 0));
console.log("chains with suspension marker (30001):", hadiths.reduce((a, h) => a + h.chains.filter((c) => c.includes(30001)).length, 0));
console.log("narrators with critics' verdicts:", seed.narrators.filter((n) => n.opinions?.length).length, "/", seed.narrators.length);
console.log("narrators with Latin names:", seed.narrators.filter((n) => n.latin).length);
console.log("store bytes:", fs.statSync(storePath).size);
console.log("DATA BUILD PASS");
