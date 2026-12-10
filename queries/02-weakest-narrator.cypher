// The weakest graded narrator in one chain, by the critics' rank scale
// (rotba; -1 in the store means the source gives no rank).
// Parameter: $cid — chain id.
MATCH (c:Chain {id: $cid})-[:LINK]->(n:Narrator)
WHERE n.rotba >= 0
RETURN n.id AS id, n.rotba AS rotba
ORDER BY n.rotba DESC
LIMIT 1;
