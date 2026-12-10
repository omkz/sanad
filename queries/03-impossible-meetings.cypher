// Meetings that could never have happened: student born after teacher died.
// Years are Hijri; -9999 marks an unknown year in the store.
MATCH (t:Narrator)-[:TAUGHT]->(s:Narrator)
WHERE t.died <> -9999 AND s.born <> -9999 AND s.born > t.died
RETURN t.name AS teacher, t.died AS teacherDied, s.name AS student, s.born AS studentBorn;
