import { db } from "@/DB/Client";
import { getLanceDb } from "@/DB/Client";
import { settings } from "@/DB/Schema";
import { eq } from "drizzle-orm";

const DEFAULT_TABLE = "embeddings";
const SHADOW_TABLE = "embeddings_shadow";

let _writeTable: string = DEFAULT_TABLE;
let _readTable: string = DEFAULT_TABLE;

export function getWriteTableName(): string {
  return _writeTable;
}

export function getReadTableName(): string {
  return _readTable;
}

export function getShadowTableName(): string {
  return _readTable === DEFAULT_TABLE ? SHADOW_TABLE : DEFAULT_TABLE;
}

export function switchWriteToShadow(): void {
  _writeTable = getShadowTableName();
}

export function completeSwap(): void {
  const shadow = _writeTable;
  db.update(settings).set({ activeEmbeddingTable: shadow }).where(eq(settings.id, 1)).run();
  _readTable = shadow;
  _writeTable = shadow;
}

export function rollback(): void {
  _writeTable = _readTable;
}

export function initFromDb(): void {
  const row = db.select({ t: settings.activeEmbeddingTable }).from(settings).where(eq(settings.id, 1)).get();
  const active = row?.t ?? DEFAULT_TABLE;
  _readTable = active;
  _writeTable = active;
}

/** Drop the shadow table if it exists (cleanup after cutover or rollback). */
export async function dropShadowTable(shadowName: string): Promise<void> {
  const lanceDb = await getLanceDb();
  const names = await lanceDb.tableNames();
  if (names.includes(shadowName)) {
    await lanceDb.dropTable(shadowName);
  }
}
