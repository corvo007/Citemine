import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import {
  bracketBareShortTags,
  canonicalCitationRegex,
  dropUnmappedCitations,
  normalizeCitationBrackets,
  remapShortCitations,
} from "@/Lib/Report/CitationRepair";

/**
 * A follow-up thread's numbering: one number per source on the reader's page. Quick-search evidence
 * keeps its rank, what earlier follow-ups found keeps its number, a report's references keep theirs,
 * and what this turn finds continues after them all. The model sees each number as [E#] (the tools
 * write tags through `tags`); stored answers cite canonical ids ([ctx-…], [nct-…], [fda-…], [db-…]),
 * except that a Deep Research thread cites the report's own records by the report's [n].
 */
export class ThreadNumbering {
  /** Keyed as the tools key evidence: a passage by its objectId, a record by its canonical id. */
  readonly tags = new ShortTagRegistry();
  /** Tool key → the id an answer cites. */
  private readonly contextIdByKey = new Map<string, string>();
  /** Ids already on the page → their [E#]. */
  private readonly tagByContextId = new Map<string, string>();
  /** Records the report cites → the report's number for them. */
  private readonly reportNumberById = new Map<string, number>();
  private lastNumber = 0;

  /** A passage on the page, numbered `rank`. A context id is ctx-<objectId>. */
  reservePassage(contextId: string, rank: number): void {
    this.reserve(contextId.replace(/^ctx-/u, ""), contextId, rank);
  }

  /** A record an earlier follow-up found, numbered `rank`. */
  reserveRecord(canonicalId: string, rank: number): void {
    this.reserve(canonicalId, canonicalId, rank);
  }

  /** A record the report cites as [refNum]: the model sees it under that number, the answer cites [refNum]. */
  reserveReportRecord(canonicalId: string, refNum: number): void {
    this.reserve(canonicalId, canonicalId, refNum);
    this.reportNumberById.set(canonicalId, refNum);
  }

  /** Numbers up to `number` are taken (a report's references). */
  skipPast(number: number): void {
    this.tags.skipPast(number);
    this.lastNumber = Math.max(this.lastNumber, number);
  }

  /** The thread number of a source a tool returned, or null when the source is already on the page. */
  place(key: string, contextId: string): number | null {
    this.contextIdByKey.set(key, contextId);
    const rank = Number(this.tags.tagFor(key).slice(1));
    return rank > this.lastNumber ? rank : null;
  }

  /** Stored canonical citations as the thread's [E#]; an id the thread does not know is dropped. */
  toShortTags(text: string): string {
    return text.replace(canonicalCitationRegex(), (_whole, id: string) => {
      const tag = this.tagByContextId.get(id);
      return tag != null ? `[${tag}]` : "";
    });
  }

  /**
   * The model's answer as stored: its [E#] (and tags written as words, unless `read`, the material it
   * was given, uses that word itself) become the ids they stand for, citations of nothing on the page
   * or among `found` (this turn's new sources) are dropped, and the report's records take the
   * report's numbers.
   */
  toStored(raw: string, found: Iterable<string>, read: string): string {
    const tagToContextId = new Map<string, string>();
    for (const [tag, key] of this.tags.toCanonicalMap()) {
      const contextId = this.contextIdByKey.get(key);
      if (contextId != null) tagToContextId.set(tag, contextId);
    }
    const known = new Set([...this.tagByContextId.keys(), ...found]);
    const cited = bracketBareShortTags(normalizeCitationBrackets(raw, { numbered: true }), tagToContextId, read);
    const answer = dropUnmappedCitations(remapShortCitations(cited, tagToContextId), known);
    return answer.replace(canonicalCitationRegex(), (whole, id: string) => {
      const refNum = this.reportNumberById.get(id);
      return refNum != null ? `[${refNum}]` : whole;
    });
  }

  private reserve(key: string, contextId: string, rank: number): void {
    this.tags.reserve(key, rank);
    this.contextIdByKey.set(key, contextId);
    this.tagByContextId.set(contextId, `E${rank}`);
    this.lastNumber = Math.max(this.lastNumber, rank);
  }
}
