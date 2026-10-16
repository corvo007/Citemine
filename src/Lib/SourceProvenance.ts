import { createHash } from "node:crypto";
import {
  childSourceSpanSchema,
  sourceSnapshotSchema,
  type ChildSourceSpan,
  type SourceParent,
  type SourceSnapshot,
} from "@/Types/SourceProvenance";

export function sourceTextHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Stable identity is a source path/run, never a projected ordinal or heading. */
export function sourceParentId(sourceSha256: string, path: string, run: number): string {
  return sourceTextHash(JSON.stringify([1, sourceSha256, path, run]));
}

/** Records the existing renderer's output; it never changes the extraction text. */
export function createSourceParentRecorder(
  snapshot: SourceSnapshot | undefined,
  sectionPath: string,
  sectionId: string | null,
  heading: string,
) {
  let body = "",
    blocks: SourceParent["blocks"] = [],
    run = 0;
  const flush = () => {
    if (snapshot == null || body.length === 0) return;
    snapshot.parents.push({
      id: sourceParentId(snapshot.sourceSha256, sectionPath, ++run),
      sectionPath,
      sectionId,
      heading,
      run,
      body,
      bodySha256: sourceTextHash(body),
      blocks,
    });
    body = "";
    blocks = [];
  };
  return {
    flush,
    append(text: string, nodePath: string, nodeId: string | null, kind: "paragraph" | "table", order: number[]) {
      if (snapshot == null || text.length === 0) return;
      if (body.length > 0) body += "\n\n";
      const start = body.length;
      body += text;
      blocks.push({ nodePath, nodeId, kind, order, start, end: body.length });
    },
  };
}

export function orderSourceParents(parents: SourceParent[]): void {
  parents.sort((a, b) => {
    const left = a.blocks[0]?.order ?? [],
      right = b.blocks[0]?.order ?? [];
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      const delta = (left[i] ?? 0) - (right[i] ?? 0);
      if (delta !== 0) return delta;
    }
    return left.length - right.length;
  });
}

export function validateSourceSnapshot(value: unknown): SourceSnapshot | null {
  const parsed = sourceSnapshotSchema.safeParse(value);
  if (!parsed.success) return null;
  const snapshot = parsed.data;
  if (sourceTextHash(snapshot.sourceText) !== snapshot.sourceSha256) return null;
  const ids = new Set<string>();
  for (const parent of snapshot.parents) {
    if (ids.has(parent.id) || sourceTextHash(parent.body) !== parent.bodySha256) return null;
    if (parent.id !== sourceParentId(snapshot.sourceSha256, parent.sectionPath, parent.run)) return null;
    ids.add(parent.id);
    let previousEnd = 0;
    for (const block of parent.blocks) {
      if (block.start < previousEnd || block.end <= block.start || block.end > parent.body.length) return null;
      if (parent.body.slice(previousEnd, block.start).trim().length > 0) return null;
      previousEnd = block.end;
    }
    if (previousEnd !== parent.body.length) return null;
  }
  return snapshot;
}

export function sourceSnapshotHash(snapshot: SourceSnapshot): string {
  return sourceTextHash(JSON.stringify(sourceSnapshotSchema.parse(snapshot)));
}

/** Preserve JS UTF-16 offsets while collapsing only whitespace for exact matching. */
function normalizedOffsets(text: string): { text: string; offsets: number[] } {
  const parts: string[] = [],
    offsets: number[] = [];
  for (const match of text.matchAll(/\S+/g)) {
    if (parts.length > 0) {
      parts.push(" ");
      offsets.push(match.index - 1);
    }
    parts.push(match[0]);
    for (let i = 0; i < match[0].length; i++) offsets.push(match.index + i);
  }
  return { text: parts.join(""), offsets };
}

/** Matching is conservative: duplicate source occurrences receive no parent link. */
export function createSourceSpanMatcher(value: unknown): (content: string) => ChildSourceSpan | null {
  const snapshot = validateSourceSnapshot(value);
  if (snapshot == null) return () => null;
  const snapshotSha256 = sourceSnapshotHash(snapshot);
  const parents = snapshot.parents.map((parent) => ({ parent, ...normalizedOffsets(parent.body) }));
  return (content) => {
    const needle = normalizedOffsets(content).text;
    if (needle.length === 0) return null;
    let result: ChildSourceSpan | null = null;
    for (const { parent, text, offsets } of parents) {
      const at = text.indexOf(needle);
      if (at < 0) continue;
      if (result != null || text.indexOf(needle, at + 1) >= 0) return null;
      const start = offsets[at],
        last = offsets[at + needle.length - 1];
      if (start == null || last == null) return null;
      const end = last + 1;
      const nodePaths = parent.blocks.filter((b) => b.start < end && b.end > start).map((b) => b.nodePath);
      if (nodePaths.length === 0) return null;
      result = {
        version: 1,
        offsetUnit: "utf16",
        sourceSha256: snapshot.sourceSha256,
        snapshotSha256,
        parentId: parent.id,
        parentSha256: parent.bodySha256,
        childSha256: sourceTextHash(content),
        start,
        end,
        nodePaths,
      };
    }
    return result;
  };
}

/** Future consumers must call this before expanding a stored child. */
export function resolveSourceParent(snapshotValue: unknown, spanValue: unknown, content: string): SourceParent | null {
  const snapshot = validateSourceSnapshot(snapshotValue);
  const parsed = childSourceSpanSchema.safeParse(spanValue);
  if (snapshot == null || !parsed.success) return null;
  const span = parsed.data;
  if (
    snapshot.sourceSha256 !== span.sourceSha256 ||
    sourceSnapshotHash(snapshot) !== span.snapshotSha256 ||
    sourceTextHash(content) !== span.childSha256
  )
    return null;
  const parent = snapshot.parents.find((p) => p.id === span.parentId);
  if (
    parent == null ||
    parent.bodySha256 !== span.parentSha256 ||
    span.start >= span.end ||
    span.end > parent.body.length
  )
    return null;
  const expected = createSourceSpanMatcher(snapshot)(content);
  if (expected == null || JSON.stringify(expected) !== JSON.stringify(span)) return null;
  return parent;
}
