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
  rotba: number;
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
  sources: string[];
  hadiths: Hadith[];
  narrators: Narrator[];
}

export type Lang = "en" | "id";

export interface ChainReport {
  chain: number[];
  pathVerified: boolean;
  weakest: Narrator | null;
  weakNarrators: Narrator[];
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
