// Every narration of the same hadith across books (one cluster).
// Parameter: $c — cluster id.
MATCH (h:Hadith {clusterId: $c})
RETURN h.bhid AS bhid, h.book AS book, h.number AS number, h.grade AS grade
ORDER BY h.book, h.number;
