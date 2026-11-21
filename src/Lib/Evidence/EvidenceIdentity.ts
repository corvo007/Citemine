import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import type { RetrieveResult } from "@/Types/Library";
import type { DrClinicalTrialEvidence } from "@/Types/DeepResearch";
import type { ClinicalTrialDetail, TrialLinkedPublication } from "@/Types/Domain";
import { isMissingMetadataString } from "@/Lib/Paper/WorkIdentity";

// A DR run re-resolves its registered evidence on every search_library / read_paper call, so the same
// titles and DOIs are normalized again each time; the NFKC and regex passes were most of that cost. Each
// distinct string is normalized once. A table is dropped when it outgrows any one run's distinct strings.
const NORMALIZATION_CACHE_LIMIT = 10_000;
const normalizedDois = new Map<string, string | null>();
const normalizedTitles = new Map<string, string | null>();

function cachedNormalization(
  cache: Map<string, string | null>,
  value: string,
  normalize: (value: string) => string | null,
): string | null {
  const cached = cache.get(value);
  if (cached !== undefined) return cached;
  const normalized = normalize(value);
  if (cache.size >= NORMALIZATION_CACHE_LIMIT) cache.clear();
  cache.set(value, normalized);
  return normalized;
}

export function normalizeEvidenceDoi(value: string | null | undefined): string | null {
  if (value == null) return null;
  return cachedNormalization(normalizedDois, value, (doi) => {
    const normalized = doi
      .trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, "")
      .replace(/^doi:\s*/iu, "")
      .replace(/[.,;\s]+$/u, "")
      .toLowerCase();
    return normalized.length > 0 ? normalized : null;
  });
}

export function normalizeEvidencePmid(value: string | null | undefined): string | null {
  if (value == null) return null;
  const normalized = value
    .trim()
    .replace(/^pmid:\s*/iu, "")
    .replace(/\s+/gu, "");
  return normalized.length > 0 ? normalized : null;
}

export function normalizeEvidenceTitle(value: string | null | undefined): string | null {
  if (value == null) return null;
  return cachedNormalization(normalizedTitles, value, (title) => {
    const normalized = title
      .normalize("NFKC")
      .toLowerCase()
      .replace(/<[^>]+>/gu, " ")
      .replace(/&(?:amp|quot|apos|lt|gt|nbsp);/giu, " ")
      .replace(/[^\p{L}\p{N}]/gu, "");
    return normalized.length >= 10 && normalized !== "untitled" ? normalized : null;
  });
}

function normalizeIdentityToken(value: string | null | undefined): string | null {
  if (value == null) return null;
  const normalized = value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return normalized.length >= 3 ? normalized : null;
}

