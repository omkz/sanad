# Sanad

**See the chain behind a hadith — and where it breaks.**

Sanad is a tool for exploring hadith transmission chains. Search for a hadith or paste its text, inspect the narrators in order, check a recorded chain, and compare routes across collections.

**[Open the live demo](https://omkz.github.io/sanad/)** · [Source code](https://github.com/omkz/sanad)

No account or installation is needed for the demo. The interface is available in English and Indonesian; hadith text is shown in Arabic with English and Indonesian translations.

## Try it

A short route through the app:

1. Open **Sahih al-Bukhari 1** and select **Check this chain**.
2. Open a narrator to see the biographical record and the critics' assessments available in the dataset.
3. Compare it with a related narration from another collection.
4. Select **Explore routes** to see the recorded transmission paths together.

The examples include a chain with a source-recorded break and examples containing narrators graded weak by the critics in the dataset.

![Sanad checking Sahih al-Bukhari 1](screenshots/sanad.png)

![A broken chain in Sahih Muslim 9](screenshots/sanad-muslim9.png)

## What you can do

- **Find a hadith.** Search the text or paste a passage to find the closest match in the current dataset.
- **Inspect a chain.** Follow the narrators in their recorded order and see the source information available for each one.
- **Check a route.** Surface weak narrators and breaks recorded in the source data. The result describes the chain; it is not a new scholarly grading of the hadith.
- **Compare narrations.** See which narrators two recorded routes share and where they differ.
- **Explore a hadith family.** The Routes Map brings the recorded chains for a family into one view. Common narrators are highlighted, and selecting a narrator opens their record.

For Bukhari 1, the map brings together 34 recorded routes. It uses a layered layout to keep the Companion-to-compiler direction readable, with a focus view for the shared narrators.

![Routes map for Sahih al-Bukhari 1](screenshots/sanad-routes-map.png)

The map also works on smaller screens:

![Routes map on a phone](screenshots/sanad-routes-map-mobile.png)

## Why Relate?

A hadith can have several recorded chains. Those chains may share narrators, but they must not be blended into a route that no source actually records.

Sanad models each hadith as owning its **Chain** records. Each chain keeps its own ordered links to **Narrator** nodes. Checks follow one recorded chain at a time; comparison queries can then find shared narrators and differences across chains. A separate **TAUGHT** relationship supports teacher and student browsing, but it is not used to decide a chain verdict.

That is the reason for using a graph here: the useful questions are about paths and relationships between records, not just searching a flat list of hadith texts.

## Data and limits

The repository currently contains:

- **639 hadiths**
- **972 narrators**
- **1,206 recorded chains**

The data includes selected records from Sahih al-Bukhari and Sahih Muslim, related narrations, and examples used to exercise the chain checks. It is a research and demonstration corpus, not a complete edition of these collections.

Chains, narrator biographies, and critics' assessments come from the [Jawami' al-Kalim dataset](https://hadith.adhamzahran.com/). English and Indonesian translations use editions from [fawazahmed0/hadith-api](https://github.com/fawazahmed0/hadith-api).

Sanad does not issue fatwas or independently grade hadith. It displays source-recorded assessments and structural checks. An intact route in the app should not be read as proof that a hadith is sahih; hadith grading is a separate scholarly judgment.

## How the browser stores the graph

The Relate graph is built from the same source data as **data/sanad.rl**. In the browser, a Web Worker builds a persistent database in OPFS on the first visit. Later visits reopen that store instead of rebuilding it. Hadith text is loaded by cluster when needed, and the text-search index is fetched separately on first use.

The store and data files are versioned and checked against SHA-256 hashes in **data/manifest.json**.

A local Chromium production-build test on 11 December 2026 measured:

| | First visit | Repeat visit |
|---|---:|---:|
| Relate engine ready | 3,126 ms | 968 ms |
| UI interactive | 3,485 ms | 1,485 ms |
| Boot transfer | 642 KB | 113 KB |
| Seed downloaded | Yes | No |

These are measurements from one test machine, not a performance guarantee for every device.

## Run locally

Requires Node.js.

~~~bash
npm install
npm run data
npm test
npm run test:visual
npm run dev
npm run build
~~~

For the visual tests, install Chromium first:

~~~bash
npx playwright install chromium
~~~

## MCP server

Sanad also exposes its checks to AI clients through an MCP server:

~~~bash
node scripts/mcp-server.mjs
~~~

The server opens **data/sanad.rl** and checks it against the integrity manifest before starting. Available tools include **check_hadith**, **narrator_profile**, **compare_chains**, **graph_stats**, **verify_paste**, and **narrator_influence**.

## Built with

[Relate](https://github.com/neo4j/relate) · TypeScript · React · Vite · WebAssembly · OPFS · ELK.js · Model Context Protocol

## Future roadmap

Sanad is currently focused on making hadith transmission chains easier to inspect. The next steps are about turning that starting point into a useful research tool:

- **Build a stronger data foundation.** Add more collections carefully, improve narrator identity matching, and make source references and chain completeness easier to verify.
- **Go deeper on transmission analysis.** Improve cross-collection comparison, shared-narrator discovery, and exploration of how routes branch and overlap.
- **Support real research workflows.** Let researchers save investigations, annotate chains and narrators, and share findings with the evidence and sources behind them.
- **Make AI assistance accountable.** Explore research assistance that works from the available source records and links its answers back to the underlying evidence.

These are directions for future development, not features currently available in Sanad.

## License

MIT. See [LICENSE](LICENSE).
