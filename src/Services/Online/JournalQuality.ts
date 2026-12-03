import { db } from "@/DB/Client";
import { journalQualityCache } from "@/DB/Schema";
import { lookupEasyScholar, type EasyScholarRank } from "@/Providers/Metadata/EasyScholar";
import { lookupOpenAlexSource, type OpenAlexSourceStats } from "@/Providers/Metadata/OpenAlexSource";
import type { JournalQuality } from "@/Types/Retrieval";
import type { JournalQualityConfig } from "@/Types/ProviderSettings";
import { journalQualitySourceSchema } from "@/Types/Retrieval";
import { journalQualityKey, journalGroupKey } from "@/Lib/Paper/MetadataText";
import { log } from "@/Lib/Logger";
import { openAlexApiKey } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { RateLimitError } from "@/Lib/Errors/ApiError";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { setTimeout as sleep } from "node:timers/promises";

/** A provider's request budget, shared by every lookup in the process (parallel searches, DR agents). */
interface ProviderGate {
  permits: Semaphore;
  /** Request starts stay at least this far apart: the provider's rate. */
  minSpacingMs: number;
  /** The spacing now: wider than minSpacingMs after the provider refused requests for rate (slowDown). */
  spacingMs: number;
  /** A permit returns this long after its response. */
  holdMs: number;
  nextStartAt: number;
  /** No request starts before this: a refusal for rate pauses the gate. */
  pausedUntil: number;
}

const makeGate = (permits: number, spacingMs: number, holdMs: number): ProviderGate => ({
  permits: new Semaphore(permits),
  minSpacingMs: spacingMs,
  spacingMs,
  holdMs,
  nextStartAt: 0,
  pausedUntil: 0,
});
// easyScholar publishes no rate limit: 5 a second is a guess (the 2 before it came from a code
// comment), corrected by its refusals (lookupEasyScholarPaced). OpenAlex: 10 in the polite pool.
const easyScholarGate = makeGate(8, 200, 350);
const openAlexGate = makeGate(5, 100, 200);
/** How long a refusal for rate pauses the easyScholar gate when it names no wait (Retry-After) */
const EASYSCHOLAR_PAUSE_MS = 1000;
/** Refusals widen the spacing up to this (one request every 2 s) */
const MAX_SPACING_MS = 2000;

/**
 * Batch-resolve journal quality for a list of journal names.
 * Cache-first, then easyScholar (if configured) with OpenAlex fallback. An entry past its TTL is
 * still the journal's last known rank: it is returned as is and refreshed in the background, so
 * only journals never looked up wait for the network. Returns a Map keyed by journal name (lowercase).
 */
export async function batchLookupJournalQuality(
  journalNames: string[],
  config: JournalQualityConfig,
  signal?: AbortSignal,
): Promise<Map<string, JournalQuality>> {
  const unique = [...new Set(journalNames.map(journalQualityKey).filter((n) => n.length > 0))];
  if (unique.length === 0) return new Map();

  // Batch cache read — single query instead of N per-journal queries (was N+1)
  const { fresh, stale } = batchReadCache(unique, config.cacheTtlDays);
  const result = new Map([...fresh, ...stale]);
  const uncached = unique.filter((name) => !result.has(name));

  // The gate bounds the provider's request rate, so this batch's lookups run side by side within it.
  // They take the gate before the stale journals, which are refreshed behind them.
  const lookups = Promise.all(uncached.map(async (name) => [name, await lookupGated(name, config, signal)] as const));
  refreshInBackground([...stale.keys()], config);
  for (const [name, quality] of await lookups) result.set(name, quality);

  if (uncached.length > 0) {
    log.debug(
      { module: "JournalQuality" },
      `Resolved ${uncached.length} journals (cached=${fresh.size}, stale=${stale.size}, ` +
        `easyScholar=${config.easyScholar?.enabled === true ? "on" : "off"})`,
    );
  }
  return result;
}

/** One journal from the providers, within its provider's gate. */
async function lookupGated(name: string, config: JournalQualityConfig, signal?: AbortSignal): Promise<JournalQuality> {
  const esConfig = config.easyScholar;
  const useEasyScholar = esConfig !== undefined && esConfig.enabled;
  const gate = useEasyScholar ? easyScholarGate : openAlexGate;
  await gate.permits.acquire(signal);
  try {
    // An easyScholar lookup takes a start slot per attempt (a retry waits its turn too)
    if (useEasyScholar) return await resolveJournalSerial(name, esConfig.secretKey, config.tierThresholds, signal);
    await nextStart(gate, signal);
    return await resolveOpenAlexOnly(name, config.tierThresholds, signal);
  } finally {
    setTimeout(() => gate.permits.release(), gate.holdMs);
  }
}

/**
 * Wait for the gate's next start slot, reserved before waiting so concurrent lookups line up one
 * spacing apart. A pause that begins meanwhile holds the lookup too: it lines up again behind it.
 */
