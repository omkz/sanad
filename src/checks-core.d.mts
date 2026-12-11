import type { ChainReport, Hadith, Narrator, Seed } from "./types";

export const WEAK_ROTBA: number;
export const BREAK_MARKER: number;
export const SUSPENSION_MARKER: number;

export function isImpossibleMeeting(teacher: Narrator, student: Narrator): boolean;
export function verdictFromParts(parts: {
  hasBreakMarker: boolean;
  hasSuspension: boolean;
  weakCount: number;
  impossibleCount: number;
}): ChainReport["verdict"];
export function checkChain(chain: number[], byId: Map<number, Narrator>): ChainReport;
export function commonNarrators(a: number[], b: number[]): number[];
export function tokenize(text: string): string[];

export interface ForwardMatch {
  hadith: Hadith;
  score: number;
  matchedWords: number;
}
export function findForwardMatches(hadiths: Hadith[], pasted: string, limit?: number): ForwardMatch[];
export type MatchStrength = "strong" | "close" | "partial";
export function matchStrength(score: number): MatchStrength;
export function differingWords(pasted: string, h: Hadith, cap?: number): string[];

export interface Influence {
  routesTotal: number;
  routesThrough: number;
  routesSurviving: number;
  corpusRoutes: number;
}
export function narratorInfluence(hadiths: Hadith[], clusterId: string, narratorId: number): Influence;
export function narratorSourceUrl(id: number): string;
export function hadithSourceUrl(bhid: string): string;
export function chainId(bhid: string, index: number): string;

export const CYPHER: {
  chainLinkCount: string;
  chainWeakest: string;
  chainWeak: string;
  chainUngraded: string;
  chainImpossibleAdjacent: string;
  chainTightAdjacent: string;
  clusterCount: string;
  influenceTotal: string;
  influenceThrough: string;
  influenceCorpus: string;
  graphStats: string;
  hadithList: string;
  hadithChains: string;
  narratorById: string;
  teachersOf: string;
  studentsOf: string;
  hadithsOfNarrator: string;
  clusterSiblings: string;
  familyChains: string;
  chainCount: string;
  cleanCountRows: string;
};

export interface FamilyDagNode {
  id: number;
  name: string;
  shortName: string;
  latin: string | null;
  rotba: number | null;
  born: number | null;
  died: number | null;
  routesThrough: number;
  chainIndexes: number[];
  inCurrent: boolean;
  firstSeen: number;
  depth: number;
  isCommonLink: boolean;
}
export interface FamilyDagEdge {
  from: number;
  to: number;
  count: number;
  inCurrent: boolean;
  chainIndexes: number[];
}
export interface FamilyDag {
  totalRoutes: number;
  nodes: FamilyDagNode[];
  edges: FamilyDagEdge[];
  chainEdges: string[][];
}
export function buildFamilyDag(
  chains: { bhid: string; chain: number[] }[],
  byId: Map<number, Narrator>,
  currentBhid: string
): FamilyDag;

export function seedVersion(seed: Seed): string;
export function shouldReseed(storedVersion: string | null, currentVersion: string): boolean;

export function looseTokenize(text: string): string[];

export interface TextIndex {
  order: string[];
  tokens: Record<string, number[]>;
}
export function buildTextIndex(texts: { bhid: string; arabic: string; indonesian: string; english: string }[]): TextIndex;
export interface PasteIndexMatch {
  bhid: string;
  score: number;
  matchedWords: number;
}
export function pasteIndexMatches(index: TextIndex, pasted: string, limit?: number): PasteIndexMatch[];
export function searchIndexCandidates(
  index: TextIndex,
  needle: string
): { mode: "exact" | "verify" | "fallback"; bhids: string[] };

export interface DataManifest {
  version: string;
  files: Record<string, string>;
}
export function manifestVersionOk(manifest: DataManifest | null, expectedVersion: string): boolean;
export function checksumOk(manifest: DataManifest | null, path: string, sha256Hex: string): boolean;
