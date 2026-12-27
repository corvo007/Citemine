/**
 * Adaptive source scoring with Exponential Moving Average (EMA).
 *
 * Tracks per-provider success rate and latency. Recent results have higher
 * weight (α = 0.15), so temporary blips don't permanently ruin a source's
 * score, and scores naturally recover when a source starts working again.
 *
 * Design choices:
 *  - In-memory only (ephemeral across daemon restarts). Persistence adds
 *    complexity for marginal value — a fresh daemon cold-starts within
 *    2-3 papers as EMA converges quickly.
 *  - Separate from ServiceHealth (which handles auth-level outages with
 *    hard block). This module handles soft performance signals.
 *  - Thread-safe by Node.js single-thread guarantee (no mutex needed).
 *
 * Inspired by scansci-pdf's scoring.py but adapted for our provider model.
 */

/** EMA decay factor: higher = more weight on most recent result. 0.15 chosen
 *  for fast convergence (~7 samples to reflect current state). */
const ALPHA = 0.15;

/** Initial score for unknown providers (neutral). */
const DEFAULT_SUCCESS_EMA = 0.5;

/** Initial latency assumption (5s) — pessimistic enough that real data quickly dominates. */
const DEFAULT_LATENCY_EMA = 5000;

interface SourceStats {
  successEma: number;
  latencyEma: number;
  attempts: number;
  lastUpdate: number;
}

const scores = new Map<string, SourceStats>();
const scoreGenerations = new Map<string, number>();

export function getSourceScoreGeneration(provider: string): number {
  return scoreGenerations.get(provider) ?? 0;
}

/**
 * Record a provider resolution attempt result.
 * Call after every resolve attempt (success or failure). Ignores writes from a retired plugin generation.
 */
export function recordSourceResult(
  provider: string,
  success: boolean,
  latencyMs: number,
  expectedGeneration?: number,
): void {
  if (expectedGeneration != null && expectedGeneration !== getSourceScoreGeneration(provider)) {
    return;
  }
  const existing = scores.get(provider);
  const now = Date.now();

  if (existing == null) {
    scores.set(provider, {
      successEma: ALPHA * (success ? 1 : 0) + (1 - ALPHA) * DEFAULT_SUCCESS_EMA,
      latencyEma:
        success && latencyMs > 0 ? ALPHA * latencyMs + (1 - ALPHA) * DEFAULT_LATENCY_EMA : DEFAULT_LATENCY_EMA,
      attempts: 1,
      lastUpdate: now,
    });
    return;
  }

  existing.successEma = ALPHA * (success ? 1 : 0) + (1 - ALPHA) * existing.successEma;
  if (success && latencyMs > 0) {
    existing.latencyEma = ALPHA * latencyMs + (1 - ALPHA) * existing.latencyEma;
  }
  existing.attempts++;
  existing.lastUpdate = now;
}

/**
 * Get composite score for a provider (higher = better).
 * Score = success_ema (weighted heavily) minus latency penalty.
 * Range roughly -1 to +1 for normal operation.
 */
export function getSourceScore(provider: string): number {
  const stats = scores.get(provider);
  if (stats == null) return 0; // neutral — no data yet
  // success_ema dominates (0-1), latency is a small tiebreaker (0-0.5 penalty range)
  return stats.successEma - stats.latencyEma / 20_000;
}

/**
 * Sort provider configs by adaptive score (best first).
 * Providers with no history retain their original relative order.
 */
export function sortProvidersByScore<T extends { provider: string }>(providers: T[]): T[] {
  // Stable sort: providers with scores are sorted among themselves;
  // providers without scores keep their config-defined order.
  const hasScore = providers.filter((p) => scores.has(p.provider));
  const noScore = providers.filter((p) => !scores.has(p.provider));

  hasScore.sort((a, b) => getSourceScore(b.provider) - getSourceScore(a.provider));

  // Interleave: scored providers go first (they have data), then unknowns
  return [...hasScore, ...noScore];
}

/**
 * Get all scores for diagnostics / health-check endpoint.
 */
export function getAllSourceScores(): Record<
  string,
  {
    successRate: number;
    avgLatencyMs: number;
    attempts: number;
    score: number;
  }
> {
  const result: Record<
    string,
    {
      successRate: number;
      avgLatencyMs: number;
      attempts: number;
      score: number;
    }
  > = {};
  for (const [provider, stats] of scores) {
    result[provider] = {
      successRate: Math.round(stats.successEma * 100),
      avgLatencyMs: Math.round(stats.latencyEma),
      attempts: stats.attempts,
      score: Math.round(getSourceScore(provider) * 1000) / 1000,
    };
  }
  return result;
}

/** Clear cached EMA score for a single provider (and any sub-keys such as `provider:mirror`) on plugin reload. */
export function clearSourceScore(provider: string): void {
  scoreGenerations.set(provider, getSourceScoreGeneration(provider) + 1);
  scores.delete(provider);
  const prefix = `${provider}:`;
  for (const key of scores.keys()) {
    if (key.startsWith(prefix)) {
      scoreGenerations.set(key, getSourceScoreGeneration(key) + 1);
      scores.delete(key);
    }
  }
}

/** Reset all scores (useful for testing or settings reset). */
export function resetSourceScores(): void {
  scores.clear();
}
