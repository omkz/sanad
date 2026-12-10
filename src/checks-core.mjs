// Shared chain-check logic and Cypher, used by the web app (via
// src/checks.ts) and by the MCP server (scripts/mcp-server.mjs).
// One source of truth: the browser, the seed fallback, and the agent
// tools must never disagree about a verdict.

/** rotba scale in the Jawami data: 1 = strongest … higher = weaker.
 *  Null means the source gives no rank. Unknown is never "trustworthy". */
export const WEAK_ROTBA = 6;

/** Jawami pseudo-narrators that mark chain defects in the source data. */
export const BREAK_MARKER = 30000;
export const SUSPENSION_MARKER = 30001;

export function isImpossibleMeeting(teacher, student) {
  if (teacher.died == null || student.born == null) return false;
  return student.born > teacher.died;
}

export function verdictFromParts({ hasBreakMarker, hasSuspension, weakCount, impossibleCount }) {
  if (impossibleCount > 0 || hasBreakMarker) return "broken";
  if (weakCount > 0 || hasSuspension) return "weak";
  return "intact";
}

/** Check one recorded chain. Meetings are judged only between neighbours
 *  in this chain (positions p and p+1), never across the whole member set:
 *  a chain is a specific transmission, not a bag of people. */
export function checkChain(chain, byId) {
  const hasBreakMarker = chain.includes(BREAK_MARKER);
  const hasSuspension = chain.includes(SUSPENSION_MARKER);
  const real = chain.filter((id) => id !== BREAK_MARKER && id !== SUSPENSION_MARKER);
  const narrators = real.map((id) => byId.get(id)).filter((n) => !!n);
  const graded = narrators.filter((n) => n.rotba != null);
  const ungraded = narrators.filter((n) => n.rotba == null);
  const weakNarrators = graded.filter((n) => n.rotba >= WEAK_ROTBA);
  const weakest = graded.length ? [...graded].sort((a, b) => b.rotba - a.rotba)[0] : null;
  const impossible = [];
  const tightMeetings = [];
  for (let i = 0; i + 1 < narrators.length; i++) {
    const teacher = narrators[i];
    const student = narrators[i + 1];
    if (isImpossibleMeeting(teacher, student)) {
      impossible.push({ teacher, student });
    } else if (teacher.died != null && student.born != null) {
      const age = teacher.died - student.born;
      if (age >= 0 && age < 10) tightMeetings.push({ teacher, student, age });
    }
  }
  return {
    chain,
    pathVerified: narrators.length === real.length,
    weakest,
    weakNarrators,
    ungraded,
    impossible,
    hasBreakMarker,
    hasSuspension,
    tightMeetings,
    verdict: verdictFromParts({
      hasBreakMarker,
      hasSuspension,
      weakCount: weakNarrators.length,
      impossibleCount: impossible.length,
    }),
  };
}

export function commonNarrators(a, b) {
  const inB = new Set(b);
  return a.filter((id) => inB.has(id));
}

export function tokenize(text) {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3);
}

export function findForwardMatches(hadiths, pasted, limit = 5) {
  const queryWords = new Set(tokenize(pasted));
  if (queryWords.size < 3) return [];
  const scored = [];
  for (const h of hadiths) {
    const haystack = new Set([...tokenize(h.arabic), ...tokenize(h.indonesian), ...tokenize(h.english)]);
    let matched = 0;
    for (const w of queryWords) if (haystack.has(w)) matched++;
    if (matched >= 3) scored.push({ hadith: h, score: matched / queryWords.size, matchedWords: matched });
  }
  return scored.sort((a, b) => b.score - a.score || b.matchedWords - a.matchedWords).slice(0, limit);
}

export function matchStrength(score) {
  if (score >= 0.8) return "strong";
  if (score >= 0.5) return "close";
  return "partial";
}

export function differingWords(pasted, h, cap = 12) {
  const haystack = new Set([...tokenize(h.arabic), ...tokenize(h.indonesian), ...tokenize(h.english)]);
  const seen = new Set();
  const out = [];
  for (const w of tokenize(pasted)) {
    if (!haystack.has(w) && !seen.has(w)) {
      seen.add(w);
      out.push(w);
      if (out.length >= cap) break;
    }
  }
  return out;
}

/** Seed-side influence math. The Relate version (CYPHER.influence*) must
 *  return the same numbers; both count recorded Chain routes. */
export function narratorInfluence(hadiths, clusterId, narratorId) {
  const family = hadiths.filter((h) => h.clusterId === clusterId);
  let routesTotal = 0;
  let routesThrough = 0;
  for (const h of family) {
    for (const chain of h.chains) {
      routesTotal++;
      if (chain.includes(narratorId)) routesThrough++;
    }
  }
  let corpusRoutes = 0;
  for (const h of hadiths) {
    for (const chain of h.chains) if (chain.includes(narratorId)) corpusRoutes++;
  }
  return { routesTotal, routesThrough, routesSurviving: routesTotal - routesThrough, corpusRoutes };
}

export function narratorSourceUrl(id) {
  return `https://hadith.adhamzahran.com/#view=narrator&id=${id}`;
}

export function chainId(bhid, index) {
  return `${bhid}#${index}`;
}

/** Cypher over the Chain schema. A Chain node owns its ordered LINKs, so
 *  every check traverses one recorded transmission — never combinations
 *  stitched together from other chains. rotba -1 in the store = ungraded;
 *  born/died -9999 = unknown year. */
