# Devpost draft — Sanad (for Jon to review; submit in his own voice)

**Project name:** Sanad

**Tagline:** See the chain behind a hadith, and where it breaks.

**Built with:** Relate by Neo4j, TypeScript, React, Vite, MCP

## What it does

Every hadith carries a chain of named people who passed it down, from a
Companion of the Prophet to the scholar who wrote it in a book. For
fourteen centuries, scholars checked those chains person by person. I put
that record into a Relate graph so anyone can run the same checks.

I built this for the person who receives a forwarded hadith in a family
group chat, not for a pipeline. So the whole thing runs in the browser
with nothing to install, speaks plain Indonesian and English next to the
Arabic, shows the classical critics' own words about each narrator
instead of a score we invented, and ends with a short summary you can
copy back into the chat. Other tools verify quotes for AI agents; this
one helps a person answer their uncle.

Got a forwarded hadith in a chat? Paste it in and the app finds the
closest matching hadiths in its data, so you can check the right chain.
Open a hadith and you see its chain drawn person by person. Press Check
and the app answers in plain language: the chain is intact, or it has a
weak link (the narrator is named, with the classical critics' own words
about him), or it is broken — a missing link, a suspended link, or two
people who could never have met. Compare the same hadith in two books
and the common link where their chains meet lights up. You can copy a
short summary to answer a forwarded message in a family group.

The app gives no fatwa. It shows the chain and the scholars' verdicts,
with sources, so people can inspect them.

## How Relate is used

The graph is one Relate store (Narrator, Hadith, TAUGHT, NARRATED_BY)
committed to the repo, so judges can open it. In the browser, Relate's
WASM engine seeds the graph and answers the checks with Cypher
traversals. An MCP server exposes the same checks to AI agents, so an
assistant asked "is this hadith real?" can answer from the chain instead
of guessing.

## Demo script (2 minutes)

1. Sahih al-Bukhari 1: chain intact, weakest narrator still trustworthy,
   critics' verdicts on screen.
2. A fabricated example: three weak narrators named, verdict broken/weak.
3. Sahih Muslim 9: even in a sahih book, this route's chain is marked
   broken in the source data.
4. Compare Bukhari 1 with a sibling narration: common link highlighted.
5. MCP: ask an agent to check a hadith; it calls the tool and answers
   from the graph.

## Data and tools disclosure

Data: Jawami' al-Kalim open dataset (chains, biographies, critics'
verdicts) via its public API; Indonesian/English translations from
fawazahmed0/hadith-api (Unlicense). Tools: Relate by Neo4j
(@relate/relate, @relate/relate-wasm), TypeScript, React, Vite, MCP SDK.
AI coding assistance was used; every verdict shown is a classical
scholar's recorded verdict, not an AI judgment.
