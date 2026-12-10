// Sanad MCP server — lets an AI agent check hadith chains against the
// Relate graph instead of guessing. Tools: check_hadith,
// narrator_profile, compare_chains, graph_stats, verify_paste,
// narrator_influence. Verdicts come from Cypher over the persistent
// store data/sanad.rl, using the same shared logic as the web app
// (src/checks-core.mjs). Seed JSON is read only for hadith texts and
// display names, never for verdicts.
// Run: node scripts/mcp-server.mjs   (stdio transport)
import fs from "node:fs";
import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  CYPHER,
  chainId,
  checksumOk,
  differingWords,
  findForwardMatches,
  manifestVersionOk,
  matchStrength,
  verdictFromParts,
} from "../src/checks-core.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("@relate/relate");

// Data integrity: refuse to start unless the store and seed match the
// build manifest (one version + SHA-256 per artifact). A mismatch
// means the data files are stale or corrupted; rebuild with
// `npm run data` instead of answering from mixed data.
{
  const { createHash } = await import("node:crypto");
  const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync("data/manifest.json", "utf8"));
  } catch {
    console.error("Sanad MCP: data/manifest.json is missing or unreadable. Run `npm run data` to rebuild the data artifacts.");
    process.exit(1);
  }
  const seedHead = JSON.parse(fs.readFileSync("data/seed.json", "utf8"));
  const { seedVersion } = await import("../src/checks-core.mjs");
  if (!manifestVersionOk(manifest, seedHead.version) || seedVersion(seedHead) !== manifest.version) {
    console.error(`Sanad MCP: data version mismatch (manifest ${manifest?.version ?? "none"}, seed ${seedHead.version ?? "none"}). Run \`npm run data\` to rebuild.`);
    process.exit(1);
  }
  if (!checksumOk(manifest, "sanad.rl", sha256("data/sanad.rl"))) {
    console.error("Sanad MCP: checksum mismatch for data/sanad.rl; the store does not match data/manifest.json. Run `npm run data` to rebuild.");
    process.exit(1);
  }
}

const db = Database.open("data/sanad.rl");
const conn = db.connect();
const seed = JSON.parse(fs.readFileSync("data/seed.json", "utf8"));
const byId = new Map(seed.narrators.map((n) => [n.id, n]));
const nameOf = (id) => {
  const n = byId.get(id);
  return n ? n.latin || n.shortName || n.name : String(id);
};
const rows = (q, params = {}) => conn.query(q, params).rows;
const count = (q, params = {}) => rows(q, params)[0]?.n;

/** One chain's verdict from the graph: its own ordered LINKs only. */
function chainVerdictGraph(bhid, chain, ci) {
  const cid = chainId(bhid, ci);
  const linkCount = count(CYPHER.chainLinkCount, { cid });
  const weakestRow = rows(CYPHER.chainWeakest, { cid })[0];
  const weakIds = rows(CYPHER.chainWeak, { cid }).map((r) => r.id);
  const ungradedIds = rows(CYPHER.chainUngraded, { cid }).map((r) => r.id);
  const impossible = rows(CYPHER.chainImpossibleAdjacent, { cid }).map((r) => ({
    teacher: nameOf(r.teacher),
    student: nameOf(r.student),
    teacherDied: byId.get(r.teacher)?.died,
    studentBorn: byId.get(r.student)?.born,
  }));
  const hasBreakMarker = chain.includes(30000);
  const hasSuspension = chain.includes(30001);
  return {
    verdict: verdictFromParts({
      hasBreakMarker,
      hasSuspension,
      weakCount: weakIds.length,
      impossibleCount: impossible.length,
    }),
    pathVerified: linkCount === chain.length,
    weakestNarrator: weakestRow ? { id: weakestRow.id, name: nameOf(weakestRow.id), rotba: weakestRow.rotba } : null,
    weakNarrators: weakIds.map((id) => ({ id, name: nameOf(id), rank: byId.get(id)?.rank })),
    ungradedNarrators: ungradedIds.map((id) => ({ id, name: nameOf(id) })),
    impossibleMeetings: impossible,
    hasBreakMarker,
    hasSuspension,
    narrators: chain.map((id) => {
      const n = byId.get(id);
      return n ? { id, name: nameOf(id), rank: n.rank, born: n.born, died: n.died } : { id };
    }),
  };
}

const server = new McpServer({ name: "sanad", version: "0.2.0" });

server.tool(
  "check_hadith",
  "Check the narrator chain(s) of a hadith by its id (e.g. 146_1 for Sahih al-Bukhari 1). Returns per-chain verdicts computed by Cypher over the Relate store: intact, weak link, or broken, with weak and ungraded narrators and any impossible meetings named. Ungraded means the source gives the narrator no rank; it is never counted as trustworthy.",
  { bhid: z.string().describe("Hadith id like 146_1 (book_number)") },
  async ({ bhid }) => {
    const h = seed.hadiths.find((x) => x.bhid === bhid);
    if (!h) return { content: [{ type: "text", text: JSON.stringify({ error: `unknown hadith ${bhid}` }) }] };
    const inGraph = rows(`MATCH (h:Hadith {bhid: $bhid}) RETURN h.book AS book, h.grade AS grade`, { bhid });
    const result = {
      bhid,
      book: h.book,
      number: h.number,
      scholarsGrade: h.grade,
      inRelateGraph: inGraph.length > 0,
      chains: h.chains.map((c, i) => chainVerdictGraph(bhid, c, i)),
    };
    return { content: [{ type: "text", text: JSON.stringify(result, null, 1) }] };
  }
);

