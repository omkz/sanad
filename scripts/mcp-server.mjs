// Sanad MCP server — lets an AI agent check hadith chains against
// the Relate graph instead of guessing. Tools: check_hadith,
// narrator_profile, compare_chains, graph_stats.
// Run: node scripts/mcp-server.mjs   (stdio transport)
import fs from "node:fs";
import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const require = createRequire(import.meta.url);
const { Database } = require("@relate/relate");

const db = Database.open("data/sanad.rl");
const conn = db.connect();
const seed = JSON.parse(fs.readFileSync("data/seed.json", "utf8"));
const byId = new Map(seed.narrators.map((n) => [n.id, n]));
const BREAK = 30000, SUSPENSION = 30001;

function chainVerdict(chain) {
  const real = chain.filter((id) => id !== BREAK && id !== SUSPENSION);
  const weak = real.map((id) => byId.get(id)).filter((n) => n && n.rotba >= 6);
  const impossible = [];
  for (let i = 0; i + 1 < real.length; i++) {
    const t = byId.get(real[i]), s = byId.get(real[i + 1]);
    if (t?.died != null && s?.born != null && s.born > t.died) {
      impossible.push({ teacher: t.latin || t.name, student: s.latin || s.name, teacherDied: t.died, studentBorn: s.born });
    }
  }
  const verdict =
    impossible.length || chain.includes(BREAK) ? "broken" : weak.length || chain.includes(SUSPENSION) ? "weak" : "intact";
  return {
    verdict,
    hasBreakMarker: chain.includes(BREAK),
    hasSuspension: chain.includes(SUSPENSION),
    weakNarrators: weak.map((n) => ({ name: n.latin || n.name, rank: n.rank })),
    impossibleMeetings: impossible,
    narrators: real.map((id) => {
      const n = byId.get(id);
      return n ? { id, name: n.latin || n.shortName || n.name, rank: n.rank, born: n.born, died: n.died } : { id };
    }),
  };
}

const server = new McpServer({ name: "sanad", version: "0.1.0" });

server.tool(
  "check_hadith",
  "Check the narrator chain(s) of a hadith by its id (e.g. 146_1 for Sahih al-Bukhari 1). Returns per-chain verdicts from the Relate graph: intact, weak link, or broken, with the weak narrators and any impossible meetings named.",
  { bhid: z.string().describe("Hadith id like 146_1 (book_number)") },
  async ({ bhid }) => {
    const h = seed.hadiths.find((x) => x.bhid === bhid);
    if (!h) return { content: [{ type: "text", text: JSON.stringify({ error: `unknown hadith ${bhid}` }) }] };
    const inGraph = conn.query(`MATCH (h:Hadith {bhid: $bhid}) RETURN h.book AS book, h.grade AS grade`, { bhid });
    const result = {
      bhid,
      book: h.book,
      number: h.number,
      scholarsGrade: h.grade,
      inRelateGraph: inGraph.rows.length > 0,
      chains: h.chains.map(chainVerdict),
    };
    return { content: [{ type: "text", text: JSON.stringify(result, null, 1) }] };
  }
);

server.tool(
  "narrator_profile",
  "Profile of one narrator by id: name, classical rank, Hijri birth/death years, teachers, students, and recorded critics' verdicts.",
  { id: z.number().describe("Narrator id") },
  async ({ id }) => {
    const n = byId.get(id);
    if (!n) return { content: [{ type: "text", text: JSON.stringify({ error: `unknown narrator ${id}` }) }] };
    const teachers = conn.query(
      `MATCH (t:Narrator)-[:TAUGHT]->(s:Narrator {id: $id}) RETURN t.id AS id, t.name AS name`,
      { id }
    ).rows;
    const students = conn.query(
      `MATCH (t:Narrator {id: $id})-[:TAUGHT]->(s:Narrator) RETURN s.id AS id, s.name AS name`,
      { id }
    ).rows;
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
  "Compare two hadiths' chains (by bhid) and report their common narrators — the common link where the transmission routes meet.",
  { a: z.string(), b: z.string() },
  async ({ a, b }) => {
    const ha = seed.hadiths.find((x) => x.bhid === a);
    const hb = seed.hadiths.find((x) => x.bhid === b);
    if (!ha || !hb) return { content: [{ type: "text", text: JSON.stringify({ error: "unknown hadith id" }) }] };
    const inB = new Set(hb.chains[0] ?? []);
    const common = (ha.chains[0] ?? []).filter((id) => inB.has(id)).map((id) => {
      const n = byId.get(id);
      return { id, name: n?.latin || n?.name };
    });
    return { content: [{ type: "text", text: JSON.stringify({ a, b, commonNarrators: common }, null, 1) }] };
  }
);

server.tool("graph_stats", "Counts of hadiths, narrators, and teacher-student edges in the Relate store.", {}, async () => {
  const count = (q) => conn.query(q, {}).rows[0]?.n;
  return {
    content: [{
      type: "text",
      text: JSON.stringify({
        hadiths: count(`MATCH (h:Hadith) RETURN count(h) AS n`),
        narrators: count(`MATCH (n:Narrator) RETURN count(n) AS n`),
        taughtEdges: count(`MATCH ()-[r:TAUGHT]->() RETURN count(r) AS n`),
      }),
    }],
  };
});

await server.connect(new StdioServerTransport());
