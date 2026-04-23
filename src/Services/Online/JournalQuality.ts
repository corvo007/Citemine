import { db } from "@/DB/Client";
import { journalQualityCache } from "@/DB/Schema";
import { lookupEasyScholar, type EasyScholarRank } from "@/Providers/Metadata/EasyScholar";
import { lookupOpenAlexSource, type OpenAlexSourceStats } from "@/Providers/Metadata/OpenAlexSource";
import type { JournalQuality } from "@/Types/Retrieval";
import type { JournalQualityConfig } from "@/Types/Settings";
import { journalQualitySourceSchema } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";
import { and, gt, inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";

const EASYSCHOLAR_DELAY_MS = 550; // ~2 req/sec max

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
    // Staggered parallel: each request starts after index * delay, maintaining ~2 req/s rate limit
    // but pipelining instead of serial await (e.g. 50 journals: serial=27s, staggered≈last_start+rtt)
    const promises = uncached.map((name, i) => {
      if (signal?.aborted === true) return Promise.resolve([name, null] as const);
      return delay(i * EASYSCHOLAR_DELAY_MS).then(async () => {
        if (signal?.aborted === true) return [name, null] as const;
        const quality = await resolveJournalSerial(name, esConfig.secretKey, config.tierThresholds);
        return [name, quality] as const;
      });
    });
    const entries = await Promise.allSettled(promises);
    for (const entry of entries) {
      if (entry.status === "fulfilled" && entry.value[1] != null) {
        result.set(entry.value[0], entry.value[1]);
      }
    }
  } else {
    // Parallel: OpenAlex-only has no strict rate limit
    if (signal?.aborted !== true) {
      const entries = await Promise.all(
        uncached.map(async (name) => {
          const quality = await resolveOpenAlexOnly(name, config.tierThresholds);
          return [name, quality] as const;
        }),
      );
      for (const [name, quality] of entries) {
        result.set(name, quality);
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

/** Serial resolve: easyScholar first (rate-limited), then OpenAlex fallback */
async function resolveJournalSerial(
  name: string,
  secretKey: string,
  tierThresholds: JournalQualityConfig["tierThresholds"],
): Promise<JournalQuality> {
  try {
    // Rate limiting handled by staggered dispatch in batchLookupJournalQuality — no delay here
    const rank = await lookupEasyScholar(name, secretKey);
    if (rank !== null) {
      const quality = fromEasyScholar(rank, tierThresholds);
      writeCache(name, quality, rank);
      return quality;
    }
    log.debug({ module: "JournalQuality" }, `easyScholar miss for "${name}" — falling back to OpenAlex`);
  } catch (err) {
    log.warn({ module: "JournalQuality" }, `easyScholar failed for "${name}": ${(err as Error).message}`);
  }

  return resolveOpenAlexOnly(name, tierThresholds);
}

/** OpenAlex-only resolve (no rate limit concern) */
async function resolveOpenAlexOnly(
  name: string,
  tierThresholds: JournalQualityConfig["tierThresholds"],
): Promise<JournalQuality> {
  try {
    const stats = await lookupOpenAlexSource(name);
    if (stats !== null) {
      const quality = fromOpenAlex(stats, tierThresholds);
      writeCache(name, quality, stats);
      return quality;
    }
  } catch (err) {
    log.warn({ module: "JournalQuality" }, `OpenAlex failed for "${name}": ${(err as Error).message}`);
  }
  return DEFAULT_QUALITY;
}
