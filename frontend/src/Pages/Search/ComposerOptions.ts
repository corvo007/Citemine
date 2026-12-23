import type { LiteraturePreference, SearchMode } from "@/Lib/Api/Types";

export type QuickSearchMode = Exclude<SearchMode, "deep_research">;

/** The i18n key of a mode's name: "search.modeLocal", "search.modeHybrid", "search.modeOnline". */
export function modeLabelKey(mode: QuickSearchMode): string {
  return `search.mode${mode.charAt(0).toUpperCase()}${mode.slice(1)}`;
}

/** The i18n key of a literature preference's name. */
export const PREFERENCE_LABEL_KEYS: Record<LiteraturePreference, string> = {
  balanced: "search.preferBalanced",
  classic: "search.preferClassic",
  recent: "search.preferRecent",
};

/** Sample questions on the blank quick-search page (high OA / PMC XML hit rate for cold starts). */
export const SAMPLE_QUESTION_KEYS = [
  "search.sampleGlp1",
  "search.sampleProtac",
  "search.sampleMrna",
];
