import type { Lang } from "./types";

/** Plain-language glosses for the classical Arabic verdict terms.
 *  The Arabic stays on screen verbatim; the gloss sits next to it so a
 *  reader without Arabic can still follow the scholars' judgment. */
const TERMS: { ar: string; en: string; id: string }[] = [
  { ar: "صحابي", en: "Companion", id: "sahabat" },
  { ar: "ثقة ثبت", en: "firmly trustworthy", id: "sangat terpercaya" },
  { ar: "ثقة حافظ", en: "trustworthy memorizer", id: "terpercaya, penghafal" },
  { ar: "ثقة", en: "trustworthy", id: "terpercaya" },
  { ar: "صدوق حسن الحديث", en: "truthful, good in hadith", id: "jujur, hadisnya baik" },
  { ar: "صدوق يهم", en: "truthful, sometimes errs", id: "jujur, kadang keliru" },
  { ar: "صدوق", en: "truthful", id: "jujur" },
  { ar: "حسن الحديث", en: "good in hadith", id: "hadisnya baik" },
  { ar: "لا بأس به", en: "no harm in him", id: "tidak mengapa" },
  { ar: "مقبول", en: "acceptable", id: "dapat diterima" },
  { ar: "مجهول", en: "unknown", id: "tidak dikenal" },
  { ar: "لين الحديث", en: "soft in hadith", id: "lunak hadisnya" },
  { ar: "ضعيف الحديث", en: "weak in hadith", id: "lemah hadisnya" },
  { ar: "ضعيف", en: "weak", id: "lemah" },
  { ar: "منكر الحديث", en: "denounced in hadith", id: "hadisnya ditolak" },
  { ar: "متروك الحديث", en: "abandoned in hadith", id: "ditinggalkan hadisnya" },
  { ar: "متروك", en: "abandoned", id: "ditinggalkan" },
  { ar: "متهم", en: "accused", id: "tertuduh" },
  { ar: "كذاب", en: "liar", id: "pendusta" },
  { ar: "وضاع", en: "fabricator", id: "pemalsu" },
  { ar: "حافظ", en: "memorizer (hafiz)", id: "penghafal" },
  { ar: "إمام", en: "imam", id: "imam" },
];

export function glossTerm(arabic: string, lang: Lang): string | null {
  const hit = TERMS.find((t) => arabic.includes(t.ar));
  return hit ? hit[lang] : null;
}

/** Gloss for a narrator's rank string, e.g. "ثقة" -> "trustworthy". */
export function rankGloss(rank: string, lang: Lang): string | null {
  if (!rank) return null;
  return glossTerm(rank, lang);
}

/** First verdict keyword found in a critic's opinion, glossed. */
export function opinionGloss(opinion: string, lang: Lang): string | null {
  return glossTerm(opinion, lang);
}
