// Meetings that could never have happened, judged only between
// neighbours in the same recorded chain (positions p and p+1).
// Years are Hijri; -9999 marks an unknown year in the store.
// Parameter: $cid — chain id.
MATCH (c:Chain {id: $cid})-[a:LINK]->(t:Narrator), (c)-[b:LINK]->(s:Narrator)
WHERE b.pos = a.pos + 1 AND t.died <> -9999 AND s.born <> -9999 AND s.born > t.died
RETURN t.id AS teacher, s.id AS student;
