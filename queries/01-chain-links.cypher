// Verify every link of one chain exists in the graph.
// Parameters: $a, $b — narrator ids of two consecutive narrators.
MATCH (a:Narrator {id: $a})-[:TAUGHT]->(b:Narrator {id: $b})
RETURN count(*) AS n;
