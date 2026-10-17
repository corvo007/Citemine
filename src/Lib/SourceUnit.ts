import { sourceUnitSchema, type SourceUnit } from "@/Types/SourceUnit";
import type { SourceParent, SourceSnapshot } from "@/Types/SourceProvenance";
import { sourceSnapshotHash, sourceTextHash, validateSourceSnapshot } from "@/Lib/SourceProvenance";

export function createSourceUnit(snapshot: SourceSnapshot, parent: SourceParent): SourceUnit {
  const reference = sourceUnitSchema.parse({
    version: 1,
    kind: "source_parent",
    snapshotVersion: snapshot.version,
    sourceSha256: snapshot.sourceSha256,
    snapshotSha256: sourceSnapshotHash(snapshot),
    parentId: parent.id,
    bodySha256: parent.bodySha256,
  });
  if (resolveSourceUnit(snapshot, reference, parent.body) == null)
    throw new Error("Source unit does not match its complete source parent");
  return reference;
}

/** The entire stored body must match; a child identity cannot stand in for a parent. */
export function resolveSourceUnit(value: unknown, reference: unknown, body: string): SourceParent | null {
  const snapshot = validateSourceSnapshot(value),
    parsed = sourceUnitSchema.safeParse(reference);
  if (snapshot == null || !parsed.success) return null;
  const unit = parsed.data;
  if (
    snapshot.version !== unit.snapshotVersion ||
    snapshot.sourceSha256 !== unit.sourceSha256 ||
    sourceSnapshotHash(snapshot) !== unit.snapshotSha256 ||
    sourceTextHash(body) !== unit.bodySha256
  )
    return null;
  const parent = snapshot.parents.find((p) => p.id === unit.parentId);
  return parent?.bodySha256 === unit.bodySha256 && parent.body === body ? parent : null;
}