function normalizeFirstAuthor(authors: string[]): string | null {
  const raw = authors.find((author) => !isMissingMetadataString(author));
  if (raw == null) return null;
  const commaSurname = raw.split(",", 1)[0]?.trim();
  if (raw.includes(",") && commaSurname != null) return normalizeIdentityToken(commaSurname);
  const tokens = raw.trim().split(/\s+/u).filter(Boolean);
  const first = tokens[0];
  const last = tokens.at(-1);
  if (first == null || last == null) return null;
  const surname = /^[A-Z.\-]{1,5}$/u.test(last) && tokens.length > 1 ? first : last;
  return normalizeIdentityToken(surname);
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

/** Stable aliases for display and diagnostics. Grouping uses resolvePaperIdentities(), where
 * title is deliberately weaker than DOI/PMID and cannot bridge conflicting strong identities. */
export function paperIdentityAliases(
  paper: Pick<RetrieveResult, "paperId" | "paperTitle" | "doi" | "pmid" | "authors" | "year">,
): string[] {
  const aliases = new Set<string>();
  if (paper.paperId.trim().length > 0) aliases.add(`paper:id:${paper.paperId}`);
  const doi = normalizeEvidenceDoi(paper.doi);
  if (doi != null) aliases.add(`paper:doi:${doi}`);
  const pmid = normalizeEvidencePmid(paper.pmid);
  if (pmid != null) aliases.add(`paper:pmid:${pmid}`);
  const title = normalizeEvidenceTitle(paper.paperTitle);
  if (title != null) {
    aliases.add(
      `paper:title:${shortHash(`${title}:${paper.year > 0 ? paper.year : "nd"}:${normalizeFirstAuthor(paper.authors) ?? "na"}`)}`,
    );
  }
  return [...aliases];
}

/** Single-record fallback. Multi-record callers must use resolvePaperIdentities() so every duplicate
 * work in the resolved component receives the same sourceUnit. */
export function paperSourceUnit(
  paper: Pick<RetrieveResult, "paperId" | "paperTitle" | "doi" | "pmid" | "authors" | "year">,
): string {
  const aliases = paperIdentityAliases(paper);
  return (
    aliases.find((alias) => alias.startsWith("paper:doi:")) ??
    aliases.find((alias) => alias.startsWith("paper:pmid:")) ??
    aliases.find((alias) => alias.startsWith("paper:title:")) ??
    aliases[0] ??
    "paper:unidentified"
  );
}

function metadataCompleteness(paper: RetrieveResult): number {
  const authors = paper.authors.filter((author) => !isMissingMetadataString(author));
  const journal = isMissingMetadataString(paper.journal) ? "" : paper.journal.trim();
  return (
    (normalizeEvidenceDoi(paper.doi) != null ? 8 : 0) +
    (normalizeEvidencePmid(paper.pmid) != null ? 8 : 0) +
    (normalizeEvidenceTitle(paper.paperTitle) != null ? 4 : 0) +
    (authors.length > 0 ? 3 : 0) +
    (journal.length > 0 ? 3 : 0) +
    (paper.year > 0 ? 2 : 0) +
    (paper.fullTextAvailable ? 2 : 0) +
    (paper.chunkType !== "abstract" ? 1 : 0)
  );
}

interface IdentityComponent {
  dois: Set<string>;
  pmids: Set<string>;
  years: Set<number>;
  authors: Set<string>;
  titles: Set<string>;
  paperIds: Set<string>;
  indices: Set<number>;
}

export interface ResolvedPaperIdentities {
  groups: number[];
  sourceUnits: string[];
}

function setsOverlap(left: Set<string>, right: Set<string>): boolean {
  for (const value of left) if (right.has(value)) return true;
  return false;
}

function yearsCompatible(left: Set<number>, right: Set<number>): boolean {
  if (left.size === 0 || right.size === 0) return true;
  for (const a of left) for (const b of right) if (Math.abs(a - b) <= 1) return true;
  return false;
}

function weakComponentsCompatible(left: IdentityComponent, right: IdentityComponent): boolean {
  if (left.dois.size > 0 && right.dois.size > 0 && !setsOverlap(left.dois, right.dois)) return false;
  if (left.pmids.size > 0 && right.pmids.size > 0 && !setsOverlap(left.pmids, right.pmids)) return false;
  if (!yearsCompatible(left.years, right.years)) return false;
  if (left.authors.size > 0 && right.authors.size > 0 && !setsOverlap(left.authors, right.authors)) return false;
  return true;
}

/** Resolve bibliographic components once. Strong IDs union unconditionally. Exact title is a weak
 * fallback and may attach an incomplete record, but it cannot bridge components with conflicting
 * DOI, PMID, year, or first-author evidence. */
export function resolvePaperIdentities(results: RetrieveResult[]): ResolvedPaperIdentities {
  const parent = results.map((_, index) => index);
  const components: IdentityComponent[] = results.map((paper, index) => ({
    dois: new Set([normalizeEvidenceDoi(paper.doi)].filter((value): value is string => value != null)),
    pmids: new Set([normalizeEvidencePmid(paper.pmid)].filter((value): value is string => value != null)),
    years: new Set(paper.year > 0 ? [paper.year] : []),
    authors: new Set([normalizeFirstAuthor(paper.authors)].filter((value): value is string => value != null)),
    titles: new Set([normalizeEvidenceTitle(paper.paperTitle)].filter((value): value is string => value != null)),
    paperIds: new Set(paper.paperId.trim().length > 0 ? [paper.paperId] : []),
    indices: new Set([index]),
  }));

  const find = (index: number): number => {
    let current = index;
    while (true) {
      const next = parent[current];
      assert(next != null, `Missing identity parent for index ${current}`);
      if (next === current) return current;
      const grandparent = parent[next];
      assert(grandparent != null, `Missing identity parent for index ${next}`);
      parent[current] = grandparent;
      current = grandparent;
    }
  };
  const mergeSets = <T>(target: Set<T>, source: Set<T>): void => {
    for (const value of source) target.add(value);
  };
  const union = (left: number, right: number): number => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot === rightRoot) return leftRoot;
    const root = Math.min(leftRoot, rightRoot);
    const child = root === leftRoot ? rightRoot : leftRoot;
    parent[child] = root;
    const target = components[root];
    const source = components[child];
    assert(target != null && source != null, "Identity union requires both components");
    mergeSets(target.dois, source.dois);
    mergeSets(target.pmids, source.pmids);
    mergeSets(target.years, source.years);
    mergeSets(target.authors, source.authors);
    mergeSets(target.titles, source.titles);
    mergeSets(target.paperIds, source.paperIds);
    mergeSets(target.indices, source.indices);
    return root;
  };

  const strongOwner = new Map<string, number>();
  results.forEach((paper, index) => {
    const strongAliases = [
      paper.paperId.trim().length > 0 ? `id:${paper.paperId}` : null,
      normalizeEvidenceDoi(paper.doi) != null ? `doi:${normalizeEvidenceDoi(paper.doi)}` : null,
      normalizeEvidencePmid(paper.pmid) != null ? `pmid:${normalizeEvidencePmid(paper.pmid)}` : null,
    ].filter((value): value is string => value != null);
    for (const alias of strongAliases) {
      const owner = strongOwner.get(alias);
      if (owner == null) strongOwner.set(alias, index);
      else union(index, owner);
    }
  });

  const titleBuckets = new Map<string, number[]>();
  results.forEach((paper, index) => {
    const title = normalizeEvidenceTitle(paper.paperTitle);
    if (title == null) return;
    const bucket = titleBuckets.get(title) ?? [];
    bucket.push(index);
    titleBuckets.set(title, bucket);
  });
  for (const indices of titleBuckets.values()) {
    const roots = [...new Set(indices.map(find))];
    for (let i = 0; i < roots.length; i++) {
      for (let j = i + 1; j < roots.length; j++) {
        const leftIndex = roots[i];
        const rightIndex = roots[j];
        assert(leftIndex != null && rightIndex != null, "Missing title bucket root");
        const leftRoot = find(leftIndex);
        const rightRoot = find(rightIndex);
        if (leftRoot === rightRoot) continue;
        const left = components[leftRoot];
        const right = components[rightRoot];
        assert(left != null && right != null, "Missing title bucket component");
        if (weakComponentsCompatible(left, right)) {
          const merged = union(leftRoot, rightRoot);
          roots[i] = merged;
          roots[j] = merged;
        }
      }
    }
  }

  const groups = results.map((_, index) => find(index));
  const unitByRoot = new Map<number, string>();
  for (const root of new Set(groups)) {
    const component = components[root];
    assert(component != null, "Missing resolved identity component");
    const stickyUnit = [...component.indices]
      .sort((left, right) => left - right)
      .map((index) => {
        const paper = results[index];
        assert(paper != null, "Identity component references missing evidence");
        return paper.sourceUnit?.trim();
      })
      .find((unit): unit is string => unit != null && unit.length > 0);
    if (stickyUnit != null) {
      unitByRoot.set(root, stickyUnit);
      continue;
    }
    if (component.dois.size === 1) {
      unitByRoot.set(root, `paper:doi:${[...component.dois][0]}`);
      continue;
    }
    if (component.pmids.size === 1) {
      unitByRoot.set(root, `paper:pmid:${[...component.pmids][0]}`);
      continue;
    }
    const title = [...component.titles].sort(
      (left, right) => right.length - left.length || left.localeCompare(right),
    )[0];
    if (title != null) {
      const year = [...component.years].sort((left, right) => left - right)[0] ?? "nd";
      const author = [...component.authors].sort()[0] ?? "na";
      unitByRoot.set(root, `paper:title:${shortHash(`${title}:${year}:${author}`)}`);
      continue;
    }
    const paperId = [...component.paperIds].sort()[0];
    unitByRoot.set(root, paperId != null ? `paper:id:${paperId}` : `paper:group:${root}`);
  }
  const rootsByUnit = new Map<string, number[]>();
  for (const [root, unit] of unitByRoot) {
    const roots = rootsByUnit.get(unit) ?? [];
    roots.push(root);
    rootsByUnit.set(unit, roots);
  }
  for (const [unit, roots] of rootsByUnit) {
    if (roots.length < 2) continue;
    for (const root of roots) {
      const component = components[root];
      assert(component != null, "Missing colliding identity component");
      const discriminator = [
        ...[...component.dois].map((value) => `doi:${value}`),
        ...[...component.pmids].map((value) => `pmid:${value}`),
        ...[...component.paperIds].map((value) => `id:${value}`),
      ]
        .sort()
        .join("|");
      unitByRoot.set(root, `${unit}:variant:${shortHash(discriminator || String(root))}`);
    }
  }
  const sourceUnits = groups.map((root) => {
    const unit = unitByRoot.get(root);
    assert(unit != null, "Resolved identity has no source unit");
    return unit;
  });
  return { groups, sourceUnits };
}

