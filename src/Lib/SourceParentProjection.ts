import type { ContentRegion } from "@/Types/Retrieval";
import { ZERO_BBOX } from "@/Types/Retrieval";
import {
  objectProjectionOptionsSchema,
  sourceProjectionRegionSchema,
  type SourceProjectionRegion,
} from "@/Types/SourceUnit";
import { buildContextPrefix } from "@/Lib/ContextPrefix";
import { createSourceSpanMatcher, resolveSourceParent, validateSourceSnapshot } from "@/Lib/SourceProvenance";
import { createSourceUnit } from "@/Lib/SourceUnit";

/** Ingestion-only replacement. Unknown links and oversized parents keep their original regions. */
export function sourceParentRegions(
  regions: ContentRegion[],
  value: unknown,
  title: string | undefined,
  maxViewChars: number,
): SourceProjectionRegion[] {
  const limit = objectProjectionOptionsSchema.shape.sourceParentMaxViewChars.unwrap().parse(maxViewChars);
  const snapshot = validateSourceSnapshot(value);
  if (snapshot == null) return regions.map((region) => ({ region }));
  const match = createSourceSpanMatcher(snapshot),
    seen = new Set<string>();
  const result: SourceProjectionRegion[] = [];
  for (const region of regions) {
    const span = region.type === "text" ? match(region.content) : null;
    const parent = span == null ? null : resolveSourceParent(snapshot, span, region.content);
    if (parent == null || parent.body.length + buildContextPrefix(title, parent.heading).length > limit) {
      result.push({ region });
      continue;
    }
    if (seen.has(parent.id)) continue;
    seen.add(parent.id);
    result.push(
      sourceProjectionRegionSchema.parse({
        region: {
          ...region,
          content: parent.body,
          caption: parent.heading,
          lines: [],
          sourceSpan: undefined,
          imagePath: null,
          bbox: ZERO_BBOX,
        },
        sourceUnit: createSourceUnit(snapshot, parent),
      }),
    );
  }
  return result;
}
