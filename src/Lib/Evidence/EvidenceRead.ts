import { createHash } from "node:crypto";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { evidenceCursorSchema, evidenceReadSchema, type EvidenceRead } from "@/Types/EvidenceRead";

/**
 * Where a page that cannot hold the rest of the content ends. Breaks are taken only in the page's
 * last 40%: after a line, unless that line is a heading, which then opens the next page with its
 * text; inside a long line (label sections are single lines), after a sentence, else after a word.
 * Every character stays on some page either way.
 */
function pageEnd(content: string, offset: number, limit: number): number {
  const floor = offset + Math.floor((limit - offset) * 0.6);
  const lineEnd = content.lastIndexOf("\n", limit - 1);
  if (lineEnd >= floor) {
    const lineStart = content.lastIndexOf("\n", lineEnd - 1) + 1;
    if (!/^#{1,6} /u.test(content.slice(lineStart, lineEnd))) return lineEnd + 1;
    if (lineStart > floor) return lineStart;
  }
  const window = content.slice(Math.max(floor, lineEnd + 1), limit);
  const start = limit - window.length;
  const sentence = [...window.matchAll(/[.!?;]["'”’)\]]*\s+/gu)].at(-1);
  if (sentence != null) return start + sentence.index + sentence[0].length;
  const space = window.lastIndexOf(" ");
  if (space >= 0) return start + space + 1;
  const last = content.charCodeAt(limit - 1);
  return last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit;
}

/** Lossless text pages. Cursors bind to the exact selected content, including its record identity. */
export function readEvidencePage(
  content: string,
  header: string,
  options: EvidenceRead = {},
  continueHint = "Continue with the same record/section and cursor=nextCursor.",
): string {
  const params = evidenceReadSchema.parse(options);
  const hash = createHash("sha256")
    .update(header + "\n" + content)
    .digest("hex");
  let offset = 0;
  if (params.cursor != null) {
    try {
      const cursor = evidenceCursorSchema.parse(JSON.parse(Buffer.from(params.cursor, "base64url").toString("utf8")));
      if (cursor.hash !== hash) throw new Error("changed");
      offset = cursor.offset;
    } catch {
      throw new BadRequestError(
        "Reading cursor does not match this record/section/version. Restart without cursor using the same record and section.",
      );
    }
  }
  if (offset > content.length) throw new BadRequestError("Reading cursor is beyond the record content.");
  const limit = Math.min(offset + (params.maxChars ?? 8000), content.length);
  const end = limit < content.length ? pageEnd(content, offset, limit) : limit;
  const nextCursor =
    end < content.length ? Buffer.from(JSON.stringify({ hash, offset: end })).toString("base64url") : null;
  return [
    header,
    content.slice(offset, end),
    JSON.stringify({ characters: content.length, offset, end, complete: nextCursor == null, nextCursor }),
    nextCursor == null ? "End of selected content." : continueHint,
  ].join("\n\n");
}
