// The weakest narrator in a chain, by the critics' rank scale (rotba).
// Parameter: $ids — narrator ids in the chain.
MATCH (n:Narrator)
WHERE n.id IN $ids
RETURN n.name AS name, n.rank AS rank, n.rotba AS rotba
ORDER BY n.rotba DESC
LIMIT 1;
