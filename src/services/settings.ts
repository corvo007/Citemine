import { db } from "@/db/client";
import { settings } from "@/db/schema";
import { runtimeSettingsSchema, type RuntimeSettings } from "@/types/settings";
import { eq } from "drizzle-orm";

export function getSettings(): RuntimeSettings {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row === undefined) {
    throw new Error("Settings not initialized — run seed first");
  }
  const parsed: unknown = JSON.parse(row.payload);
  return runtimeSettingsSchema.parse(parsed);
}

export function updateSettings(patch: Record<string, unknown>): RuntimeSettings {
  const current = getSettings();
  const merged = deepMerge(current as Record<string, unknown>, patch);
  const validated = runtimeSettingsSchema.parse(merged);

  const embeddingChanged =
    current.embedding.baseUrl !== validated.embedding.baseUrl ||
    current.embedding.model !== validated.embedding.model;

  db.update(settings)
    .set({
      payload: JSON.stringify(validated),
      reindexRequired: embeddingChanged ? 1 : 0,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(settings.id, 1))
    .run();

  return validated;
}

export function redactSecrets(s: RuntimeSettings): Record<string, unknown> {
  return {
    ...s,
    llm: { ...s.llm, apiKey: "***" },
    embedding: { ...s.embedding, apiKey: s.embedding.apiKey !== undefined ? "***" : undefined },
    reranker: { ...s.reranker, apiKey: s.reranker.apiKey !== undefined ? "***" : undefined },
  };
}

function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target };
  for (const key of Object.keys(source)) {
    const targetVal = target[key];
    const sourceVal = source[key];
    if (isPlainObject(targetVal) && isPlainObject(sourceVal)) {
      result[key] = deepMerge(targetVal, sourceVal);
    } else {
      result[key] = sourceVal;
    }
  }
  return result;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}
