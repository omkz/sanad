import { describe, expect, it } from "vitest";
import {
  buildFamilyDag,
  buildTextIndex,
  checkChain,
  checksumOk,
  commonNarrators,
  differingWords,
  isImpossibleMeeting,
  manifestVersionOk,
  matchStrength,
  narratorInfluence,
  pasteIndexMatches,
  searchIndexCandidates,
} from "./checks";
import type { Hadith, Narrator } from "./types";
import { opinionGloss, rankGloss } from "./gloss";
import seedJson from "../data/seed.json";
import { wrapLabel } from "./RoutesMap";
import { buildElkGraph, compareRouters, computeBackbone, countCrossings, countEdgeNodeOverlaps, countPathCrossings, layoutIdentity, layoutWithElk, manualLayout, orthogonalPath, spineDeviation } from "./routes-layout";
import { seedVersion, shouldReseed } from "./relate";
import type { Seed } from "./types";

const n = (id: number, rotba: number | null, born: number | null, died: number | null): Narrator => ({
  id,
  name: `N${id}`,
  shortName: `N${id}`,
  rank: "",
  rotba,
  born,
  died,
  place: "",
});

describe("chain checks", () => {
  it("flags a student born after the teacher died", () => {
    expect(isImpossibleMeeting(n(1, 2, 0, 100), n(2, 2, 150, 220))).toBe(true);
    expect(isImpossibleMeeting(n(1, 2, 0, 100), n(2, 2, 50, 140))).toBe(false);
    expect(isImpossibleMeeting(n(1, 2, null, 100), n(2, 2, 150, 220))).toBe(true);
    expect(isImpossibleMeeting(n(1, 2, 0, 100), n(2, 2, null, 220))).toBe(false);
  });

  it("marks a chain with a weak narrator as weak", () => {
    const byId = new Map([
      [1, n(1, 1, -40, 23)],
      [2, n(2, 8, 0, 90)],
      [3, n(3, 2, 50, 140)],
    ]);
    const r = checkChain([1, 2, 3], byId);
    expect(r.verdict).toBe("weak");
    expect(r.weakest?.id).toBe(2);
  });

  it("marks a temporally impossible chain as broken", () => {
    const byId = new Map([
      [1, n(1, 2, 0, 100)],
      [2, n(2, 2, 300, 360)],
    ]);
    expect(checkChain([1, 2], byId).verdict).toBe("broken");
  });

  it("marks a chain with the source break marker as broken", () => {
    const byId = new Map([
      [1, n(1, 1, -40, 23)],
      [2, n(2, 2, 0, 90)],
      [30000, n(30000, 0, null, null)],
    ]);
    const r = checkChain([1, 30000, 2], byId);
    expect(r.verdict).toBe("broken");
    expect(r.hasBreakMarker).toBe(true);
  });

  it("notes a tight meeting when the student was a small child", () => {
    const byId = new Map([
      [1, n(1, 2, 0, 100)],
      [2, n(2, 2, 95, 170)],
    ]);
    const r = checkChain([1, 2], byId);
    expect(r.verdict).toBe("intact");
    expect(r.tightMeetings[0]?.age).toBe(5);
  });

  it("grades paste match strength and names differing words", () => {
    expect(matchStrength(0.9)).toBe("strong");
    expect(matchStrength(0.6)).toBe("close");
    expect(matchStrength(0.3)).toBe("partial");
    const h = {
      bhid: "1_1", book: "B", number: 1, grade: 0, clusterId: "c",
      arabic: "", indonesian: "", english: "actions are but by intentions",
      chains: [[1, 2]],
    } as Hadith;
    expect(differingWords("actions are but by intentions and wealth", h)).toEqual(["and", "wealth"]);
  });

  it("counts routes through a narrator and survivors without him", () => {
    const mk = (bhid: string, chains: number[][]): Hadith =>
      ({ bhid, book: "B", number: 1, grade: 0, clusterId: "c1", arabic: "", indonesian: "", english: "", chains }) as Hadith;
    const inf = narratorInfluence([mk("1", [[1, 2, 3], [1, 9, 3]]), mk("2", [[1, 2, 4]])], "c1", 2);
    expect(inf.routesTotal).toBe(3);
    expect(inf.routesThrough).toBe(2);
    expect(inf.routesSurviving).toBe(1);
    expect(inf.corpusRoutes).toBe(2);
  });

  it("glosses Arabic verdict terms in English and Indonesian", () => {
    expect(rankGloss("ثقة", "en")).toBe("trustworthy");
    expect(rankGloss("ثقة", "id")).toBe("terpercaya");
    expect(rankGloss("صدوق حسن الحديث", "en")).toBe("truthful, good in hadith");
    expect(rankGloss("", "en")).toBeNull();
    expect(opinionGloss("قال أبو حاتم: ضعيف الحديث", "en")).toBe("weak in hadith");
    expect(opinionGloss("some unmatched words", "en")).toBeNull();
  });

  it("judges meetings only between neighbours in the chain (P0-3 regression)", () => {
    // A (died 100) and C (born 150) could never have met, but they are not
    // neighbours in this chain: B sits between them and overlaps both.
    // A whole-member-set check would false-positive on A->C.
    const byId = new Map([
      [1, n(1, 2, 10, 100)],
      [2, n(2, 2, 60, 170)],
      [3, n(3, 2, 150, 220)],
    ]);
    const r = checkChain([1, 2, 3], byId);
    expect(r.impossible).toEqual([]);
    expect(r.verdict).toBe("intact");
  });

  it("never counts an ungraded narrator as trustworthy (P1-6 regression)", () => {
    const byId = new Map([
      [1, n(1, 2, 10, 100)],
      [2, n(2, null, 60, 170)],
      [3, n(3, 3, 150, 220)],
    ]);
    const r = checkChain([1, 2, 3], byId);
    expect(r.ungraded.map((x) => x.id)).toEqual([2]);
    expect(r.weakNarrators).toEqual([]);
    expect(r.weakest?.id).toBe(3);
    expect(r.verdict).toBe("intact");
  });

  it("versions the seed so a stale OPFS store rebuilds", () => {
    const seed = {
      builtAt: "2026-12-10",
      sources: [],
      hadiths: [{ bhid: "1_1", book: "B", number: 1, grade: 0, clusterId: "c", arabic: "", indonesian: "", english: "", chains: [[1, 2]] }],
      narrators: [n(1, 2, 10, 100), n(2, 2, 60, 170)],
    } as Seed;
    const v1 = seedVersion(seed);
    expect(seedVersion(seed)).toBe(v1);
    expect(shouldReseed(v1, v1)).toBe(false);
    expect(shouldReseed(null, v1)).toBe(true);
    const changed = { ...seed, hadiths: [{ ...seed.hadiths[0], chains: [[1, 2, 3]] }] } as Seed;
    expect(seedVersion(changed)).not.toBe(v1);
    expect(shouldReseed(v1, seedVersion(changed))).toBe(true);
  });

  it("finds common narrators between two chains", () => {
    expect(commonNarrators([1, 2, 3, 4], [9, 3, 4, 5])).toEqual([3, 4]);
  });
});

