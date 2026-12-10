// How much transmission runs through one narrator: recorded Chain
// routes in one hadith family that pass through him, and how many
// survive if he is removed. Parameters: $c cluster id, $id narrator id.
MATCH (h:Hadith {clusterId: $c})-[:HAS_CHAIN]->(ch:Chain)
RETURN count(ch) AS familyRoutes;
MATCH (h:Hadith {clusterId: $c})-[:HAS_CHAIN]->(ch:Chain)-[:LINK]->(n:Narrator {id: $id})
RETURN count(DISTINCT ch) AS routesThrough;
