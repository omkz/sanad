import type { ChainReport, Hadith, Narrator } from "./types";

/** rotba scale in the Jawami data: 1 = companion/strongest … higher = weaker. */
export const WEAK_ROTBA = 6;

export function isImpossibleMeeting(teacher: Narrator, student: Narrator): boolean {
  if (teacher.died == null || student.born == null) return false;
  return student.born > teacher.died;
}

export function lifespansDisjoint(a: Narrator, b: Narrator): boolean {
  if (a.born == null || a.died == null || b.born == null || b.died == null) return false;
  return a.died < b.born || b.died < a.born;
}

/** Jawami pseudo-narrators that mark chain defects in the source data. */
export const BREAK_MARKER = 30000;
export const SUSPENSION_MARKER = 30001;

export function checkChain(chain: number[], byId: Map<number, Narrator>): ChainReport {
  const hasBreakMarker = chain.includes(BREAK_MARKER);
  const hasSuspension = chain.includes(SUSPENSION_MARKER);
  const real = chain.filter((id) => id !== BREAK_MARKER && id !== SUSPENSION_MARKER);
  const narrators = real.map((id) => byId.get(id)).filter((n): n is Narrator => !!n);
  const weakNarrators = narrators.filter((n) => n.rotba >= WEAK_ROTBA);
  const weakest = narrators.length
    ? [...narrators].sort((a, b) => b.rotba - a.rotba)[0]
    : null;
  const impossible: ChainReport["impossible"] = [];
  const tightMeetings: ChainReport["tightMeetings"] = [];
  for (let i = 0; i + 1 < narrators.length; i++) {
    const teacher = narrators[i];
    const student = narrators[i + 1];
    if (isImpossibleMeeting(teacher, student)) {
      impossible.push({ teacher, student });
    } else if (teacher.died != null && student.born != null) {
      const age = teacher.died - student.born;
      if (age >= 0 && age < 10) tightMeetings.push({ teacher, student, age });
    }
  }
  const verdict: ChainReport["verdict"] =
    impossible.length > 0 || hasBreakMarker
      ? "broken"
      : weakNarrators.length > 0 || hasSuspension
        ? "weak"
        : "intact";
  return {
    chain,
    pathVerified: narrators.length === real.length,
    weakest,
    weakNarrators,
    impossible,
    hasBreakMarker,
    hasSuspension,
    tightMeetings,
    verdict,
  };
}

export function commonNarrators(a: number[], b: number[]): number[] {
  const inB = new Set(b);
  return a.filter((id) => inB.has(id));
}

export function gradeLabel(grade: number, grades: readonly string[], unknown: string): string {
  return grade >= 0 && grade < grades.length ? grades[grade] : unknown;
}

export function hadithTitle(h: Hadith): string {
  return `${h.book} ${h.number}`;
}

/** Word tokens for matching a pasted forward against stored texts.
 *  Keeps Latin and Arabic words; drops punctuation and very short words. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3);
}

export interface ForwardMatch {
  hadith: Hadith;
  /** Share of the pasted text's distinct words found in this hadith, 0..1. */
  score: number;
  matchedWords: number;
}

/** Find the stored hadiths closest to a pasted forwarded message, by word
 *  overlap across the Arabic, Indonesian, and English texts. This answers
 *  "I got this forward — which hadith is it, and can I check its chain?"
 *  without claiming the paste is genuine: it only locates candidates. */
export function findForwardMatches(hadiths: Hadith[], pasted: string, limit = 5): ForwardMatch[] {
  const queryWords = new Set(tokenize(pasted));
  if (queryWords.size < 3) return [];
  const scored: ForwardMatch[] = [];
  for (const h of hadiths) {
    const haystack = new Set([
      ...tokenize(h.arabic),
      ...tokenize(h.indonesian),
      ...tokenize(h.english),
    ]);
    let matched = 0;
    for (const w of queryWords) if (haystack.has(w)) matched++;
    if (matched >= 3) {
      scored.push({ hadith: h, score: matched / queryWords.size, matchedWords: matched });
    }
  }
  return scored.sort((a, b) => b.score - a.score || b.matchedWords - a.matchedWords).slice(0, limit);
}

export type MatchStrength = "strong" | "close" | "partial";

export function matchStrength(score: number): MatchStrength {
  if (score >= 0.8) return "strong";
  if (score >= 0.5) return "close";
  return "partial";
}

/** Words in the pasted text that do not appear in the matched hadith —
 *  the places where a forward may have been altered. Capped for display. */
export function differingWords(pasted: string, h: Hadith, cap = 12): string[] {
  const haystack = new Set([
    ...tokenize(h.arabic),
    ...tokenize(h.indonesian),
    ...tokenize(h.english),
  ]);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of tokenize(pasted)) {
    if (!haystack.has(w) && !seen.has(w)) {
      seen.add(w);
      out.push(w);
      if (out.length >= cap) break;
    }
  }
  return out;
}

/** How much of this hadith's transmission family runs through one narrator,
 *  and how many routes survive if that narrator is removed. */
export interface Influence {
  routesTotal: number;
  routesThrough: number;
  routesSurviving: number;
  corpusRoutes: number;
}

export function narratorInfluence(hadiths: Hadith[], clusterId: string, narratorId: number): Influence {
  const family = hadiths.filter((h) => h.clusterId === clusterId);
  let routesTotal = 0;
  let routesThrough = 0;
  for (const h of family) {
    for (const chain of h.chains) {
      routesTotal++;
      if (chain.includes(narratorId)) routesThrough++;
    }
  }
  let corpusRoutes = 0;
  for (const h of hadiths) {
    for (const chain of h.chains) if (chain.includes(narratorId)) corpusRoutes++;
  }
  return {
    routesTotal,
    routesThrough,
    routesSurviving: routesTotal - routesThrough,
    corpusRoutes,
  };
}

/** Years two lifespans overlap (negative when they never overlap). */
export function overlapYears(a: Narrator, b: Narrator): number | null {
  if (a.born == null || a.died == null || b.born == null || b.died == null) return null;
  return Math.min(a.died, b.died) - Math.max(a.born, b.born);
}

export function narratorSourceUrl(id: number): string {
  return `https://hadith.adhamzahran.com/#view=narrator&id=${id}`;
}