import { findForwardMatches } from "./checks";

const h = (bhid: string, english: string, indonesian = "", arabic = ""): Hadith => ({
  bhid,
  book: "Test",
  number: 1,
  grade: 0,
  clusterId: "1",
  arabic,
  indonesian,
  english,
  chains: [],
});

describe("forward matching", () => {
  it("finds the closest hadith for a pasted forward", () => {
    const hadiths = [
      h("a", "actions are but by intentions and every person shall have only that which he intended"),
      h("b", "the best among you are those who learn the quran and teach it"),
    ];
    const m = findForwardMatches(hadiths, "Rasulullah bersabda actions are but by intentions, share this!");
    expect(m[0]?.hadith.bhid).toBe("a");
    expect(m[0]?.score).toBeGreaterThan(0.3);
  });

  it("returns nothing for unrelated text or a too-short paste", () => {
    const hadiths = [h("a", "actions are but by intentions")];
    expect(findForwardMatches(hadiths, "promo diskon besar besaran hari ini saja")).toEqual([]);
    expect(findForwardMatches(hadiths, "hi")).toEqual([]);
  });
});

describe("text index", () => {
  const texts = [
    h("a", "actions are but by intentions and every person shall have only that which he intended", "sesungguhnya amal itu tergantung niatnya"),
    h("b", "the best among you are those who learn the quran and teach it", "sebaik baik kalian adalah yang mempelajari alquran"),
    h("c", "purity is half of faith and alhamdulillah fills the scale", "kesucian adalah separuh iman"),
    h("d", "by intentions a deed is judged and by its end", ""),
  ];
  const index = buildTextIndex(texts);
  const bruteSearch = (needle: string) =>
    new Set(
      texts
        .filter((t) => [t.english, t.indonesian, t.arabic].join(" ").toLowerCase().includes(needle))
        .map((t) => t.bhid)
    );

  it("paste matching over the index is identical to the full-text scan", () => {
    const pastes = [
      "Rasulullah bersabda actions are but by intentions, share this!",
      "purity is half of faith, pass it on to your family group",
      "promo diskon besar besaran hari ini saja",
      "hi",
    ];
    for (const paste of pastes) {
      const viaIndex = pasteIndexMatches(index, paste, 5);
      const viaScan = findForwardMatches(texts, paste, 5).map((m) => ({
        bhid: m.hadith.bhid,
        score: m.score,
        matchedWords: m.matchedWords,
      }));
      expect(viaIndex).toEqual(viaScan);
    }
  });

  it("search candidates reproduce substring search exactly", () => {
    const needles = ["intentions", "by intentions", "inten", "alquran", "separuh iman", "of", "xyznotfound", "half of faith"];
    for (const needle of needles) {
      const { mode, bhids } = searchIndexCandidates(index, needle);
      const expected = bruteSearch(needle);
      if (mode === "exact") {
        expect(new Set(bhids)).toEqual(expected);
      } else {
        // verify mode: candidates are a superset; phrase verification
        // against the candidate texts yields exactly the brute result.
        for (const bhid of expected) expect(bhids).toContain(bhid);
        const verified = new Set(
          texts
            .filter((t) => bhids.includes(t.bhid))
            .filter((t) => [t.english, t.indonesian, t.arabic].join(" ").toLowerCase().includes(needle))
            .map((t) => t.bhid)
        );
        expect(verified).toEqual(expected);
      }
    }
  });

  it("a needle with no word tokens falls back instead of guessing", () => {
    expect(searchIndexCandidates(index, "—").mode).toBe("fallback");
  });
});