/** Merge only bibliographic fields within a resolved component. Chunk content, objectId, paperId,
 * page, source, and retrieval score remain attached to the evidence object that produced them. */
export function harmonizePaperEvidence(results: RetrieveResult[]): RetrieveResult[] {
  if (results.length === 0) return results;
  const resolved = resolvePaperIdentities(results);
  const indicesByRoot = new Map<number, number[]>();
  resolved.groups.forEach((root, index) => {
    const indices = indicesByRoot.get(root) ?? [];
    indices.push(index);
    indicesByRoot.set(root, indices);
  });

  const metadataByRoot = new Map<number, Partial<RetrieveResult>>();
  for (const [root, indices] of indicesByRoot) {
    // Completeness is computed once per record, not once per comparison.
    const candidates = indices
      .map((index) => {
        const paper = results[index];
        assert(paper != null, "Identity group references missing evidence");
        return { paper, completeness: metadataCompleteness(paper) };
      })
      .sort(
        (left, right) =>
          right.completeness - left.completeness ||
          Number(right.paper.fullTextAvailable) - Number(left.paper.fullTextAvailable) ||
          right.paper.score - left.paper.score,
      )
      .map(({ paper }) => paper);
    const firstWith = <T>(pick: (paper: RetrieveResult) => T | null | undefined): T | undefined => {
      for (const paper of candidates) {
        const value = pick(paper);
        if (value != null) return value;
      }
      return undefined;
    };
    const fallback = candidates[0];
    assert(fallback != null, "Identity group must contain evidence");
    metadataByRoot.set(root, {
      paperTitle:
        firstWith((paper) => (normalizeEvidenceTitle(paper.paperTitle) != null ? paper.paperTitle : null)) ??
        fallback.paperTitle,
      authors:
        firstWith((paper) =>
          paper.authors.some((author) => !isMissingMetadataString(author))
            ? paper.authors.filter((author) => !isMissingMetadataString(author))
            : null,
        ) ?? fallback.authors,
      journal:
        firstWith((paper) => (!isMissingMetadataString(paper.journal) ? paper.journal : null)) ?? fallback.journal,
      year: firstWith((paper) => (paper.year > 0 ? paper.year : null)) ?? fallback.year,
      doi: firstWith((paper) => (normalizeEvidenceDoi(paper.doi) != null ? paper.doi : null)) ?? fallback.doi,
      pmid: firstWith((paper) => (normalizeEvidencePmid(paper.pmid) != null ? paper.pmid : null)) ?? fallback.pmid,
      impactFactor: firstWith((paper) => paper.impactFactor) ?? fallback.impactFactor,
      quartile: firstWith((paper) => paper.quartile) ?? fallback.quartile,
    });
  }

  return results.map((paper, index) => {
    const root = resolved.groups[index];
    assert(root != null, "Evidence has no resolved identity group");
    return {
      ...paper,
      ...metadataByRoot.get(root),
      sourceUnit: resolved.sourceUnits[index],
    };
  });
}

