// Size of the graph, as shown in the app's data-proof strip.
MATCH (h:Hadith) RETURN count(h) AS hadiths;
MATCH (n:Narrator) RETURN count(n) AS narrators;
MATCH ()-[r:TAUGHT]->() RETURN count(r) AS taughtEdges;
