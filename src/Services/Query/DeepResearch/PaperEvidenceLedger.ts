import { isDeepStrictEqual } from "node:util";
import type { RetrieveResult } from "@/Types/Library";
import type { DrClinicalTrialEvidence, DrEvidenceItem, DrPaperEvidence } from "@/Types/DeepResearch";
import {
  annotatePaperEvidence,
  dedupeDuplicatePaperWorks,
  harmonizePaperEvidence,
  linkedTrialIdsForPaper,
  normalizeEvidenceDoi,
  normalizeEvidencePmid,
  normalizeEvidenceTitle,
} from "@/Lib/Evidence/EvidenceIdentity";

type EvidenceRegistry = Map<string, DrEvidenceItem>;

/**
 * Paper evidence a DR run has shown, kept resolved as calls add to it. Every search_library / read_paper
 * call must leave each registered chunk exactly as resolving the whole registry plus the call's results
 * would (harmonizePaperEvidence, then trial links): stable sourceUnit, best metadata per paper. Doing
 * that by resolving the whole registry on every call made a run's cost grow with the square of its evidence.
 *
 * Records can join one identity group only through a shared paperId, DOI, PMID or normalized title, so
 * the resolver's result for one connected cluster of records depends on that cluster alone, with record
 * order kept. A call re-resolves only the clusters its results touch (median 4% of the registry), plus
 * clusters whose sourceUnit would collide with theirs (the one cross-cluster step). After each call the
 * re-resolved clusters are checked to be a fixed point; one that is not is resolved again on the next
 * call, as the full pass would. A record without a paperId falls back to resolving the whole registry,
 * since the resolver's last-resort unit names a list position.
 */
class PaperEvidenceLedger {
  /** Registry ids of paper chunks in registry order: a record's position is its index in the full pass. */
  private ids: string[] = [];
  private positionById = new Map<string, number>();
  /** The result each position held when this ledger last resolved or registered it. */
  private results: RetrieveResult[] = [];
  private keys: string[][] = [];
  private positionsByKey = new Map<string, Set<number>>();
  /** Positions to resolve again: changed elsewhere, newly registered, or not yet a fixed point. */
  private dirty = new Set<number>();
  private unanchored = 0;
  private trials: DrClinicalTrialEvidence[] = [];

  constructor(private readonly registry: EvidenceRegistry) {}

  /** Resolve `incoming` against the registry, update registered chunks, register the returned chunks. */
  register(incoming: RetrieveResult[], trials: DrClinicalTrialEvidence[]): RetrieveResult[] {
    this.sync();
    const incomingKeys = incoming.flatMap(identityKeys);
    const seeds = [...this.dirty];
    for (const result of incoming) {
      const position = this.positionById.get(result.objectId);
      if (position != null) seeds.push(position);
    }
    const wholeRegistry = this.unanchored > 0 || incoming.some((result) => result.paperId.trim().length === 0);
    let region = wholeRegistry ? this.ids.map((_, position) => position) : this.closure(seeds, incomingKeys);
    let combined = this.resolve(region, incoming, trials);
    for (let colliding = this.unitCollisions(combined, region); colliding.length > 0; ) {
      region = this.closure([...region, ...colliding], incomingKeys);
      combined = this.resolve(region, incoming, trials);
      colliding = this.unitCollisions(combined, region);
    }

    region.forEach((position, index) => this.write(position, at(combined, index)));
    if (!sameTrials(this.trials, trials)) {
      const resolved = new Set(region);
      for (let position = 0; position < this.ids.length; position++) {
        if (resolved.has(position)) continue;
        const result = at(this.results, position);
        const linkedNctIds = linkedTrialIdsForPaper(result, trials);
        if (!isDeepStrictEqual(linkedNctIds, result.linkedNctIds)) this.write(position, { ...result, linkedNctIds });
      }
      this.trials = [...trials];
    }

    const chunks = dedupeDuplicatePaperWorks(combined.slice(region.length));
    const touched = new Set(region);
    for (const chunk of chunks) {
      this.registry.set(chunk.objectId, { kind: "paper_chunk", canonicalId: chunk.objectId, result: chunk });
      const position = this.positionById.get(chunk.objectId) ?? this.append(chunk.objectId);
      this.place(position, chunk);
      touched.add(position);
    }
    this.settle(
      [...touched].sort((left, right) => left - right),
      trials,
    );
    return chunks;
  }

  /** Mirror the registry's paper chunks; anything this ledger did not write is resolved again. */
  private sync(): void {
    let position = 0;
    for (const [id, item] of this.registry) {
      if (item.kind !== "paper_chunk") continue;
      if (position === this.ids.length) this.append(id);
      else if (this.ids[position] !== id) return this.reset();
      if (this.results[position] !== item.result) {
        this.place(position, item.result);
        this.dirty.add(position);
      }
      position++;
    }
    if (position !== this.ids.length) this.reset();
  }

  /** The registry's paper chunks changed order or were removed: start over and resolve them all. */
  private reset(): void {
    this.ids = [];
    this.positionById.clear();
    this.results = [];
    this.keys = [];
    this.positionsByKey.clear();
    this.dirty.clear();
    this.unanchored = 0;
    this.trials = [];
    this.sync();
  }

  private append(id: string): number {
    const position = this.ids.length;
    this.ids.push(id);
    this.positionById.set(id, position);
    this.keys.push([]);
    return position;
  }