/** Keep at most `max` chunks per paper, in the given order, then cut to `topK`. Spreads a result page
 * across distinct papers so one well-matched paper cannot fill it. */
export function limitChunksPerPaper(results: RetrieveResult[], max: number, topK: number): RetrieveResult[] {
  const seen = new Map<string, number>();
  const output: RetrieveResult[] = [];
  for (const result of results) {
    const count = seen.get(result.paperId) ?? 0;
    if (count >= max) continue;
    seen.set(result.paperId, count + 1);
    output.push(result);
    if (output.length >= topK) break;
  }
  return output;
}

/** Remove only exact duplicate chunks. Distinct content from duplicate work records is preserved,
 * so a metadata-rich abstract record cannot erase the full text held by another work row. */
export function dedupeDuplicatePaperWorks(results: RetrieveResult[]): RetrieveResult[] {
  if (results.length < 2) return harmonizePaperEvidence(results);
  const harmonized = harmonizePaperEvidence(results);
  const output: RetrieveResult[] = [];
  const outputIndexByContent = new Map<string, number>();
  for (const paper of harmonized) {
    const normalizedContent = paper.content.trim().replace(/\s+/gu, " ");
    const contentIdentity = normalizedContent.length > 0 ? shortHash(normalizedContent) : paper.objectId;
    const key = `${paper.sourceUnit ?? paperSourceUnit(paper)}:${contentIdentity}`;
    const existingIndex = outputIndexByContent.get(key);
    if (existingIndex == null) {
      outputIndexByContent.set(key, output.length);
      output.push(paper);
      continue;
    }
    const existing = output[existingIndex];
    assert(existing != null, "Duplicate evidence index is out of bounds");
    const existingScore = metadataCompleteness(existing) * 100 + existing.score;
    const candidateScore = metadataCompleteness(paper) * 100 + paper.score;
    if (candidateScore > existingScore) output[existingIndex] = paper;
  }
  return output;
}

