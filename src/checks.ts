import type { Hadith } from "./types";

// The verdict logic lives in checks-core.mjs, shared with the MCP server,
// so the browser, the seed fallback, and the agent tools cannot disagree.
export * from "./checks-core.mjs";

export function gradeLabel(grade: number, grades: readonly string[], unknown: string): string {
  return grade >= 0 && grade < grades.length ? grades[grade] : unknown;
}

export function hadithTitle(h: { book: string; number: number }): string {
  return `${h.book} ${h.number}`;
}
