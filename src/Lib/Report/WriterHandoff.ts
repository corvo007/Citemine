/** The handoff note a DR section writer appends inside its fence: extracting and stripping it. Pure. */

import { HANDOFF_END, HANDOFF_START } from "@/Lib/Report/WriterFences";

// ── Handoff fence utilities ───────────────────────────────────

/** Extract handoff content from between HANDOFF_START/HANDOFF_END markers. Returns "" if not found. */
export function extractHandoffFromText(text: string): string {
  const startIdx = text.indexOf(HANDOFF_START);
  if (startIdx < 0) return "";
  const contentStart = startIdx + HANDOFF_START.length;
  const endIdx = text.indexOf(HANDOFF_END, contentStart);
  if (endIdx > contentStart) {
    return text.slice(contentStart, endIdx).trim();
  }
  // No END marker — take everything after START (model may omit END)
  return text.slice(contentStart).trim();
}

/** The handoff as the report's reader sees it: its UNAVAILABLE list belongs to the data-availability section. */
export function handoffWithoutUnavailable(note: string): string {
  const match = /^[^\p{L}\n]*UNAVAILABLE\b/mu.exec(note);
  return (match == null ? note : note.slice(0, match.index)).trim();
}

/** Strip HANDOFF_START...HANDOFF_END fence (and content between) from prose text.
 *  Falls back to heading-based detection for models that ignore the marker instruction. */
export function stripHandoffFromText(text: string): string {
  // Strategy 1: HANDOFF_START/END fence
  const startIdx = text.indexOf(HANDOFF_START);
  if (startIdx > 200) {
    const endIdx = text.indexOf(HANDOFF_END, startIdx);
    if (endIdx > startIdx) {
      // Remove the fenced block; keep anything after HANDOFF_END (unlikely but safe)
      return (text.slice(0, startIdx) + text.slice(endIdx + HANDOFF_END.length)).trimEnd();
    }
    // No END — strip from START to end of text
    return text.slice(0, startIdx).trimEnd();
  }

  // Strategy 2: explicit heading fallback (model ignored marker instruction). DeepSeek often
  // emits a bold "Handoff for Section..." label instead of the requested fence.
  const handoffHeadingRegex =
    /(?:^|\n)(?:#{2,6}\s+|\*{1,2}|_{1,2})?(?:Handoff(?:\s+for\s+Section)?|Hand-off(?:\s+for\s+Section)?|Writer['’]s Notes?|交接)[^\n]*(?:\*{1,2}|_{1,2})?/iu;
  const handoffMatch = handoffHeadingRegex.exec(text);
  if (handoffMatch != null && handoffMatch.index > 200) {
    return text.slice(0, handoffMatch.index).trimEnd();
  }

  return text;
}