  /** Record a position's result and re-index the keys it can be joined through. */
  private place(position: number, result: RetrieveResult): void {
    const previous = this.results[position];
    if (previous != null && previous.paperId.trim().length === 0) this.unanchored--;
    if (result.paperId.trim().length === 0) this.unanchored++;
    for (const key of this.keys[position] ?? []) this.positionsByKey.get(key)?.delete(position);
    // The resolver keeps a group's unit from its first member's trimmed sourceUnit.
    const unit = result.sourceUnit?.trim();
    const keys = [...identityKeys(result), ...(unit != null && unit.length > 0 ? [`unit:${unit}`] : [])];
    for (const key of keys) {
      const positions = this.positionsByKey.get(key) ?? new Set<number>();
      positions.add(position);
      this.positionsByKey.set(key, positions);
    }
    this.keys[position] = keys;
    this.results[position] = result;
  }

  private write(position: number, result: RetrieveResult): void {
    const id = at(this.ids, position);
    const item = this.registry.get(id);
    if (item?.kind !== "paper_chunk") throw new Error(`Registered paper evidence ${id} is missing`);
    const updated: DrPaperEvidence = { ...item, result };
    this.registry.set(id, updated);
    this.place(position, result);
  }

  /** Positions connected to the seeds through paperId, DOI, PMID or title, in registry order. */
  private closure(seeds: number[], seedKeys: string[]): number[] {
    const region = new Set<number>();
    const pending = [...seedKeys];
    const visit = (position: number): void => {
      if (region.has(position)) return;
      region.add(position);
      pending.push(...at(this.keys, position).filter((key) => !key.startsWith("unit:")));
    };
    seeds.forEach(visit);
    const seen = new Set<string>();
    for (let key = pending.pop(); key != null; key = pending.pop()) {
      if (seen.has(key)) continue;
      seen.add(key);
      for (const position of this.positionsByKey.get(key) ?? []) visit(position);
    }
    return [...region].sort((left, right) => left - right);
  }

  private resolve(region: number[], incoming: RetrieveResult[], trials: DrClinicalTrialEvidence[]): RetrieveResult[] {
    const existing = region.map((position) => at(this.results, position));
    return annotatePaperEvidence(harmonizePaperEvidence([...existing, ...incoming]), trials);
  }

  /** Positions outside the region holding a sourceUnit that a resolved unit was, or was derived from by
   *  a collision suffix: the full pass would have suffixed both. */
  private unitCollisions(resolved: RetrieveResult[], region: number[]): number[] {
    const inside = new Set(region);
    const colliding = new Set<number>();
    for (const result of resolved) {
      const unit = result.sourceUnit?.trim();
      if (unit == null || unit.length === 0) continue;
      const candidates = [unit];
      for (let suffix = unit.indexOf(":variant:"); suffix >= 0; suffix = unit.indexOf(":variant:", suffix + 1)) {
        candidates.push(unit.slice(0, suffix));
      }
      for (const candidate of candidates) {
        for (const position of this.positionsByKey.get(`unit:${candidate}`) ?? []) {
          if (!inside.has(position)) colliding.add(position);
        }
      }
    }
    return [...colliding];
  }

  /** The next full pass would leave these clusters unchanged only if resolving them again is a no-op. */
  private settle(region: number[], trials: DrClinicalTrialEvidence[]): void {
    const current = region.map((position) => at(this.results, position));
    const again = this.resolve(region, [], trials);
    const fixed =
      again.every((result, index) => isDeepStrictEqual(result, current[index])) &&
      this.unitCollisions(again, region).length === 0;
    this.dirty = fixed ? new Set() : new Set(region);
  }
}

function identityKeys(result: RetrieveResult): string[] {
  const keys: string[] = [];
  if (result.paperId.trim().length > 0) keys.push(`id:${result.paperId}`);
  const doi = normalizeEvidenceDoi(result.doi);
  if (doi != null) keys.push(`doi:${doi}`);
  const pmid = normalizeEvidencePmid(result.pmid);
  if (pmid != null) keys.push(`pmid:${pmid}`);
  const title = normalizeEvidenceTitle(result.paperTitle);
  if (title != null) keys.push(`title:${title}`);
  return keys;
}

function sameTrials(left: DrClinicalTrialEvidence[], right: DrClinicalTrialEvidence[]): boolean {
  return left.length === right.length && left.every((trial, index) => trial === right[index]);
}

function at<T>(items: T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Paper evidence ledger has no entry at ${index}`);
  return item;
}

const ledgers = new WeakMap<EvidenceRegistry, PaperEvidenceLedger>();

/** search_library / read_paper: resolve the call's chunks against everything the run has shown, keep the
 *  registered chunks consistent with them, register and return every distinct incoming chunk. */
export function registerPaperEvidence(
  registry: EvidenceRegistry | undefined,
  incoming: RetrieveResult[],
  trials: DrClinicalTrialEvidence[],
): RetrieveResult[] {
  if (registry == null) {
    return dedupeDuplicatePaperWorks(annotatePaperEvidence(harmonizePaperEvidence(incoming), trials));
  }
  const ledger = ledgers.get(registry) ?? new PaperEvidenceLedger(registry);
  ledgers.set(registry, ledger);
  return ledger.register(incoming, trials);
}

/** A trial snapshot was added: registered chunks that cite it as a study publication gain its studyUnit. */
export function refreshPaperEvidence(registry: EvidenceRegistry | undefined, trials: DrClinicalTrialEvidence[]): void {
  registerPaperEvidence(registry, [], trials);
}
