import type { BadgeTone } from "@/Components/Ui";
import { FILTERABLE_DISCOURSE_FUNCTIONS, discourseBit, type DiscourseFunction } from "@/Types/Discourse";

/**
 * The functions the evidence list can be narrowed to, the same ones a search can be. A function the
 * installed model has no threshold for never sets a mask bit, so its chip simply does not appear.
 */
export const LIST_FILTER_FUNCTIONS: readonly DiscourseFunction[] = FILTERABLE_DISCOURSE_FUNCTIONS;

/** Offered as switches in a passage, in the order of a paper's argument. "Other" marks nothing worth reading for. */
export const PASSAGE_FUNCTIONS: readonly DiscourseFunction[] = [
  "BACKGROUND",
  "GAP",
  "OBJECTIVE",
  "METHOD",
  "RESULT",
  "INTERPRETATION",
  "LIMITATION",
  "FUTURE",
];

/**
 * The functions a reader scans a passage for. Those whose precision passed (the manifest's
 * highlightByDefault) are marked without asking; common ones that pass too, such as results and methods,
 * stay the reader's to switch on, so the marks stay sparse (docs/plans/2026-11-14-discourse-label-usage.md §3.5).
 */
export const READ_FOR_FUNCTIONS: readonly DiscourseFunction[] = ["GAP", "LIMITATION", "FUTURE"];

export const FUNCTION_LABEL_KEY = {
  BACKGROUND: "discourse.background",
  GAP: "discourse.gap",
  OBJECTIVE: "discourse.objective",
  METHOD: "discourse.method",
  RESULT: "discourse.result",
  INTERPRETATION: "discourse.interpretation",
  LIMITATION: "discourse.limitation",
  FUTURE: "discourse.future",
  OTHER: "discourse.other",
} as const satisfies Record<DiscourseFunction, string>;

/** A switch that is on and the sentences it marks share a tone. */
export const FUNCTION_TONE: Record<DiscourseFunction, BadgeTone> = {
  BACKGROUND: "neutral",
  GAP: "warn",
  OBJECTIVE: "neutral",
  METHOD: "struct",
  RESULT: "ok",
  INTERPRETATION: "neutral",
  LIMITATION: "danger",
  FUTURE: "accent",
  OTHER: "neutral",
};

const MARK = "rounded-[3px] px-0.5 text-inherit box-decoration-clone";

/** The soft fill of each tone, as the badges use it; whole class names so the stylesheet keeps them. */
export const TONE_MARK_CLASS: Record<BadgeTone, string> = {
  neutral: `${MARK} bg-surface-3`,
  outline: `${MARK} bg-surface-3`,
  accent: `${MARK} bg-accent-soft`,
  ok: `${MARK} bg-ok-soft`,
  warn: `${MARK} bg-warn-soft`,
  danger: `${MARK} bg-danger-soft`,
  struct: `${MARK} bg-struct-soft`,
};

/** Whether a passage's mask says one of its sentences has this function. */
export function maskHasFunction(mask: number | undefined, fn: DiscourseFunction): boolean {
  return mask != null && (mask & discourseBit(fn)) !== 0;
}