server.tool(
  "narrator_profile",
  "Profile of one narrator by id: name, classical rank (null when ungraded in the source), Hijri birth/death years, teachers, students, and recorded critics' verdicts.",
  { id: z.number().describe("Narrator id") },
  async ({ id }) => {
    const n = byId.get(id);
    if (!n) return { content: [{ type: "text", text: JSON.stringify({ error: `unknown narrator ${id}` }) }] };
    const teachers = rows(
      `MATCH (t:Narrator)-[:TAUGHT]->(s:Narrator {id: $id}) RETURN t.id AS id, t.name AS name`,
      { id }
    );
    const students = rows(
      `MATCH (t:Narrator {id: $id})-[:TAUGHT]->(s:Narrator) RETURN s.id AS id, s.name AS name`,
      { id }
    );
    return {
      content: [{
        type: "text",
        text: JSON.stringify({ ...n, teachers, students }, null, 1),
      }],
    };
  }
);

server.tool(
  "compare_chains",
  "Compare two hadiths' chains (by bhid) and report their common narrators — the common link where the transmission routes meet. Computed in the graph from both chains' LINKs.",
  { a: z.string(), b: z.string() },
  async ({ a, b }) => {
    const common = rows(
      `MATCH (ca:Chain {id: $ca})-[:LINK]->(n:Narrator), (cb:Chain {id: $cb})-[:LINK]->(n)
       RETURN n.id AS id`,
      { ca: chainId(a, 0), cb: chainId(b, 0) }
    ).map((r) => ({ id: r.id, name: nameOf(r.id) }));
    return { content: [{ type: "text", text: JSON.stringify({ a, b, commonNarrators: common }, null, 1) }] };
  }
);

server.tool("graph_stats", "Counts of hadiths, narrators, chains, and chain links in the Relate store.", {}, async () => {
  return {
    content: [{
      type: "text",
      text: JSON.stringify({
        hadiths: count(`MATCH (h:Hadith) RETURN count(h) AS n`),
        narrators: count(`MATCH (n:Narrator) RETURN count(n) AS n`),
        chains: count(`MATCH (c:Chain) RETURN count(c) AS n`),
        chainLinks: count(`MATCH ()-[r:LINK]->() RETURN count(r) AS n`),
        taughtEdges: count(`MATCH ()-[r:TAUGHT]->() RETURN count(r) AS n`),
      }),
    }],
  };
});

server.tool(
  "verify_paste",
  "Match a pasted forwarded hadith text against the stored corpus. Text matching locates candidates; each match's chain verdict comes from the Relate graph. Returns word-match strength, the words in the paste that are not in the matched hadith, and the graph verdicts. No match does not prove a forward fake.",
  { text: z.string().describe("The forwarded hadith text, any language") },
  async ({ text }) => {
    const top = findForwardMatches(seed.hadiths, text, 3).map((m) => ({
      bhid: m.hadith.bhid,
      book: m.hadith.book,
      number: m.hadith.number,
      scholarsGrade: m.hadith.grade,
      wordMatch: Math.round(m.score * 100),
      strength: matchStrength(m.score),
      differingWords: differingWords(text, m.hadith),
      chains: m.hadith.chains.map((c, i) => chainVerdictGraph(m.hadith.bhid, c, i)),
    }));
    return { content: [{ type: "text", text: JSON.stringify({ matches: top }, null, 1) }] };
  }
);

server.tool(
  "narrator_influence",
  "How much of one hadith family's transmission runs through a narrator, and how many routes survive if he is removed. Counted in the graph over recorded Chain routes. Give the narrator id and any hadith id (bhid) from the family.",
  { narratorId: z.number(), bhid: z.string() },
  async ({ narratorId, bhid }) => {
    const h = seed.hadiths.find((x) => x.bhid === bhid);
    const n = byId.get(narratorId);
    if (!h || !n) return { content: [{ type: "text", text: JSON.stringify({ error: "unknown narrator or hadith" }) }] };
    const total = count(CYPHER.influenceTotal, { c: h.clusterId });
    const through = count(CYPHER.influenceThrough, { c: h.clusterId, id: narratorId });
    const corpus = count(CYPHER.influenceCorpus, { id: narratorId });
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          narrator: n.latin || n.name,
          familyRoutes: total,
          routesThrough: through,
          routesSurvivingWithout: total - through,
          corpusRoutes: corpus,
        }),
      }],
    };
  }
);

await server.connect(new StdioServerTransport());
