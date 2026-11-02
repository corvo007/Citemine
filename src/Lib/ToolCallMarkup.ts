/**
 * DeepSeek's native tool-call markup (DSML). A request without tools is not parsed for tool calls,
 * so a model that still calls one gets its markup back as text. The tags use fullwidth bars
 * (U+FF5C) and do not occur in prose. Seen forms: `<｜｜DSML｜｜ calls>`, `<｜｜DSML｜｜tool_calls>`,
 * and a lone closing tag carried into the next turn (docs/plans/2026-10-24-dr-fix-tracker.md W-21).
 */
const ANY_TAG = /<\/?｜{1,2}DSML｜{1,2}/;
const TAG = /<\/?｜{1,2}DSML｜{1,2}[^>]*>/g;
const BLOCK_NAME = "(?:tool_calls|function_calls|calls)";
const OPEN_BLOCK = new RegExp(`<｜{1,2}DSML｜{1,2}\\s*${BLOCK_NAME}>`, "g");
const CLOSE_BLOCK = new RegExp(`<\\/｜{1,2}DSML｜{1,2}\\s*${BLOCK_NAME}>`, "g");
// Text that starts inside a call block (its opening tag was in an earlier turn) up to the block's end.
const HEAD_INSIDE_BLOCK = new RegExp(`^(?:(?!${OPEN_BLOCK.source})[\\s\\S])*?${CLOSE_BLOCK.source}`);
// A call block from its opening tag to its closing tag, or to the end when the text stops inside it.
const BLOCK = new RegExp(`${OPEN_BLOCK.source}[\\s\\S]*?(?:${CLOSE_BLOCK.source}|$)`, "g");
const ENDS_WITH_CLOSE = new RegExp(`${CLOSE_BLOCK.source}$`);

export interface ToolCallMarkupSplit {
  /** The text without any markup; unchanged when none was found. */
  text: string;
  /** Some markup was present. */
  found: boolean;
  /** The text ends on a call (closed or cut off): the model stopped to wait for a tool result, so
   *  whatever it meant to write after the call is missing. A call followed by prose is not this. */
  endedOnCall: boolean;
}

function lastIndex(text: string, pattern: RegExp): number {
  let last = -1;
  for (const match of text.matchAll(pattern)) last = match.index;
  return last;
}

export function splitToolCallMarkup(text: string): ToolCallMarkupSplit {
  if (!ANY_TAG.test(text)) return { text, found: false, endedOnCall: false };
  const trimmed = text.trimEnd();
  const cutOffInsideBlock = lastIndex(trimmed, OPEN_BLOCK) > lastIndex(trimmed, CLOSE_BLOCK);
  return {
    text: text.replace(HEAD_INSIDE_BLOCK, "").replace(BLOCK, "").replace(TAG, "").trim(),
    found: true,
    endedOnCall: cutOffInsideBlock || ENDS_WITH_CLOSE.test(trimmed),
  };
}
