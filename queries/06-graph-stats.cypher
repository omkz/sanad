// Size of the graph, as shown in the app's data-proof strip.
MATCH (h:Hadith) RETURN count(h) AS hadiths;
MATCH (n:Narrator) RETURN count(n) AS narrators;
MATCH (c:Chain) RETURN count(c) AS chains;
MATCH ()-[r:LINK]->() RETURN count(r) AS chainLinks;
