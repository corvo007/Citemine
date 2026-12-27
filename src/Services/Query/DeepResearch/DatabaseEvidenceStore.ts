import { z } from "zod";
import {
  databaseEvidenceSchema,
  databaseReadSchema,
  databaseSearchSchema,
  getDatabaseSchemaVersion,
  type DatabaseEvidence,
  type DatabaseHandoff,
  type DatabaseRead,
  type DatabaseSearch,
  type DatabasePage,
} from "@/Types/Database";
import { searchDatabase, readDatabase } from "@/Providers/Domain/Databases";
import { canonicalDatabaseId, formatDatabaseRecord } from "@/Providers/Domain/DatabaseShared";
import { localDate } from "@/Lib/LocalDate";
import { log } from "@/Lib/Logger";
import type { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { SourceActivityLog } from "./SourceActivity";

const databaseReferenceEnvelopeSchema = z.object({
  kind: z.string(),
  canonicalId: z.string().optional(),
});

export interface DatabaseRestoreCounts {
  restored: number;
  dropped: number;
}

/** Run-local cache. A completed report restores full records without contacting mutable upstream APIs. */
export class DatabaseEvidenceStore {
  private readonly evidence = new Map<string, DatabaseEvidence>();
  private readonly pending = new Map<string, Promise<DatabaseEvidence>>();
  private readonly searches = new Map<string, Promise<DatabasePage>>();
  private readonly activity: SourceActivityLog;

  constructor(activity = new SourceActivityLog()) {
    this.activity = activity;
  }

  list(): DatabaseEvidence[] {
    return [...this.evidence.values()];
  }
  get(id: string): DatabaseEvidence | undefined {
    return this.evidence.get(id);
  }

  async search(input: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
    const params = databaseSearchSchema.parse(input),
      key = JSON.stringify({ v: getDatabaseSchemaVersion(), ...params });
    const cached = this.searches.get(key);
    if (cached != null) return cached;
    const request = this.activity.run(
      params.source,
      "search",
      () => searchDatabase(params, signal),
      (page) => page.items.length === 0,
    );
    this.searches.set(key, request);
    try {
      return await request;
    } catch (error) {
      this.searches.delete(key);
      throw error;
    }
  }
  async read(input: DatabaseRead, signal?: AbortSignal): Promise<DatabaseEvidence> {
    const params = databaseReadSchema.parse(input);
    if (params.source === "opentargets" && /^ENSG\d+$/u.test(params.id)) params.id = "target:" + params.id;
    const key = canonicalDatabaseId(params);
    const cached = this.evidence.get(key);
    if (cached != null) return cached;
    const running = this.pending.get(key);
    if (running != null) return running;
    const read = this.activity.run(
      params.source,
      "read",
      () => readDatabase(params, signal),
      () => false,
    );
    const request = read.then((snapshot) => {
      const item: DatabaseEvidence = {
        kind: "database_record",
        canonicalId: canonicalDatabaseId(snapshot),
        snapshot,
        accessDate: localDate(new Date(snapshot.accessedAt)),
        url: snapshot.url,
      };
      this.evidence.set(item.canonicalId, item);
      return item;
    });
    this.pending.set(key, request);
    try {
      return await request;
    } finally {
      this.pending.delete(key);
    }
  }
  restore(references: unknown): DatabaseRestoreCounts {
    if (!Array.isArray(references)) return { restored: 0, dropped: 0 };
    let restored = 0;
    let dropped = 0;
    for (const reference of references) {
      const envelope = databaseReferenceEnvelopeSchema.safeParse(reference);
      if (!envelope.success || envelope.data.kind !== "database_record") continue;
      const refLabel = envelope.data.canonicalId ?? "unknown";
      const parsed = databaseEvidenceSchema.safeParse(reference);
      if (!parsed.success) {
        const reason = parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
          .join("; ")
          .slice(0, 200);
        log.warn({ module: "DatabaseEvidence" }, `Dropping frozen database_record (${refLabel}): ${reason}`);
        dropped++;
        continue;
      }
      const item = parsed.data;
      if (item.canonicalId !== canonicalDatabaseId(item.snapshot) || item.url !== item.snapshot.url) {
        log.warn(
          { module: "DatabaseEvidence" },
          `Dropping frozen database_record (${item.canonicalId}): canonicalId or url does not match snapshot`,
        );
        dropped++;
        continue;
      }
      this.evidence.set(item.canonicalId, item);
      restored++;
    }
    return { restored, dropped };
  }
  handoff(item: DatabaseEvidence): DatabaseHandoff {
    return {
      kind: "database_record",
      canonicalId: item.canonicalId,
      source: item.snapshot.source,
      id: item.snapshot.id,
      dataCursor: item.snapshot.dataCursor,
      title: item.snapshot.title,
      coverage: item.snapshot.coverage,
    };
  }
  format(item: DatabaseEvidence, tags?: ShortTagRegistry, options: Partial<DatabaseRead> = {}): string {
    const tag = tags?.tagFor(item.canonicalId) ?? item.canonicalId;
    return (
      "[" +
      tag +
      "] Frozen database record\n" +
      formatDatabaseRecord(item.snapshot, options) +
      "\n\nCite this exact snapshot with [" +
      tag +
      "]. Preserve source, organism, experimental context and evidence limits. A database record is not an independent paper/study."
    );
  }
}
