import { inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/DB/Client";
import { evidenceObjects } from "@/DB/Schema";
import { enclosingSectionKind } from "@/Lib/Evidence/SectionKind";
import { ctxId } from "@/Lib/Evidence/ContextIds";
import type { SectionKind } from "@/Types/Retrieval";

const ID_BATCH = 900;
const pathSchema = z.array(z.string());

/**
 * The part of the paper each evidence passage sits in, by context id, for the passages whose stored heading
 * path names it above their own heading. Papers extracted before heading paths were kept have none.
 */
export function enclosingSectionKinds(contextIds: string[]): Map<string, SectionKind> {
  const objectIds = [...new Set(contextIds.flatMap((id) => [id, id.replace(/^ctx-/u, "")]))];
  const kinds = new Map<string, SectionKind>();
  for (let i = 0; i < objectIds.length; i += ID_BATCH) {
    const rows = db
      .select({
        id: evidenceObjects.id,
        path: sql<string | null>`json_extract(${evidenceObjects.rawPayload}, '$.sectionPath')`,
      })
      .from(evidenceObjects)
      .where(inArray(evidenceObjects.id, objectIds.slice(i, i + ID_BATCH)))
      .all();
    for (const row of rows) {
      if (row.path == null) continue;
      const kind = enclosingSectionKind(pathSchema.parse(JSON.parse(row.path)));
      if (kind != null) kinds.set(ctxId(row.id), kind);
    }
  }
  return kinds;
}