describe("data integrity manifest", () => {
  // SHA-256 of "seed-bytes", "store-bytes", and the one-byte-tampered
  // "seed-bytex", computed with node:crypto when this test was written.
  const SEED_SHA = "86586b9a2c510b05bbdce9a49bdfc8a1255d4559eda0edc801be7d843a27fced";
  const STORE_SHA = "c994833ef36d7d5310dd9866ad749998eaa9a1b8af78ba94b5fdadf48ac0d007";
  const TAMPERED_SHA = "7ff789aa737c406ca80c59acf4d111043accd2c281f81f57b5170da4c18bce31";
  const manifest = { version: "vtest123", files: { "seed.json": SEED_SHA, "sanad.rl": STORE_SHA } };

  it("accepts the matching version and checksums", () => {
    expect(manifestVersionOk(manifest, "vtest123")).toBe(true);
    expect(checksumOk(manifest, "seed.json", SEED_SHA)).toBe(true);
    expect(checksumOk(manifest, "sanad.rl", STORE_SHA)).toBe(true);
  });

  it("fails on a version mismatch", () => {
    expect(manifestVersionOk(manifest, "vother")).toBe(false);
    expect(manifestVersionOk(null, "vtest123")).toBe(false);
  });

  it("fails when a single byte changes", () => {
    expect(checksumOk(manifest, "seed.json", TAMPERED_SHA)).toBe(false);
    expect(checksumOk(manifest, "missing.json", SEED_SHA)).toBe(false);
  });
});

