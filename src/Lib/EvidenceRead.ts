import { createHash } from "node:crypto";
import { BadRequestError } from "@/Lib/ApiError";
import { evidenceCursorSchema, evidenceReadSchema, type EvidenceRead } from "@/Types/EvidenceRead";

/** Lossless text pages. Cursors bind to the exact selected content, including its record identity. */
export function readEvidencePage(content: string, header: string, options: EvidenceRead = {}): string {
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
  let end = Math.min(offset + (params.maxChars ?? 8000), content.length);
  if (end < content.length) {
    // Prefer a nearby line boundary while retaining every character for exact reassembly.
    const boundary = content.lastIndexOf("\n", end - 1);
    if (boundary >= offset + Math.floor((end - offset) * 0.6)) end = boundary + 1;
    const last = content.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
  }
  const nextCursor =
    end < content.length ? Buffer.from(JSON.stringify({ hash, offset: end })).toString("base64url") : null;
  return [
    header,
    content.slice(offset, end),
    JSON.stringify({ characters: content.length, offset, end, complete: nextCursor == null, nextCursor }),
    nextCursor == null ? "End of selected content." : "Continue with the same record/section and cursor=nextCursor.",
  ].join("\n\n");
}