/** Content version of the seed data. Any data change produces a new
 *  version, which makes a browser's OPFS store rebuild instead of going
 *  stale. build-data.mjs stamps this into src/data-version.ts so the
 *  browser can check its store without downloading the seed. */
export function seedVersion(seed) {
  const basis = JSON.stringify({
    builtAt: seed.builtAt,
    hadiths: seed.hadiths.map((h) => [h.bhid, h.chains]),
    narrators: seed.narrators.map((n) => [n.id, n.rotba, n.born, n.died]),
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < basis.length; i++) {
    hash ^= basis.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `v${hash.toString(16)}`;
}

export function shouldReseed(storedVersion, currentVersion) {
  return storedVersion !== currentVersion;
}

export const CYPHER = {
  chainLinkCount: `MATCH (c:Chain {id: $cid})-[:LINK]->(n:Narrator) RETURN count(n) AS n`,
  chainWeakest: `MATCH (c:Chain {id: $cid})-[:LINK]->(n:Narrator)
    WHERE n.rotba >= 0
    RETURN n.id AS id, n.rotba AS rotba ORDER BY n.rotba DESC LIMIT 1`,
  chainWeak: `MATCH (c:Chain {id: $cid})-[:LINK]->(n:Narrator)
    WHERE n.rotba >= ${WEAK_ROTBA} RETURN n.id AS id`,
  chainUngraded: `MATCH (c:Chain {id: $cid})-[:LINK]->(n:Narrator)
    WHERE n.rotba < 0 AND n.id <> ${BREAK_MARKER} AND n.id <> ${SUSPENSION_MARKER}
    RETURN n.id AS id`,
  chainImpossibleAdjacent: `MATCH (c:Chain {id: $cid})-[a:LINK]->(t:Narrator), (c)-[b:LINK]->(s:Narrator)
    WHERE b.pos = a.pos + 1 AND t.died <> -9999 AND s.born <> -9999 AND s.born > t.died
    RETURN t.id AS teacher, s.id AS student`,
  chainTightAdjacent: `MATCH (c:Chain {id: $cid})-[a:LINK]->(t:Narrator), (c)-[b:LINK]->(s:Narrator)
    WHERE b.pos = a.pos + 1 AND t.died <> -9999 AND s.born <> -9999
      AND t.died - s.born >= 0 AND t.died - s.born < 10
    RETURN t.id AS teacher, s.id AS student, t.died - s.born AS age`,
  clusterCount: `MATCH (h:Hadith {clusterId: $c}) RETURN count(h) AS n`,
  influenceTotal: `MATCH (h:Hadith {clusterId: $c})-[:HAS_CHAIN]->(ch:Chain) RETURN count(ch) AS n`,
  influenceThrough: `MATCH (h:Hadith {clusterId: $c})-[:HAS_CHAIN]->(ch:Chain)-[:LINK]->(n:Narrator {id: $id})
    RETURN count(DISTINCT ch) AS n`,
  influenceCorpus: `MATCH (ch:Chain)-[:LINK]->(n:Narrator {id: $id}) RETURN count(DISTINCT ch) AS n`,
  graphStats: `MATCH (h:Hadith) RETURN count(h) AS n`,
  hadithList:
    `MATCH (h:Hadith) RETURN h.bhid AS bhid, h.book AS book, h.number AS number, h.grade AS grade, h.clusterId AS clusterId ORDER BY h.book, h.number`,
  hadithChains:
    `MATCH (h:Hadith {bhid: $bhid})-[:HAS_CHAIN]->(c:Chain)-[l:LINK]->(n:Narrator)
     RETURN c.id AS cid, l.pos AS pos, n.id AS nid, n.name AS name, n.shortName AS shortName,
            n.rank AS rank, n.rotba AS rotba, n.born AS born, n.died AS died, n.place AS place, n.latin AS latin
     ORDER BY c.id, l.pos`,
  narratorById:
    `MATCH (n:Narrator {id: $id})
     RETURN n.id AS id, n.name AS name, n.shortName AS shortName, n.rank AS rank, n.rotba AS rotba,
            n.born AS born, n.died AS died, n.place AS place, n.latin AS latin, n.opinionsJson AS opinionsJson`,
  teachersOf:
    `MATCH (t:Narrator)-[:TAUGHT]->(n:Narrator {id: $id}) RETURN t.id AS id, t.name AS name, t.shortName AS shortName, t.latin AS latin ORDER BY t.name`,
  studentsOf:
    `MATCH (n:Narrator {id: $id})-[:TAUGHT]->(s:Narrator) RETURN s.id AS id, s.name AS name, s.shortName AS shortName, s.latin AS latin ORDER BY s.name`,
  hadithsOfNarrator:
    `MATCH (c:Chain)-[:LINK]->(n:Narrator {id: $id})
     RETURN DISTINCT c.bhid AS bhid, c.book AS book, c.grade AS grade ORDER BY c.book, c.bhid`,
  clusterSiblings:
    `MATCH (h:Hadith {clusterId: $c}) OPTIONAL MATCH (h)-[:HAS_CHAIN]->(ch:Chain)
     RETURN h.bhid AS bhid, h.book AS book, h.number AS number, h.grade AS grade, count(ch) AS chains
     ORDER BY h.book, h.number`,
  chainCount:
    `MATCH (c:Chain) RETURN count(c) AS n`,
  cleanCountRows:
    `MATCH (c:Chain)-[l:LINK]->(n:Narrator)
     RETURN c.bhid AS bhid, c.id AS cid, l.pos AS pos, n.id AS nid, n.rotba AS rotba, n.born AS born, n.died AS died
     ORDER BY c.id, l.pos`,
};