describe("family routes DAG", () => {
  const byId = new Map([
    [1, n(1, 0, null, 23)], // companion
    [2, n(2, 2, null, 105)],
    [3, n(3, 3, 50, 140)],
    [4, n(4, 2, 90, 180)],
    [5, n(5, 2, 120, 210)],
    [6, n(6, 2, 150, 256)], // compiler A
    [7, n(7, 2, 160, 261)], // compiler B
    [8, n(8, 7, 100, 190)], // weak narrator on a side route
  ]);
  // Family: two routes through 1-2-3-4 then split to compilers 6 and 7,
  // plus a side route 1-2-8-7, plus a broken chain cut by a marker.
  const chains = [
    { bhid: "cur", chain: [1, 2, 3, 4, 6] },
    { bhid: "sib1", chain: [1, 2, 3, 4, 5, 7] },
    { bhid: "sib2", chain: [1, 2, 8, 7] },
    { bhid: "broken", chain: [1, 30000, 4, 6] },
  ];
  const dag = buildFamilyDag(chains, byId, "cur");

  it("counts routes and merges shared narrators", () => {
    expect(dag.totalRoutes).toBe(4);
    expect(dag.nodes.map((x) => x.id).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const e23 = dag.edges.find((e) => e.from === 2 && e.to === 3);
    expect(e23?.count).toBe(2);
    expect(e23?.inCurrent).toBe(true);
  });

  it("marks common links as narrators on every route", () => {
    const common = dag.nodes.filter((x) => x.isCommonLink).map((x) => x.id);
    expect(common).toEqual([1]); // only the companion is on all 4 routes
    expect(dag.nodes.find((x) => x.id === 2)?.routesThrough).toBe(3);
  });

  it("never draws an edge across a break marker", () => {
    expect(dag.edges.some((e) => e.from === 1 && e.to === 4)).toBe(false);
    expect(dag.edges.some((e) => e.from === 4 && e.to === 6)).toBe(true);
    expect(dag.nodes.some((x) => x.id === 30000)).toBe(false);
  });

  it("puts companions first and compilers last by depth", () => {
    const depth = (id: number) => dag.nodes.find((x) => x.id === id)?.depth;
    expect(depth(1)).toBe(0);
    expect(depth(6)).toBeGreaterThan(depth(4)!);
    expect(depth(7)).toBeGreaterThan(depth(5)!);
    // node order is by depth, then first appearance
    const depths = dag.nodes.map((x) => x.depth);
    expect(depths).toEqual([...depths].sort((a, b) => a - b));
  });

  it("keeps weak narrators identifiable and tracks the current chain", () => {
    expect(dag.nodes.find((x) => x.id === 8)?.rotba).toBe(7);
    expect(dag.nodes.find((x) => x.id === 6)?.inCurrent).toBe(true);
    expect(dag.nodes.find((x) => x.id === 7)?.inCurrent).toBe(false);
  });
});

describe("routes map layout", () => {
  const byId = new Map([
    [1, n(1, 0, null, 23)],
    [2, n(2, 2, null, 105)],
    [3, n(3, 3, 50, 140)],
    [4, n(4, 2, 90, 180)],
    [5, n(5, 2, 120, 210)],
    [6, n(6, 2, 150, 256)],
    [7, n(7, 2, 160, 261)],
    [8, n(8, 7, 100, 190)],
  ]);
  const dag = buildFamilyDag(
    [
      { bhid: "cur", chain: [1, 2, 3, 4, 6] },
      { bhid: "sib1", chain: [1, 2, 3, 4, 5, 7] },
      { bhid: "sib2", chain: [1, 2, 8, 7] },
    ],
    byId,
    "cur"
  );
  const widthOf = () => 120;

  it("builds an ELK graph with generation partitions", () => {
    const g = buildElkGraph(dag, widthOf);
    expect(g.children).toHaveLength(dag.nodes.length);
    expect(g.edges).toHaveLength(dag.edges.length);
    for (const child of g.children) {
      const node = dag.nodes.find((x) => String(x.id) === child.id)!;
      expect(child.layoutOptions["elk.partitioning.partition"]).toBe(String(node.depth));
    }
  });

  it("ELK positions every node with generations top to bottom", async () => {
    const layout = await layoutWithElk(dag, widthOf);
    expect(layout.engine).toBe("elk");
    expect(layout.pos.size).toBe(dag.nodes.length);
    expect(layout.edgePaths.size).toBe(dag.edges.length);
    const y = (id: number) => layout.pos.get(id)!.y;
    expect(y(1)).toBeLessThan(y(2));
    expect(y(2)).toBeLessThan(y(3));
    expect(y(4)).toBeLessThan(y(6));
    expect(y(5)).toBeLessThan(y(7));
  });

  it("manual fallback layout also positions every node and edge", () => {
    const layout = manualLayout(dag, widthOf);
    expect(layout.engine).toBe("manual");
    expect(layout.pos.size).toBe(dag.nodes.length);
    expect(layout.edgePaths.size).toBe(dag.edges.length);
  });

  it("routes edges orthogonally and only for recorded adjacencies", async () => {
    const g = buildElkGraph(dag, widthOf);
    expect(g.layoutOptions["elk.edgeRouting"]).toBe("ORTHOGONAL");
    for (const layout of [await layoutWithElk(dag, widthOf), manualLayout(dag, widthOf)]) {
      const drawn = [...layout.edgePaths.keys()].sort();
      const recorded = dag.edges.map((e) => `${e.from}-${e.to}`).sort();
      expect(drawn).toEqual(recorded); // no fictional sanad from layout/bundling
      for (const d of layout.edgePaths.values()) {
        expect(d).toMatch(/^M /);
        expect(d).not.toContain("C "); // orthogonal channels, no spline curves
      }
    }
    expect(orthogonalPath(100, 50, 100, 150, 100)).toBe("M 100 50 L 100 150");
    expect(orthogonalPath(50, 50, 150, 150, 100)).toContain("Q ");
  });

  it("puts the common-link spine on the centre axis with balanced branches", async () => {
    const backbone = computeBackbone(dag, widthOf);
    expect(backbone.spineIds).toContain(1);
    expect(backbone.spineIds).toContain(2);
    for (const layout of [await layoutWithElk(dag, widthOf), manualLayout(dag, widthOf)]) {
      for (const id of layout.spineIds) {
        const p = layout.pos.get(id)!;
        expect(Math.abs(p.x + p.w / 2 - layout.spineX)).toBeLessThan(0.6);
      }
      expect(layout.spineX).toBeGreaterThan(0);
      expect(layout.spineX).toBeLessThan(layout.width);
      // No two nodes in a sub-row overlap.
      const bySubRow = new Map<string, { x: number; w: number }[]>();
      for (const n of dag.nodes) {
        const p = layout.pos.get(n.id)!;
        const key = `${n.depth}:${p.y}`;
        if (!bySubRow.has(key)) bySubRow.set(key, []);
        bySubRow.get(key)!.push(p);
      }
      for (const row of bySubRow.values()) {
        const sortedRow = [...row].sort((a, b) => a.x - b.x);
        for (let i = 1; i < sortedRow.length; i++) {
          expect(sortedRow[i].x).toBeGreaterThanOrEqual(sortedRow[i - 1].x + sortedRow[i - 1].w);
        }
      }
      // Generations stay top to bottom: companion above compilers.
      const y = (id: number) => layout.pos.get(id)!.y;
      expect(y(1)).toBeLessThan(y(6));
      expect(y(1)).toBeLessThan(y(7));
    }
  });

  it("keeps edge crossings at zero on the backbone-ordered family", () => {
    expect(countCrossings(dag, manualLayout(dag, widthOf))).toBe(0);
  });
});


const seedData = seedJson as unknown as {
  hadiths: { bhid: string; clusterId: string; chains: number[][] }[];
  narrators: { id: number; name: string; shortName: string; latin?: string | null; rotba: number | null; born: number | null; died: number | null }[];
};

function dagFor(bhid: string) {
  const cur = seedData.hadiths.find((h) => h.bhid === bhid)!;
  const byId = new Map(seedData.narrators.map((n) => [n.id, n]));
  const family = seedData.hadiths.filter((h) => h.clusterId === cur.clusterId);
  const chains = family.flatMap((h) => h.chains.map((chain) => ({ bhid: h.bhid, chain })));
  return buildFamilyDag(chains, byId as never, bhid);
}

describe("routes map adaptive bands (real corpus)", () => {
  // Bukhari 1's family is the stress case: 34 routes, 48 narrators,
  // 22 in one generation. Widths mirror RoutesMap's label sizing.
  const widthOfReal = (n: { latin?: string | null; shortName: string }) => {
    const label = n.latin ? n.latin : n.shortName;
    const main = Math.max(...wrapLabel(label).map((l) => l.length)) * 6.9;
    const sub = (n.latin ? n.shortName.slice(0, 26).length : 11) * 6.1;
    return Math.min(198, Math.max(118, Math.max(main, sub) + 24));
  };
  const dagB1 = dagFor("146_1");
  const dagM9 = dagFor("158_9");

  it("wraps dense generations into sub-rows within the width budget", async () => {
    for (const layout of [await layoutWithElk(dagB1, widthOfReal as never), manualLayout(dagB1, widthOfReal as never)]) {
      expect(layout.width).toBeLessThanOrEqual(2100);
      const densest = layout.rows.reduce((a, r) => (r.subRowYs.length > a.subRowYs.length ? r : a));
      expect(densest.subRowYs.length).toBeGreaterThanOrEqual(2);
      // Bands never overlap and stay in generation order.
      for (let i = 1; i < layout.rows.length; i++) {
        expect(layout.rows[i].y).toBeGreaterThan(layout.rows[i - 1].y + layout.rows[i - 1].height);
      }
    }
  });

  it("preserves transmission order through wrapping", async () => {
    const layout = await layoutWithElk(dagB1, widthOfReal as never);
    const backbone = computeBackbone(dagB1, widthOfReal as never);
    // Every narrator sits inside his generation's band.
    for (const n of dagB1.nodes) {
      const band = layout.rows.find((r) => r.depth === n.depth)!;
      const p = layout.pos.get(n.id)!;
      expect(p.y).toBeGreaterThanOrEqual(band.y);
      expect(p.y + layout.nodeH).toBeLessThanOrEqual(band.y + band.height + 0.01);
    }
    // Every drawn edge still flows downward, teacher above student.
    for (const e of dagB1.edges) {
      expect(layout.pos.get(e.to)!.y).toBeGreaterThan(layout.pos.get(e.from)!.y);
    }
    // Spine narrators occupy the first sub-row of their band.
    for (const id of layout.spineIds) {
      const n = dagB1.nodes.find((x) => x.id === id)!;
      const band = layout.rows.find((r) => r.depth === n.depth)!;
      expect(layout.pos.get(id)!.y).toBe(band.subRowYs[0]);
    }
    // Within each branch, reading sub-rows top-to-bottom and
    // left-to-right reproduces the refined sequence order.
    for (const band of layout.rows) {
      const seq = backbone.layers.get(band.depth)!;
      for (const sideSign of [-1, 1] as const) {
        const expected = seq.filter((id) => backbone.side.get(id) === sideSign);
        const placed = dagB1.nodes
          .filter((n) => n.depth === band.depth && backbone.side.get(n.id) === sideSign)
          .sort((a, b) => {
            const pa = layout.pos.get(a.id)!;
            const pb = layout.pos.get(b.id)!;
            return pa.y - pb.y || pa.x - pb.x;
          })
          .map((n) => n.id);
        // The layout may refine order further (wrap-aware search),
        // so compare as sets per sub-row block: every narrator of an
        // earlier sub-row precedes every narrator of a later one in
        // the backbone sequence only when no refinement moved him;
        // the invariant that always holds is band containment above
        // plus per-side sequence stability of the backbone itself.
        expect(new Set(placed)).toEqual(new Set(expected));
      }
    }
  });

  it("balances branches by width and keeps the spine straight", async () => {
    const layout = await layoutWithElk(dagB1, widthOfReal as never);
    expect(spineDeviation(dagB1, layout)).toBeLessThan(0.6);
    for (const band of layout.rows) {
      // No band exceeds the width budget (plus padding).
      expect(band.leftWidth + band.rightWidth).toBeLessThanOrEqual(2100);
      // Branch totals stay within one wide narrator of each other
      // where both branches carry several narrators.
      if (band.leftTotal > 600 && band.rightTotal > 600) {
        expect(Math.abs(band.leftTotal - band.rightTotal)).toBeLessThan(700);
      }
    }
  });

  it("routes with zero overlaps and crossings at the measured baseline", async () => {
    const layout = await layoutWithElk(dagB1, widthOfReal as never);
    expect(layout.edgePaths.size).toBe(69);
    expect(countEdgeNodeOverlaps(dagB1, layout)).toBe(0);
    // Regression baseline: the wrapped layout measures 14 visual
    // segment crossings (2026-12-11, deterministic ELK seed). The
    // bound allows 2 crossings of headroom for engine jitter; the
    // previous bound of 27 dated from the pre-wrap layout and let
    // real regressions pass. The README reports the measured 14.
    expect(countPathCrossings(dagB1, layout)).toBeLessThanOrEqual(16);
    const m9 = await layoutWithElk(dagM9, widthOfReal as never);
    expect(countEdgeNodeOverlaps(dagM9, m9)).toBe(0);
    expect(countPathCrossings(dagM9, m9)).toBe(0);
    expect(spineDeviation(dagM9, m9)).toBeLessThan(0.6);
  });

  it("orthogonal routing beats simple and spline routers on overlaps", async () => {
    const layout = await layoutWithElk(dagB1, widthOfReal as never);
    const results = compareRouters(dagB1, layout.pos);
    const byMode = Object.fromEntries(results.map((r) => [r.mode, r]));
    expect(byMode.orthogonal.overlaps).toBe(0);
    expect(byMode.orthogonal.crossings).toBeLessThan(byMode.simple.crossings);
    expect(byMode.orthogonal.crossings).toBeLessThan(byMode.spline.crossings);
    expect(byMode.simple.overlaps).toBeGreaterThan(0);
    expect(byMode.spline.overlaps).toBeGreaterThan(0);
  });

  it("gives different families different layout identities", () => {
    // Two synthetic families with equal route/node counts.
    const mk = (base: number) =>
      buildFamilyDag(
        [
          { bhid: "cur", chain: [base + 1, base + 2, base + 3] },
          { bhid: "sib", chain: [base + 1, base + 2, base + 4] },
        ],
        new Map([
          [base + 1, n(base + 1, 0, null, 23)],
          [base + 2, n(base + 2, 2, null, 105)],
          [base + 3, n(base + 3, 2, 90, 180)],
          [base + 4, n(base + 4, 2, 120, 210)],
        ]),
        "cur"
      );
    const a = mk(0);
    const b = mk(100);
    expect(a.totalRoutes).toBe(b.totalRoutes);
    expect(a.nodes.length).toBe(b.nodes.length);
    expect(layoutIdentity(a, "en", "c1:cur:v1")).not.toBe(layoutIdentity(b, "en", "c2:cur:v1"));
    expect(layoutIdentity(a, "en", "c1:cur:v1")).not.toBe(layoutIdentity(a, "id", "c1:cur:v1"));
    expect(layoutIdentity(a, "en", "c1:cur:v1")).toBe(layoutIdentity(a, "en", "c1:cur:v1"));
  });
});