/** CT.gov reference lists contain both study publications and background literature. A linked
 * publication contributes to studyUnit only when it is not BACKGROUND and the citation identifies
 * the trial by NCT/acronym. RESULT without an acronym is retained as the conservative fallback;
 * DERIVED is common for both primary and secondary trial reports and therefore cannot be excluded. */
export function isStudyLinkedPublication(
  publication: TrialLinkedPublication,
  trial: Pick<ClinicalTrialDetail, "nctId" | "acronym" | "title" | "officialTitle">,
): boolean {
  const type = publication.type?.trim().toUpperCase() ?? "";
  const citation = normalizeIdentityToken(publication.citation);
  const nct = normalizeIdentityToken(trial.nctId);
  const namedMarkers = new Set<string>();
  const acronym = normalizeIdentityToken(trial.acronym);
  if (acronym != null) namedMarkers.add(acronym);
  for (const title of [trial.title, trial.officialTitle]) {
    if (title == null) continue;
    for (const match of title.matchAll(/\b([A-Z][A-Z0-9-]{3,})\s+Trial\b/gu)) {
      const marker = normalizeIdentityToken(match[1]);
      if (marker != null) namedMarkers.add(marker);
    }
  }
  const identifiesTrial =
    citation != null &&
    ((nct != null && citation.includes(nct)) || [...namedMarkers].some((marker) => citation.includes(marker)));
  const protocolSignal =
    /(?:study protocol|trial protocol|protocol for|protocol of|design and rationale|rationale and design)/iu.test(
      publication.citation,
    );
  const crossStudySynthesis = /(?:systematic review|meta-analysis|network meta-analysis|pooled analysis)/iu.test(
    publication.citation,
  );
  if (crossStudySynthesis) return false;
  if (type === "BACKGROUND") return identifiesTrial && protocolSignal;
  if (identifiesTrial) return true;
  if (namedMarkers.size === 0 && type === "RESULT") return true;
  return namedMarkers.size === 0 && protocolSignal;
}

