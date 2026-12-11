# Sanad

See the chain behind a hadith, and where it breaks.

A hadith is never just a text. It travels with a chain of named people
who passed it on, from a Companion of the Prophet to the scholar who
wrote it down. Hadith scholars spent centuries checking those chains one
person at a time: was this narrator trustworthy, could these two people
have met, where is the weak link?

Sanad puts that record in a Relate graph so anyone can run the same
checks. Paste a hadith you received in a group chat and Sanad finds the
closest match. Open it and the chain is drawn person by person. Press
**Check this chain** and you get a plain answer: the chain is intact, a
narrator is weak (named, with what the classical critics said about
him), or the chain is broken. Put the same hadith from two books side by
side and the narrator where their chains meet is highlighted.

Sanad gives no fatwa. It shows the chain and the scholars' verdicts,
with sources, so you can look for yourself. It also keeps two questions
separate: whether the chain is sound, and whether the hadith as a whole
is authentic. Sanad answers the first; the scholars' grading, shown on
every hadith, answers the second. Every verdict links back to its
source record.

**Demo:** https://omkz.github.io/sanad/ — the Relate engine runs in
your browser. No account, no install. English and Indonesian interface;
hadith texts in Arabic with Indonesian and English translations.

A quick tour: open Sahih al-Bukhari 1 and check it (intact; click the
weakest narrator to read the critics). Then a fabricated example, where
the weak narrators are named. Then Sahih Muslim 9, whose chain the
source data itself marks as broken. Then compare Bukhari 1 with one of
its sibling narrations.

![Sanad checking Sahih al-Bukhari 1](screenshots/sanad.png)

![A broken chain in Sahih Muslim 9](screenshots/sanad-muslim9.png)

**Explore routes** opens a fullscreen map that merges every recorded
chain of a hadith's family into one diagram: Companions at the top,
compilers at the bottom, line thickness growing with the number of
routes through it. The layout is backbone-first — narrators every
route passes through, the common links scholars call the madar, sit
ringed on a centre spine with the branches balanced either side. For
Sahih al-Bukhari 1 the map shows all 34 routes converging on Yahya
ibn Sa'id before fanning out to al-Bukhari, Muslim, al-Tirmidhi, and
the rest. It opens on an overview of the whole network at a zoom
where the names stay readable — on narrow screens it frames the
source, the spine, and the first fan-out instead of shrinking the
map to fit — with a Focus spine button for a close look at the
common links. Drag to pan, scroll or pinch to zoom, fit or reset
from the toolbar, and highlight this hadith's own chain or the weak
routes; inactive routes stay visible under a highlight so the rest
of the network never disappears. Tapping a narrator highlights his
routes and opens his record in a side drawer (a bottom sheet on
phones), and the view recentres around the drawer. Highlighting
never invents or hides a relationship: the active chain stays teal
at full strength, other routes dim to about a third opacity but
remain traceable, weak or broken routes turn red when the weak-route
filter is on, and common links keep their gold ring in every state. The diagram is laid out with ELK's
layered algorithm (loaded only when the map opens), each narrator's
generation pinned so the Companion-to-compiler order holds. Dense
generations wrap into stacked sub-rows inside their generation band
instead of stretching the canvas sideways — Bukhari 1's widest
generation holds 22 narrators, and the whole map now spans about
1,830 × 1,240 units instead of 4,035 × 970 — with the branches
balanced by total width either side of the spine. Edges route
orthogonally through the gaps between sub-rows, bundled per student
and threaded through clear gutters so no line ever passes through a
narrator box: on Bukhari 1's family that is 14 line crossings and
zero overlaps across all 69 recorded edges, checked by tests along
with Playwright screenshots of the map on desktop and mobile.

