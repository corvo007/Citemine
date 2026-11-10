import { rankByCoCitation, type CitingList, type CoCitationPlan } from "@/Lib/OnlineRankScoring";
import { normalizedTitleKey } from "@/Lib/WorkIdentity";
import { annotateProvenance } from "@/Services/Online/SearchDispatch";
import { referenceSources, type ReferenceSource } from "@/Services/Online/ReferenceSources";
import type { ReferenceLookupIds } from "@/Providers/References/Types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

export interface CoCitationPath {
  /** The works on the path, most cited first: candidates already in the pool, or works fetched for it. */
  ranked: NormalizedPaper[];
  /** The works on the path that were not candidates, to add to the pool. */
  added: NormalizedPaper[];
}

const NO_PATH: CoCitationPath = { ranked: [], added: [] };

/**
 * The second ranking path for online candidates: the works the candidates cite most often. The
 * reference sources are tried in the configured order; one source answers for the whole pool, since
 * each names works by its own IDs. A source that fails, or knows too few of the candidates'
 * reference lists, passes to the next.
 */
export async function findCoCitationPath(
  candidates: readonly NormalizedPaper[],
  /** How many works, and from what year, by the search's preference. */
  plan: CoCitationPlan,
  signal?: AbortSignal,
): Promise<CoCitationPath> {
  if (plan.limit === 0) return NO_PATH;
  const ids = candidates.map((p) => ({ doi: p.doi, s2Id: p.s2Id ?? null }));
  for (const source of referenceSources()) {
    try {
      const path = await pathFrom(source, candidates, ids, plan, signal);
      if (path != null) return path;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name === "AbortError") throw error;
      log.warn(
        { module: "Search" },
        `Co-citation path: ${source.name} failed, trying the next source: ${String(error)}`,
      );
    }
  }
  return NO_PATH;
}

/** The path from one source; null when it knows too few of the candidates' reference lists. */
async function pathFrom(
  source: ReferenceSource,
  candidates: readonly NormalizedPaper[],
  ids: ReferenceLookupIds[],
  plan: CoCitationPlan,
  signal?: AbortSignal,
): Promise<CoCitationPath | null> {
  // Each list comes back under the candidate's DOI (its S2 ID when it has none), which gives its year.
  const yearOf = new Map<string, number | null>();
  for (const p of candidates) {
    if (p.doi != null) yearOf.set(p.doi.toLowerCase(), p.year);
    if (p.s2Id != null) yearOf.set(p.s2Id, p.year);
  }
  const references = await source.adapter.referenceIds(ids, source.config, signal);
  const lists: CitingList[] = [...references].map(([key, refs]) => ({ year: yearOf.get(key) ?? null, refs }));
  const citing = lists.filter((list) => list.refs.length > 0).length;
  const path = rankByCoCitation(lists, plan.pool, plan.sinceYear);
  if (path == null) {
    log.info({ module: "Search" }, `Co-citation path: ${source.name} has references for ${citing} candidates only`);
    return null;
  }
  if (path.length === 0) {
    log.info(
      { module: "Search" },
      `Co-citation path (${source.name}): no work cited by a quarter of the ${citing} candidates that could cite it`,
    );
    return NO_PATH;
  }

  const works = await source.adapter.works(
    path.map((entry) => entry.id),
    source.config,
    signal,
  );
  const byKey = new Map<string, NormalizedPaper>();
  for (const p of candidates)
    for (const key of [p.doi?.toLowerCase(), normalizedTitleKey(p.title)]) if (key != null) byKey.set(key, p);
  const ranked: NormalizedPaper[] = [];
  const added: NormalizedPaper[] = [];
  for (const work of works) {
    if (ranked.length === plan.limit) break;
    const candidate = byKey.get(work.doi?.toLowerCase() ?? "") ?? byKey.get(normalizedTitleKey(work.title) ?? "");
    // A work of unknown year is not taken for a recent one.
    const year = candidate?.year ?? work.year;
    if (plan.sinceYear != null && (year == null || year < plan.sinceYear)) continue;
    if (candidate != null) ranked.push(candidate);
    else {
      added.push(work);
      ranked.push(work);
    }
  }
  annotateProvenance(added, source.name);
  const since = plan.sinceYear != null ? ` (${ranked.length} of ${works.length} from ${plan.sinceYear} on)` : "";
  log.info(
    { module: "Search" },
    `Co-citation path (${source.name}) of ${citing} candidates, cited by ${path.map((entry) => `${entry.citedBy}/${entry.of}`).join(" ")}${since}: ${ranked
      .map((w) => w.title.slice(0, 50))
      .join(" | ")}; ${added.length} not yet candidates`,
  );
  return { ranked, added };
}
