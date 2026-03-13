import { db } from "@/DB/Client";
import { journalQualityCache } from "@/DB/Schema";
import { lookupEasyScholar, type EasyScholarRank } from "@/Providers/Metadata/EasyScholar";
import { lookupOpenAlexSource, type OpenAlexSourceStats } from "@/Providers/Metadata/OpenAlexSource";
import { getSettings } from "@/Services/Settings";
import type { JournalQuality } from "@/Types/Retrieval";
import { eq, and, gt } from "drizzle-orm";
import { sql } from "drizzle-orm";

const EASYSCHOLAR_DELAY_MS = 550; // ~2 req/sec max

/**
 * Batch-resolve journal quality for a list of journal names.
 * Cache-first, then easyScholar (if configured) with OpenAlex fallback.
 * Returns a Map keyed by journal name (lowercase).
 */
export async function batchLookupJournalQuality(journalNames: string[]): Promise<Map<string, JournalQuality>> {
  const unique = [...new Set(journalNames.map((n) => n.toLowerCase().trim()).filter((n) => n.length > 0))];
  if (unique.length === 0) return new Map();

  const result = new Map<string, JournalQuality>();
  const ttlDays = getSettings().journalQuality.cacheTtlDays;
  const uncached: string[] = [];

  // 1. Check cache
  for (const name of unique) {
    const cached = readCache(name, ttlDays);
    if (cached !== null) {
      result.set(name, cached);
    } else {
      uncached.push(name);
    }
  }

  if (uncached.length === 0) return result;

  // 2. Resolve uncached via APIs
  const esConfig = getSettings().journalQuality.easyScholar;
  const useEasyScholar = esConfig !== undefined && esConfig.enabled;

  for (const name of uncached) {
    let quality: JournalQuality | null = null;

    // Try easyScholar first (if configured)
    if (useEasyScholar) {
      try {
        const rank = await lookupEasyScholar(name, esConfig.secretKey);
        if (rank !== null) {
          quality = fromEasyScholar(rank);
          writeCache(name, quality, rank);
        }
        await delay(EASYSCHOLAR_DELAY_MS);
      } catch (err) {
        console.warn(`[JournalQuality] easyScholar failed for "${name}": ${(err as Error).message}`);
      }
    }

    // Fallback to OpenAlex
    if (quality === null) {
      try {
        const stats = await lookupOpenAlexSource(name);
        if (stats !== null) {
          quality = fromOpenAlex(stats);
          writeCache(name, quality, stats);
        }
      } catch (err) {
        console.warn(`[JournalQuality] OpenAlex failed for "${name}": ${(err as Error).message}`);
      }
    }

    // If both failed, assign lowest tier
    if (quality === null) {
      quality = {
        tier: 4,
        impactFactor: null,
        sciQuartile: null,
        sciUpZone: null,
        isWarned: false,
        source: "openalex",
      };
    }

    result.set(name, quality);
  }

  console.log(
    `[JournalQuality] Resolved ${uncached.length} journals (cached=${unique.length - uncached.length}, ` +
      `easyScholar=${useEasyScholar ? "on" : "off"})`,
  );

  return result;
}

// --- Cache read/write ---

function readCache(journalName: string, ttlDays: number): JournalQuality | null {
  const cutoff = sql`datetime('now', '-' || ${ttlDays} || ' days')`;
  const row = db
    .select()
    .from(journalQualityCache)
    .where(and(eq(journalQualityCache.journalName, journalName), gt(journalQualityCache.fetchedAt, cutoff)))
    .get();

  if (row === undefined) return null;

  return {
    tier: row.qualityTier,
    impactFactor: row.impactFactor,
    sciQuartile: row.sciQuartile,
    sciUpZone: row.sciUpZone,
    isWarned: row.isWarned === 1,
    source: row.source as JournalQuality["source"],
  };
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
function fromEasyScholar(rank: EasyScholarRank): JournalQuality {
  const impactFactor = rank.sciif !== undefined ? parseFloat(rank.sciif) : null;
  const sciQuartile = rank.sci ?? rank.ssci ?? null;
  const sciUpZone = rank.sciUp ?? null;
  const isWarned = rank.sciwarn !== undefined;

  let tier: number;
  if (isWarned) {
    tier = 4;
  } else if (impactFactor !== null && impactFactor >= 10) {
    tier = 1;
  } else if (sciQuartile === "Q1" && impactFactor !== null && impactFactor >= 5) {
    tier = 1;
  } else if (sciQuartile === "Q1" || (impactFactor !== null && impactFactor >= 5)) {
    tier = 2;
  } else if (sciQuartile === "Q2" || (impactFactor !== null && impactFactor >= 2)) {
    tier = 3;
  } else {
    tier = 4;
  }

  return { tier, impactFactor, sciQuartile, sciUpZone, isWarned, source: "easyscholar" };
}

/** OpenAlex → JournalQuality with coarse tiers only */
function fromOpenAlex(stats: OpenAlexSourceStats): JournalQuality {
  const citedness = stats.twoYrMeanCitedness;

  let tier: number;
  if (citedness >= 10) {
    tier = 1; // top — Nature/Cell level
  } else if (citedness >= 5) {
    tier = 2; // high
  } else if (citedness >= 2) {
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