![Routes map for Sahih al-Bukhari 1's family](screenshots/sanad-routes-map.png)

On a phone the same map opens fullscreen, framed from the source
down the spine, with the narrator record as a bottom sheet:

![Routes map on a phone](screenshots/sanad-routes-map-mobile.png)

## Run it yourself

```bash
npm install
npm run data    # rebuild data/seed.json + data/sanad.rl from open sources
npm test
npm run test:visual   # Playwright screenshots of the routes map (needs: npx playwright install chromium)
npm run dev
npm run build
```

The MCP server runs over stdio, from the repo root:

```bash
node scripts/mcp-server.mjs
```

Point any MCP client at that command. It opens `data/sanad.rl`
directly and refuses to start if the store does not match the
integrity manifest. Tools: `check_hadith`, `narrator_profile`,
`compare_chains`, `graph_stats`, `verify_paste`,
`narrator_influence`.

## How Relate is used

The graph is one Relate file, `data/sanad.rl`, committed here so anyone
can open it. Its schema keeps every recorded transmission intact:
`Hadith` nodes own `Chain` nodes, and each Chain owns its ordered
`LINK` edges to `Narrator` nodes (position included), so a check always
traverses one real chain — never a route stitched together from other
chains. `TAUGHT` edges exist as a derived convenience for
teacher/student listings; verdicts never read them.

The MCP server opens `data/sanad.rl` directly. The browser demo keeps
its own persistent store: on the first visit it builds the graph into
an OPFS database inside a worker, and later visits reopen that store
instead of rebuilding (about 0.7s instead of 3s in our test). A
seed-version marker inside the store forces a rebuild when the data
changes, so nobody is stuck with stale data. We tried importing the
.rl file's bytes into OPFS directly; the WASM package has no import
API, and its OPFS layout (a catalog plus WAL slots) is a different
container from the single-file store, so the browser store is seeded
from the same data `data/sanad.rl` was built from (`npm run data`
writes both). Browsers without OPFS support build the graph in memory
for that visit, and the status line says which path is active.

The app does not bundle the dataset. The JavaScript bundle is about
267 KB; the seed data ships as static files the browser fetches only
when needed. On a repeat visit with a current OPFS store, the seed is
never downloaded at all — the page asks the store for everything
structural: the hadith list, the counts, each hadith's chains, the
narrator panel (biography, critics' verdicts, teachers and students
from `TAUGHT`, hadiths from `LINK`), route influence, and every chain
verdict, all as Cypher from one shared module (`src/checks-core.mjs`).
Hadith texts are documents, not graph data: opening a hadith fetches
one small JSON file for its cluster (Arabic plus translations). Paste
matching and text search read an inverted text index
(`data/text-index.json`, token → hadiths) fetched on first use instead
of downloading every text: a single-word search is answered from the
index alone, a phrase search verifies its candidates against their
cluster files, and paste scoring over the index is identical to
scoring over the full texts (a regression test and a corpus-level
check both assert this). The seed file is downloaded only to build
the store on a first visit (or by the no-engine fallback, which runs
the same shared verdict logic over it).

Every data artifact is pinned by an integrity manifest
(`data/manifest.json`): one content version plus a SHA-256 per file.
The browser verifies each file it fetches against the manifest and
refetches once, cache-busted, on a mismatch; a persistent mismatch is
an error rather than mixed data. The seed, text index, and cluster
files each carry the same version, the OPFS store marker must match
it, and the MCP server refuses to start if the store's checksum
differs from the manifest.

Measured on 2026-12-11 with headless Chromium against the production
build served locally with gzip (HTTP cache disabled, so transfer
numbers are network bytes; timings are this machine's, not a promise
for other hardware):

| | First visit | Repeat visit (OPFS hit) |
|---|---|---|
| Engine ready | 3,126 ms | 968 ms |
| UI interactive | 3,485 ms | 1,485 ms |
| Boot requests | 8 | 7 |
| Boot transfer | 642 KB (incl. 528 KB seed) | 113 KB (no seed) |
| Page JS heap, engine ready | 8.7 MB | 4.8 MB |
| Page JS heap, after queries | 14.6 MB | 10.9 MB |

The Relate worker's JS heap measured 1.2 MB with the engine ready and
1.5 MB after a chain check (CDP `Runtime.getHeapUsage`); the graph
itself lives in OPFS, not in RAM. Query latencies are UI-level
medians on the repeat visit: chain check ~20–40 ms, narrator panel
~6 ms; text search and paste matching measured ~0.5 s and ~0.7 s
including the 300 ms input debounce and, on first use, fetching and
parsing the index. A first text search downloads the 116 KB index
instead of the 391 KB full-text file the earlier build fetched;
later searches in the same visit download nothing. Before this
architecture, every visit downloaded and parsed a 2.9 MB JavaScript
bundle with the dataset inside and rebuilt the graph from scratch.

`scripts/mcp-server.mjs` exposes the same checks to AI agents over MCP
(`check_hadith`, `narrator_profile`, `compare_chains`, `graph_stats`,
`verify_paste`, `narrator_influence`), so an assistant asked "is this
hadith real?" can answer from the chain instead of guessing. The Cypher
queries behind the checks are in `queries/`, and any hadith can be
exported as JSON from its page.

The source data marks some defects itself (a missing link, a suspended
link). Sanad shows those markers in the chain and counts them in the
verdict.

## Data

639 hadiths (Sahih al-Bukhari and Sahih Muslim 1–300, weak and
fabricated examples, and every narration sharing Bukhari 1's cluster),
972 narrators, 1,206 chains. 587 hadiths have at least one clean chain;
51 touch a narrator the critics graded weak. 968 of the 972 narrators
carry recorded critics' verdicts.

Chains, biographies, and verdicts come from the open Jawami' al-Kalim
dataset. Indonesian and English translations come from the
fawazahmed0/hadith-api editions (Unlicense). `npm run data` rebuilds
everything from those sources.

## Tools

Relate by Neo4j (`@relate/relate`, `@relate/relate-wasm`), TypeScript,
React, Vite. AI coding assistance was used to build this; every verdict
the app shows is a classical scholar's recorded verdict, not an AI
judgment.

Code is MIT-licensed. See `LICENSE`.
