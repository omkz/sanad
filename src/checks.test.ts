import { describe, expect, it } from "vitest";
import {
  checkChain,
  commonNarrators,
  differingWords,
  isImpossibleMeeting,
  matchStrength,
  narratorInfluence,
} from "./checks";
import type { Hadith, Narrator } from "./types";
import { opinionGloss, rankGloss } from "./gloss";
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
