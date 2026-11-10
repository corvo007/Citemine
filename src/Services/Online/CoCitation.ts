import { rankByCoCitation } from "@/Lib/OnlineRankScoring";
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
  /** At most this many works on the path (by the search's preference). */
  limit: number,
  signal?: AbortSignal,
): Promise<CoCitationPath> {
  if (limit === 0) return NO_PATH;
  const ids = candidates.map((p) => ({ doi: p.doi, s2Id: p.s2Id ?? null }));
  for (const source of referenceSources()) {
    try {
      const path = await pathFrom(source, candidates, ids, limit, signal);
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
  limit: number,
  signal?: AbortSignal,
): Promise<CoCitationPath | null> {
  const references = [...(await source.adapter.referenceIds(ids, source.config, signal)).values()];
  const citing = references.filter((refs) => refs.length > 0).length;
  const path = rankByCoCitation(references, limit);
  if (path == null) {
    log.info({ module: "Search" }, `Co-citation path: ${source.name} has references for ${citing} candidates only`);
    return null;
  }
  if (path.length === 0) {
    log.info(
      { module: "Search" },
      `Co-citation path (${source.name}): no work cited by a quarter of ${citing} candidates`,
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
    const candidate = byKey.get(work.doi?.toLowerCase() ?? "") ?? byKey.get(normalizedTitleKey(work.title) ?? "");
    if (candidate != null) ranked.push(candidate);
    else {
      added.push(work);
      ranked.push(work);
    }
  }
  annotateProvenance(added, source.name);
  log.info(
    { module: "Search" },
    `Co-citation path (${source.name}), cited by ${path.map((entry) => entry.citedBy).join("/")} of ${citing} candidates: ${works
      .map((w) => w.title.slice(0, 50))
      .join(" | ")}; ${added.length} not yet candidates`,
  );
  return { ranked, added };
}