interface StudyPublicationIndex {
  dois: Set<string>;
  pmids: Set<string>;
  citationTitles: string[];
  /** Normalized paper title → whether a study citation contains it. */
  titleHits: Map<string, boolean>;
}

// A trial snapshot is frozen for the run, so its study publications are filtered and normalized once,
// not once per evidence chunk on every search_library / read_paper call (10-31 run: ~25k checks a call).
const studyPublicationIndexes = new WeakMap<ClinicalTrialDetail, StudyPublicationIndex>();

function studyPublicationIndex(snapshot: ClinicalTrialDetail): StudyPublicationIndex {
  const cached = studyPublicationIndexes.get(snapshot);
  if (cached != null) return cached;
  const index: StudyPublicationIndex = { dois: new Set(), pmids: new Set(), citationTitles: [], titleHits: new Map() };
  for (const publication of snapshot.linkedPublications ?? []) {
    if (!isStudyLinkedPublication(publication, snapshot)) continue;
    const doi = normalizeEvidenceDoi(publication.doi);
    if (doi != null) index.dois.add(doi);
    const pmid = normalizeEvidencePmid(publication.pmid);
    if (pmid != null) index.pmids.add(pmid);
    const citation = normalizeEvidenceTitle(publication.citation);
    if (citation != null) index.citationTitles.push(citation);
  }
  studyPublicationIndexes.set(snapshot, index);
  return index;
}

function citesTitle(index: StudyPublicationIndex, title: string): boolean {
  const cached = index.titleHits.get(title);
  if (cached != null) return cached;
  const hit = index.citationTitles.some((citation) => citation.includes(title));
  index.titleHits.set(title, hit);
  return hit;
}

export function linkedTrialIdsForPaper(
  paper: Pick<RetrieveResult, "paperTitle" | "doi" | "pmid">,
  trials: DrClinicalTrialEvidence[],
): string[] {
  const doi = normalizeEvidenceDoi(paper.doi);
  const pmid = normalizeEvidencePmid(paper.pmid);
  const title = normalizeEvidenceTitle(paper.paperTitle);
  const matches = new Set<string>();

  for (const trial of trials) {
    const index = studyPublicationIndex(trial.snapshot);
    const linked =
      (doi != null && index.dois.has(doi)) ||
      (pmid != null && index.pmids.has(pmid)) ||
      (title != null && title.length >= 20 && citesTitle(index, title));
    if (linked) matches.add(trial.nctId.toUpperCase());
  }
  return [...matches].sort();
}

export function annotatePaperEvidence(results: RetrieveResult[], trials: DrClinicalTrialEvidence[]): RetrieveResult[] {
  return results.map((paper) => ({
    ...paper,
    sourceUnit: paper.sourceUnit ?? paperSourceUnit(paper),
    linkedNctIds: linkedTrialIdsForPaper(paper, trials),
  }));
}

/** Group index for report-level coverage/reference assembly. Every consumer delegates to the same
 * strong-ID plus guarded-title resolver used for the sourceUnit shown to the LLM. */
export function paperIdentityGroups(results: RetrieveResult[]): number[] {
  return resolvePaperIdentities(results).groups;
}
