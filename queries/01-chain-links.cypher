// Verify one recorded chain exists in the graph, link by link.
// Parameter: $cid — chain id like "146_1#0" (bhid#index).
MATCH (c:Chain {id: $cid})-[:LINK]->(n:Narrator)
RETURN count(n) AS n;
