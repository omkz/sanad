# Sanad

See the chain behind a hadith, and where it breaks.

Every hadith comes with a chain of named people who transmitted it, from a
Companion of the Prophet to the scholar who wrote it down. For fourteen
centuries, scholars have checked those chains person by person: was this
narrator trustworthy, could these two people actually have met, where is
the weakest link?

Sanad puts that record in a Relate graph and lets anyone run the
checks: paste a forwarded hadith to find its closest match, open a
hadith, see its chain drawn person by person, press
**Check this chain**, and read the verdict in plain language — chain
intact, a weak link highlighted with the scholars' own words about that
narrator, or a meeting that could never have happened. Compare the same
hadith in two books and the common link where their chains meet lights up.

The app gives no fatwa of its own. It shows the chain and the classical
scholars' verdicts, with sources, so you can inspect them yourself.

## Try it

Open the demo link (GitHub Pages). The Relate engine runs in your browser
(WebAssembly) — no account, no server, nothing to install. The interface
is in English and Indonesian; hadith texts are Arabic with Indonesian and
English translations.

**60-second judge path:** open Sahih al-Bukhari 1 → press *Check this
chain* (intact; click the weakest narrator to read the critics' verdicts)
→ open a fabricated example (weak narrators named) → open Sahih Muslim 9
(chain marked broken in the source data) → compare Bukhari 1 with a
sibling narration and watch the common link light up.

![Sanad checking Sahih al-Bukhari 1](screenshots/sanad.png)

![A broken chain in Sahih Muslim 9](screenshots/sanad-muslim9.png)

## Run it yourself

```bash
npm install
npm run data    # rebuild data/seed.json + data/sanad.rl from open sources
npm test        # chain-check unit tests
npm run dev     # local demo
npm run build   # static build in dist/
```

## How Relate is used, and why this storage mode

**Storage mode: single file.** The graph lives in one Relate store,
`data/sanad.rl` (Narrator, Hadith, `TAUGHT`, `NARRATED_BY`),
committed to this repo so judges can open and inspect it. Single-file
mode fits this project because the whole graph is small enough to ship
with the code, the demo must run with zero setup, and one file is the
easiest artifact for a judge to verify — no server, no directory of
shards, no account. The same seed rebuilds the store from open sources
with `npm run data`.
- In the browser, `@relate/relate-wasm` seeds the same graph and answers
  the checks with Cypher traversals: path verification from Companion to
  compiler, weakest-narrator ranking, impossible-meeting detection
  (student born after the teacher died), and cluster counts for
  corroborating narrations.
- `scripts/build-data.mjs` rebuilds the store from the open
  Jawami' al-Kalim dataset (chains, narrator biographies, critics'
  verdicts) plus Indonesian/English translations from the
  fawazahmed0/hadith-api editions (Unlicense).
- `scripts/mcp-server.mjs` exposes the same graph to AI agents over MCP
  (`check_hadith`, `narrator_profile`, `compare_chains`, `graph_stats`),
  so an assistant asked "is this hadith real?" can answer from the chain
  instead of guessing: `node scripts/mcp-server.mjs`.
- The source data itself marks chain defects (a missing link, a
  suspended link); the app surfaces those markers in the chain view and
  counts them in the verdict, next to weak-narrator and
  impossible-meeting checks.

## Data snapshot

229 hadiths (the first hundred of Sahih al-Bukhari and Sahih Muslim,
weak and fabricated examples, and every narration sharing Bukhari 1's
cluster), 524 narrators, 432 chains. 208 hadiths carry at least one
clean chain; 20 touch a narrator the critics graded weak; 522 of 524
narrators carry classical critics' verdicts.

## Tools used

Relate by Neo4j (`@relate/relate`, `@relate/relate-wasm`), TypeScript,
React, Vite. AI coding assistance was used; chain verdicts shown in the
app are the classical scholars' recorded verdicts, not AI judgments.

Code is MIT-licensed (see `LICENSE`). Hadith chain and biography data
come from the open Jawami' al-Kalim dataset; Indonesian/English
translations come from the fawazahmed0/hadith-api editions (Unlicense).