async function nextStart(gate: ProviderGate, signal?: AbortSignal): Promise<void> {
  for (;;) {
    const startAt = Math.max(Date.now(), gate.nextStartAt, gate.pausedUntil);
    gate.nextStartAt = startAt + gate.spacingMs;
    if (startAt > Date.now()) await sleep(startAt - Date.now(), undefined, { signal });
    if (Date.now() >= gate.pausedUntil) return;
  }
}

/** A refusal for rate: no start for pauseMs, and half the rate from then on (once for the refusals of one burst). */
function slowDown(gate: ProviderGate, pauseMs: number): void {
  const now = Date.now();
  if (now >= gate.pausedUntil) gate.spacingMs = Math.min(MAX_SPACING_MS, gate.spacingMs * 2);
  gate.pausedUntil = Math.max(gate.pausedUntil, now + pauseMs);
}

/** An accepted request wins back a tenth of the spacing, down to the gate's own rate. */
function speedUp(gate: ProviderGate): void {
  gate.spacingMs = Math.max(gate.minSpacingMs, gate.spacingMs * 0.9);
}

/**
 * easyScholar's rank for one journal, each attempt at the gate's next start slot. Its limit is
 * unpublished, so the gate's rate is a guess: a refusal (HTTP 429 or code 40006) pauses the gate for
 * every lookup, by the Retry-After wait or a second, halves its rate (accepted requests win it back),
 * and this lookup retries behind the pause. A guess too high slows the lookups down instead of sending
 * them on to the OpenAlex fallback, whose coarser rank would be cached for the TTL.
 */
async function lookupEasyScholarPaced(
  name: string,
  secretKey: string,
  signal?: AbortSignal,
): Promise<EasyScholarRank | null> {
  return withRetry(
    async () => {
      await nextStart(easyScholarGate, signal);
      try {
        const rank = await lookupEasyScholar(name, secretKey, signal);
        speedUp(easyScholarGate);
        return rank;
      } catch (err) {
        if (err instanceof RateLimitError) {
          const wait = err.details?.["retryAfterMs"];
          slowDown(easyScholarGate, typeof wait === "number" ? wait : EASYSCHOLAR_PAUSE_MS);
        }
        throw err;
      }
    },
    { label: `easyScholar:${name}`, attempts: 3, baseDelayMs: 1000, rateLimitFloorMs: EASYSCHOLAR_PAUSE_MS, signal },
  );
}

// --- Background refresh of stale entries ---

/** Stale journals waiting for a refresh. One refresh runs at a time, so searches keep the other permits. */
const refreshQueue = new Set<string>();
let refreshConfig: JournalQualityConfig | null = null;
let refreshing = false;

function refreshInBackground(names: string[], config: JournalQualityConfig): void {
  for (const name of names) refreshQueue.add(name);
  refreshConfig = config;
  if (refreshing || refreshQueue.size === 0) return;
  refreshing = true;
  void drainRefreshQueue()
    .catch((err: unknown) => log.warn({ module: "JournalQuality" }, `Background refresh stopped: ${String(err)}`))
    .finally(() => {
      refreshing = false;
    });
}

async function drainRefreshQueue(): Promise<void> {
  // A Set visits entries added while it is iterated, so journals queued meanwhile are refreshed too.
  for (const name of refreshQueue) {
    refreshQueue.delete(name);
    if (refreshConfig != null) await lookupGated(name, refreshConfig);
  }
}

// --- Cache read/write ---

/** Batch cache read — single query for all journal names, split by the TTL into fresh and stale entries. */
function batchReadCache(
  journalNames: string[],
  ttlDays: number,
): { fresh: Map<string, JournalQuality>; stale: Map<string, JournalQuality> } {
  const fresh = new Map<string, JournalQuality>();
  const stale = new Map<string, JournalQuality>();
  if (journalNames.length === 0) return { fresh, stale };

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
      isFresh: sql<number>`${journalQualityCache.fetchedAt} > ${cutoff}`,
    })
    .from(journalQualityCache)
    .where(inArray(journalQualityCache.journalName, journalNames))
    .all();

  for (const row of rows) {
    (row.isFresh === 1 ? fresh : stale).set(row.journalName, {
      tier: row.qualityTier,
      impactFactor: row.impactFactor,
      sciQuartile: row.sciQuartile,
      sciUpZone: row.sciUpZone,
      isWarned: row.isWarned === 1,
      source: journalQualitySourceSchema.parse(row.source),
    });
  }
  return { fresh, stale };
}

function writeCache(journalName: string, quality: JournalQuality, rawData: unknown): void {
  db.insert(journalQualityCache)
    .values({
      journalName: journalQualityKey(journalName),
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
  const sciQuartile = rank.sci ?? rank.ssci ?? rank.esci ?? null;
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
    let rank = await lookupEasyScholarPaced(name, secretKey, signal);
    if (rank === null) {
      const normalized = journalGroupKey(name);
      if (normalized.length > 0 && normalized !== name) {
        rank = await lookupEasyScholarPaced(normalized, secretKey, signal);
        if (rank !== null) {
          log.debug({ module: "JournalQuality" }, `easyScholar hit via normalized "${normalized}" for "${name}"`);
        }
      }
    }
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
