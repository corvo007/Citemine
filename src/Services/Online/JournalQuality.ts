import { db } from "@/DB/Client";
import { journalQualityCache } from "@/DB/Schema";
import { lookupEasyScholar, type EasyScholarRank } from "@/Providers/Metadata/EasyScholar";
import { lookupOpenAlexSource, type OpenAlexSourceStats } from "@/Providers/Metadata/OpenAlexSource";
import type { JournalQuality } from "@/Types/Retrieval";
import type { JournalQualityConfig } from "@/Types/Settings";
import { journalQualitySourceSchema } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";
import { openAlexApiKey } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { and, gt, inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";

const EASYSCHOLAR_INTERVAL_MS = 350;
const easyScholarGate = new Semaphore(3);
const OPENALEX_INTERVAL_MS = 200;
const openAlexGate = new Semaphore(5);

/**
 * Batch-resolve journal quality for a list of journal names.
 * Cache-first, then easyScholar (if configured) with OpenAlex fallback.
 * Returns a Map keyed by journal name (lowercase).
 */
export async function batchLookupJournalQuality(
  journalNames: string[],
  config: JournalQualityConfig,
  signal?: AbortSignal,
): Promise<Map<string, JournalQuality>> {
  const unique = [...new Set(journalNames.map((n) => n.toLowerCase().trim()).filter((n) => n.length > 0))];
  if (unique.length === 0) return new Map();

  const result = new Map<string, JournalQuality>();
  const ttlDays = config.cacheTtlDays;

  // 1. Batch cache read — single query instead of N per-journal queries (was N+1)
  const { cached, uncached } = batchReadCache(unique, ttlDays);
  for (const [name, quality] of cached) {
    result.set(name, quality);
  }

  if (uncached.length === 0) return result;

  // 2. Resolve uncached via APIs
  const esConfig = config.easyScholar;
  const useEasyScholar = esConfig !== undefined && esConfig.enabled;

  if (useEasyScholar) {
    // Global token bucket: acquire gate before each request, delay after release.
    // Cross-batch safe — concurrent batchLookup calls share the same semaphore.
    for (const name of uncached) {
      if (signal?.aborted === true) break;
      await easyScholarGate.acquire(signal);
      try {
        const quality = await resolveJournalSerial(name, esConfig.secretKey, config.tierThresholds, signal);
        result.set(name, quality);
      } finally {
        setTimeout(() => easyScholarGate.release(), EASYSCHOLAR_INTERVAL_MS);
      }
    }
  } else {
    // Serial with concurrency gate: OpenAlex has rate limits (429 on burst)
    for (const name of uncached) {
      if (signal?.aborted === true) break;
      await openAlexGate.acquire(signal);
      try {
        const quality = await resolveOpenAlexOnly(name, config.tierThresholds, signal);
        result.set(name, quality);
      } finally {
        setTimeout(() => openAlexGate.release(), OPENALEX_INTERVAL_MS);
      }
    }
  }

  log.debug(
    { module: "JournalQuality" },
    `Resolved ${uncached.length} journals (cached=${unique.length - uncached.length}, ` +
      `easyScholar=${useEasyScholar ? "on" : "off"})`,
  );

  return result;
}

// --- Cache read/write ---

/** Batch cache read — single query for all journal names, returns cached + uncached lists. */
function batchReadCache(
  journalNames: string[],
  ttlDays: number,
): { cached: Map<string, JournalQuality>; uncached: string[] } {
  const cached = new Map<string, JournalQuality>();
  if (journalNames.length === 0) return { cached, uncached: [] };

  const cutoff = sql`datetime('now', '-' || ${ttlDays} || ' days')`;
  const rows = db
    .select({
      journalName: journalQualityCache.journalName,
      qualityTier: journalQualityCache.qualityTier,
      impactFactor: journalQualityCache.impactFactor,
      sciQuartile: journalQualityCache.sciQuartile,
      sciUpZone: journalQualityCache.sciUpZone,
      isWarned: journalQualityCache.isWarned,
      source: journalQualityCache.source,
    })
    .from(journalQualityCache)
    .where(and(inArray(journalQualityCache.journalName, journalNames), gt(journalQualityCache.fetchedAt, cutoff)))
    .all();

  for (const row of rows) {
    cached.set(row.journalName, {
      tier: row.qualityTier,
      impactFactor: row.impactFactor,
      sciQuartile: row.sciQuartile,
      sciUpZone: row.sciUpZone,
      isWarned: row.isWarned === 1,
      source: journalQualitySourceSchema.parse(row.source),
    });
  }

  const uncached = journalNames.filter((n) => !cached.has(n));
  return { cached, uncached };
}

function writeCache(journalName: string, quality: JournalQuality, rawData: unknown): void {
  db.insert(journalQualityCache)
    .values({
      journalName: journalName.toLowerCase().trim(),
      qualityTier: quality.tier,
      impactFactor: quality.impactFactor,
      sciQuartile: quality.sciQuartile,
      sciUpZone: quality.sciUpZone,
      isWarned: quality.isWarned ? 1 : 0,
      source: quality.source,
      rawData: JSON.stringify(rawData),
    })
    .onConflictDoUpdate({
      target: journalQualityCache.journalName,
      set: {
        qualityTier: quality.tier,
        impactFactor: quality.impactFactor,
        sciQuartile: quality.sciQuartile,
        sciUpZone: quality.sciUpZone,
        isWarned: quality.isWarned ? 1 : 0,
        source: quality.source,
        rawData: JSON.stringify(rawData),
        fetchedAt: sql`datetime('now')`,
      },
    })
    .run();
}

// --- Tier computation ---

/** easyScholar → JournalQuality with precise data */
function fromEasyScholar(
  rank: EasyScholarRank,
  tierThresholds: JournalQualityConfig["tierThresholds"],
): JournalQuality {
  const impactFactor = rank.sciif !== undefined ? parseFloat(rank.sciif) : null;
  const sciQuartile = rank.sci ?? rank.ssci ?? null;
  const sciUpZone = rank.sciUp ?? null;
  const isWarned = rank.sciwarn !== undefined;

  let tier: number;
  if (isWarned) {
    tier = 4;
  } else if (impactFactor !== null && impactFactor >= tierThresholds.tier1MinIf) {
    tier = 1;
  } else if (sciQuartile === "Q1" && impactFactor !== null && impactFactor >= tierThresholds.tier2MinIf) {
    tier = 1;
  } else if (sciQuartile === "Q1" || (impactFactor !== null && impactFactor >= tierThresholds.tier2MinIf)) {
    tier = 2;
  } else if (sciQuartile === "Q2" || (impactFactor !== null && impactFactor >= tierThresholds.tier3MinIf)) {
    tier = 3;
  } else {
    tier = 4;
  }

  return { tier, impactFactor, sciQuartile, sciUpZone, isWarned, source: "easyscholar" };
}

/** OpenAlex → JournalQuality with coarse tiers only */
function fromOpenAlex(
  stats: OpenAlexSourceStats,
  tierThresholds: JournalQualityConfig["tierThresholds"],
): JournalQuality {
  const citedness = stats.twoYrMeanCitedness;

  let tier: number;
  if (citedness >= tierThresholds.tier1MinIf) {
    tier = 1; // top — Nature/Cell level
  } else if (citedness >= tierThresholds.tier2MinIf) {
    tier = 2; // high
  } else if (citedness >= tierThresholds.tier3MinIf) {
    tier = 3; // medium
  } else {
    tier = 4; // low
  }

  return {
    tier,
    impactFactor: null,
    sciQuartile: null,
    sciUpZone: null,
    isWarned: false,
    source: "openalex",
  };
}

// --- Per-journal resolution helpers ---

const DEFAULT_QUALITY: JournalQuality = {
  tier: 4,
  impactFactor: null,
  sciQuartile: null,
  sciUpZone: null,
  isWarned: false,
  source: "default",
};

async function resolveJournalSerial(
  name: string,
  secretKey: string,
  tierThresholds: JournalQualityConfig["tierThresholds"],
  signal?: AbortSignal,
): Promise<JournalQuality> {
  try {
    const rank = await lookupEasyScholar(name, secretKey, signal);
    if (rank !== null) {
      const quality = fromEasyScholar(rank, tierThresholds);
      writeCache(name, quality, rank);
      return quality;
    }
    log.debug({ module: "JournalQuality" }, `easyScholar miss for "${name}" — falling back to OpenAlex`);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    log.warn({ module: "JournalQuality" }, `easyScholar failed for "${name}": ${(err as Error).message}`);
  }

  return resolveOpenAlexOnly(name, tierThresholds, signal);
}

async function resolveOpenAlexOnly(
  name: string,
  tierThresholds: JournalQualityConfig["tierThresholds"],
  signal?: AbortSignal,
): Promise<JournalQuality> {
  try {
    const stats = await lookupOpenAlexSource(name, signal, openAlexApiKey());
    if (stats !== null) {
      const quality = fromOpenAlex(stats, tierThresholds);
      writeCache(name, quality, stats);
      return quality;
    }
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    log.warn({ module: "JournalQuality" }, `OpenAlex failed for "${name}": ${(err as Error).message}`);
  }
  return DEFAULT_QUALITY;
}
