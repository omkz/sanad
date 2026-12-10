// Browser-engine verification without a browser: run the same WASM engine
// the web app ships, build the same Chain graph, and run the app's shared
// Cypher checks (src/checks-core.mjs) against it.
import fs from "node:fs";
import { initSync, RelateDb } from "@relate/relate-wasm";
import { CYPHER, chainId, narratorInfluence } from "../src/checks-core.mjs";

initSync({ module: fs.readFileSync("node_modules/@relate/relate-wasm/relate_bg.wasm") });
const db = new RelateDb();
const seed = JSON.parse(fs.readFileSync("data/seed.json", "utf8"));
const rows = (t) => JSON.parse(t).rows ?? [];
const q = (s, p) => rows(db.execute(s, p ? JSON.stringify(p) : null));

for (const n of seed.narrators) {
  db.execute(
    `CREATE (:Narrator {id: $id, name: $name, rank: $rank, rotba: $rotba, born: $born, died: $died})`,
    JSON.stringify({ ...n, rotba: n.rotba ?? -1, born: n.born ?? -9999, died: n.died ?? -9999 })
  );
}
for (const h of seed.hadiths) {
  db.execute(
    `CREATE (:Hadith {bhid: $bhid, book: $book, number: $number, grade: $grade, clusterId: $clusterId})`,
    JSON.stringify(h)
  );
  h.chains.forEach((chain, ci) => {
    const cid = chainId(h.bhid, ci);
    db.execute(
      `MATCH (h:Hadith {bhid: $bhid})
       CREATE (h)-[:HAS_CHAIN]->(:Chain {id: $cid, bhid: $bhid, book: $book, grade: $grade, links: $links})`,
      JSON.stringify({ bhid: h.bhid, cid, book: h.book, grade: h.grade, links: chain.length })
    );
    chain.forEach((nid, pos) => {
      db.execute(
        `MATCH (c:Chain {id: $cid}), (n:Narrator {id: $nid}) CREATE (c)-[:LINK {pos: $pos}]->(n)`,
        JSON.stringify({ cid, nid, pos })
      );
    });
  });
}

const counts = {
  hadiths: q(`MATCH (h:Hadith) RETURN count(h) AS n`)[0].n,
  narrators: q(`MATCH (n:Narrator) RETURN count(n) AS n`)[0].n,
  chains: q(`MATCH (c:Chain) RETURN count(c) AS n`)[0].n,
  links: q(`MATCH ()-[r:LINK]->() RETURN count(r) AS n`)[0].n,
};
console.log("counts:", counts);

const b1 = seed.hadiths[0];
const cid = chainId(b1.bhid, 0);
const linkCount = q(CYPHER.chainLinkCount, { cid })[0]?.n;
console.log("Bukhari 1 chain links in graph:", linkCount, "of", b1.chains[0].length);

const weakest = q(CYPHER.chainWeakest, { cid })[0];
console.log("Bukhari 1 weakest (rotba):", weakest);

const imp = q(CYPHER.chainImpossibleAdjacent, { cid });
console.log("Bukhari 1 adjacent impossible meetings:", imp.length);

const ungraded = q(CYPHER.chainUngraded, { cid });
console.log("Bukhari 1 ungraded narrators:", ungraded.length);

// Graph influence must equal the seed computation, narrator by narrator spot check.
const yahya = 8272;
const gTotal = q(CYPHER.influenceTotal, { c: b1.clusterId })[0]?.n;
const gThrough = q(CYPHER.influenceThrough, { c: b1.clusterId, id: yahya })[0]?.n;
const sInf = narratorInfluence(seed.hadiths, b1.clusterId, yahya);
console.log("influence graph vs seed:", { gTotal, gThrough }, sInf);

const weakHadith = seed.hadiths.find((h) => h.grade === 5);
let weakOk = true;
if (weakHadith) {
  const w = q(CYPHER.chainWeak, { cid: chainId(weakHadith.bhid, 0) });
  console.log("fabricated example", weakHadith.bhid, "weak narrators:", w.length);
  weakOk = w.length > 0;
}

const ok =
  counts.hadiths === seed.hadiths.length &&
  counts.narrators === seed.narrators.length &&
  counts.chains === seed.hadiths.reduce((a, h) => a + h.chains.length, 0) &&
  linkCount === b1.chains[0].length &&
  imp.length === 0 &&
  gTotal === sInf.routesTotal &&
  gThrough === sInf.routesThrough &&
  weakOk;
console.log(ok ? "WASM APP VERIFY PASS" : "WASM APP VERIFY FAIL");
process.exit(ok ? 0 : 1);
