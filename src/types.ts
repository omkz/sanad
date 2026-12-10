export interface Opinion {
  critic: string;
  opinion: string;
}

export interface Narrator {
  id: number;
  name: string;
  shortName: string;
  latin?: string;
  rank: string;
  /** Critics' rank scale (1 = strongest). Null when the source gives no rank:
   *  an ungraded narrator is never counted as trustworthy. */
  rotba: number | null;
  born: number | null;
  died: number | null;
  place: string;
  opinions?: Opinion[];
}

export interface Hadith {
  bhid: string;
  book: string;
  number: number;
  grade: number;
  clusterId: string;
  arabic: string;
  indonesian: string;
  english: string;
  chains: number[][];
}

export interface Seed {
  builtAt: string;
  /** Content version (seedVersion of this seed); ties the seed to the
   *  store marker, cluster files, text index, and manifest. */
  version?: string;
  sources: string[];
  hadiths: Hadith[];
  narrators: Narrator[];
}

export type Lang = "en" | "id";

/** A hadith as the graph knows it: identity and grading, no texts.
 *  Texts live in per-cluster JSON documents the app fetches on demand. */
export interface HadithStub {
  bhid: string;
  book: string;
  number: number;
  grade: number;
  clusterId: string;
  /** Recorded chain count, when the query that produced this stub counted them. */
  chainCount?: number;
}

export interface HadithTexts {
  bhid: string;
  arabic: string;
  indonesian: string;
  english: string;
}

/** Everything the hadith view shows: graph identity, document texts,
 *  and the recorded chains with their narrators, all from the graph. */
export interface HadithDetail extends HadithStub {
  texts: HadithTexts;
  chains: { chain: number[]; narrators: Narrator[] }[];
  siblings: HadithStub[];
}

export interface NarratorStub {
  id: number;
  name: string;
  shortName: string;
  latin?: string;
}

export interface NarratorDetail {
  narrator: Narrator;
  teachers: NarratorStub[];
  students: NarratorStub[];
  hadiths: { bhid: string; book: string; number: number; grade: number }[];
}

export interface GraphCounts {
  hadiths: number;
  narrators: number;
  chains: number;
  cleanChains: number;
}

export interface ChainReport {
  chain: number[];
  pathVerified: boolean;
  weakest: Narrator | null;
  weakNarrators: Narrator[];
  /** Narrators the source leaves ungraded (no rank). They are not weak,
   *  but they are not verified either; the UI says so plainly. */
  ungraded: Narrator[];
  impossible: { teacher: Narrator; student: Narrator }[];
  /** Source data marks this chain with an explicit break (Jawami marker 30000). */
  hasBreakMarker: boolean;
  /** Source data marks a suspended link (Jawami marker 30001, ta'liq). */
  hasSuspension: boolean;
  /** Links where the student was very young when the teacher died (age < 10). */
  tightMeetings: { teacher: Narrator; student: Narrator; age: number }[];
  verdict: "intact" | "weak" | "broken";
}

export interface HadithReport {
  chains: ChainReport[];
  corroborating: number;
  clusterSiblings: number;
  engine: "relate-wasm" | "seed-fallback";
}
