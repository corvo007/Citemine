/** The handoff note a DR section writer appends inside its fence: extracting and stripping it. Pure. */

import { stripFencedCode } from "@/Lib/Report/MarkdownCode";
import { HANDOFF_START } from "@/Lib/Report/WriterFences";

// ── Handoff fence utilities ───────────────────────────────────

const UNAVAILABLE_LINE_REGEX = /(?:^|\n)[ \t]*(?:[*_]{0,2})UNAVAILABLE\s*:/u;

/** The handoff note: everything after HANDOFF_START, which is last in the reply. "" if not found. */
export function extractHandoffFromText(text: string): string {
  const startIdx = text.indexOf(HANDOFF_START);
  if (startIdx >= 0) return text.slice(startIdx + HANDOFF_START.length).trim();
  const unavailableMatch = UNAVAILABLE_LINE_REGEX.exec(text);
  if (unavailableMatch != null && unavailableMatch.index > 200) {
    return text.slice(unavailableMatch.index).trim();
  }
  return "";
}

/** Whether prose contains a raw UNAVAILABLE: protocol line outside fenced code blocks. */
export function hasUnavailableProtocolLine(text: string): boolean {
  const withoutFences = stripFencedCode(text);
  return /^[ \t]*(?:[*_]{0,2})UNAVAILABLE\s*:/mu.test(withoutFences);
}

/** The handoff as the report's reader sees it: its UNAVAILABLE list belongs to the data-availability section. */
export function handoffWithoutUnavailable(note: string): string {
  const match = /^[^\p{L}\n]*UNAVAILABLE\b/mu.exec(note);
  return (match == null ? note : note.slice(0, match.index)).trim();
}

/** Whether any section handoff note carries substantive UNAVAILABLE items for the availability section. */
export function hasUnavailableHandoffItems(notes: readonly string[]): boolean {
  for (const note of notes) {
    const match = /^[^\p{L}\n]*UNAVAILABLE\b[^\n]*:(.*)$/imu.exec(note);
    if (match == null) continue;
    const inlineTail = (match[1] ?? "").trim();
    const afterBlock = note.slice(match.index + match[0].length).trim();
    const combined = `${inlineTail}\n${afterBlock}`.trim();
    if (combined.length > 0 && !/^(?:\(?\s*(?:none|n\/a|无)\s*\)?\.?)$/iu.test(combined)) {
      return true;
    }
  }
  return false;
}

/** The prose alone: the reply up to HANDOFF_START.
 *  Falls back to heading-based detection for models that ignore the marker instruction. */
export function stripHandoffFromText(text: string): string {
  // Strategy 1: explicit HANDOFF_START marker. Strip from any offset (>= 0) so short chapter leads
  // never leak protocol markers or handoff notes, and handoff-only replies become empty for callers
  // to reject. The 200-char floor applies only to marker-free heuristic fallbacks below.
  const startIdx = text.indexOf(HANDOFF_START);
  if (startIdx >= 0) return text.slice(0, startIdx).trimEnd();

  // Strategy 2: explicit heading fallback (model ignored marker instruction). DeepSeek often
  // emits a bold "Handoff for Section..." label instead of the requested fence.
  const handoffHeadingRegex =
    /(?:^|\n)(?:#{2,6}\s+|\*{1,2}|_{1,2})?(?:Handoff(?:\s+for\s+Section)?|Hand-off(?:\s+for\s+Section)?|Writer['’]s Notes?|交接)[^\n]*(?:\*{1,2}|_{1,2})?/iu;
  const handoffMatch = handoffHeadingRegex.exec(text);
  if (handoffMatch != null && handoffMatch.index > 200) {
    return text.slice(0, handoffMatch.index).trimEnd();
  }

  // Strategy 3: bare UNAVAILABLE: protocol block appended without HANDOFF_START.
  const unavailableMatch = UNAVAILABLE_LINE_REGEX.exec(text);
  if (unavailableMatch != null && unavailableMatch.index > 200) {
    return text.slice(0, unavailableMatch.index).trimEnd();
  }

  return text;
}
