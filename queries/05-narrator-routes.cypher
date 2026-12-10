// How much transmission runs through one narrator: teachers and students.
// Parameter: $id — narrator id.
MATCH (t:Narrator)-[:TAUGHT]->(n:Narrator {id: $id})
WITH n, collect(t.name) AS teachers
MATCH (n)-[:TAUGHT]->(s:Narrator)
RETURN teachers, collect(s.name) AS students;
