// Browser-engine verification without a browser: run the same WASM engine
// the web app ships, seed it with the real graph, and run the app's checks.
import fs from "node:fs";
import { initSync, RelateDb } from "@relate/relate-wasm";

initSync({ module: fs.readFileSync("node_modules/@relate/relate-wasm/relate_bg.wasm") });
const db = new RelateDb();
const seed = JSON.parse(fs.readFileSync("data/seed.json", "utf8"));
const rows = (t) => JSON.parse(t).rows ?? [];

for (const n of seed.narrators) {
  db.execute(
    `CREATE (:Narrator {id: $id, name: $name, rank: $rank, rotba: $rotba, born: $born, died: $died})`,
    JSON.stringify({ ...n, born: n.born ?? -9999, died: n.died ?? -9999 })
  );
}
const taught = new Set();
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

const counts = {
  hadiths: rows(db.execute(`MATCH (h:Hadith) RETURN count(h) AS n`, null))[0].n,
  narrators: rows(db.execute(`MATCH (n:Narrator) RETURN count(n) AS n`, null))[0].n,
  edges: rows(db.execute(`MATCH ()-[r:TAUGHT]->() RETURN count(r) AS n`, null))[0].n,
};
console.log("counts:", counts);

const b1 = seed.hadiths[0];
const chain = b1.chains[0];
const linksOk = chain.slice(0, -1).every((id, i) => {
  const p = rows(
    db.execute(
      `MATCH (a:Narrator {id: $a})-[:TAUGHT]->(b:Narrator {id: $b}) RETURN count(*) AS n`,
      JSON.stringify({ a: id, b: chain[i + 1] })
    )
  );
  return Number(p[0]?.n ?? 0) > 0;
});
console.log("Bukhari 1 every chain link present in graph:", linksOk);

const weakest = rows(
  db.execute(
    `MATCH (n:Narrator) WHERE n.id IN $ids RETURN n.name AS name, n.rotba AS rotba ORDER BY n.rotba DESC LIMIT 1`,
    JSON.stringify({ ids: chain })
  )
);
console.log("Bukhari 1 weakest:", weakest[0]);

const imp = rows(
  db.execute(
    `MATCH (t:Narrator)-[:TAUGHT]->(s:Narrator)
     WHERE t.died <> -9999 AND s.born <> -9999 AND s.born > t.died
     RETURN t.name AS teacher, s.name AS student`,
    null
  )
);
console.log("impossible meetings in whole graph:", imp.length);

const sib = rows(
  db.execute(`MATCH (h:Hadith {clusterId: $c}) RETURN count(h) AS n`, JSON.stringify({ c: b1.clusterId }))
);
console.log("Bukhari 1 cluster siblings:", sib[0]?.n);

const weakHadith = seed.hadiths.find((h) => h.grade === 5);
if (weakHadith) {
  const w = rows(
    db.execute(
      `MATCH (n:Narrator) WHERE n.id IN $ids AND n.rotba >= 6 RETURN n.name AS name, n.rank AS rank`,
      JSON.stringify({ ids: weakHadith.chains.flat() })
    )
  );
  console.log("fabricated example", weakHadith.bhid, "weak narrators:", w.length, w[0]?.rank ?? "");
}

const ok =
  counts.hadiths === seed.hadiths.length &&
  counts.narrators === seed.narrators.length &&
  linksOk;
console.log(ok ? "WASM APP VERIFY PASS" : "WASM APP VERIFY FAIL");
process.exit(ok ? 0 : 1);
