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

## Run it yourself

```bash
npm install
npm run data    # rebuild data/seed.json + data/sanad.rl from open sources
npm test
npm run dev
npm run build
```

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
265 KB; the seed data ships as static files the browser fetches only
when needed. On a repeat visit with a current OPFS store, the seed is
never downloaded at all — the page asks the store for everything
structural: the hadith list, the counts, each hadith's chains, the
narrator panel (biography, critics' verdicts, teachers and students
from `TAUGHT`, hadiths from `LINK`), route influence, and every chain
verdict, all as Cypher from one shared module (`src/checks-core.mjs`).
Hadith texts are documents, not graph data: opening a hadith fetches
one small JSON file for its cluster (Arabic plus translations), and
paste matching and text search fetch a text index the first time they
are used. Paste matching itself is word overlap over those texts; it
locates candidates, and the graph does the judging. The seed file is
downloaded only to build the store on a first visit (or by the
no-engine fallback, which runs the same shared verdict logic over it).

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
