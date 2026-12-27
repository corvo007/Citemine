import { useEffect, useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AuthorList } from "@/Components/AuthorList";
import { ClampedAbstract } from "@/Components/ClampedAbstract";
import { Markdown } from "@/Components/Markdown";
import { ExtractionBadge, FulltextSourceBadge, ObjectTypeBadge, QuartileBadge } from "@/Components/SourceBadges";
import { Badge } from "@/Components/Ui";
import { PassageWithFunctions } from "@/Features/Discourse/PassageWithFunctions";
import { SECTION_KIND_KEY } from "@/Lib/SectionKind";
import type { SectionKind } from "@/Types/Retrieval";
import { apiUrl } from "@/Lib/Api/Base";
import { AuthenticatedImage, AuthenticatedPdfLink } from "@/Lib/Api/AuthenticatedMedia";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { EvidenceEvent } from "@/Stores/QueryStore";

/**
 * A cited source as the side panel shows it. Quick-search evidence, follow-up evidence and report
 * references all open in this one view.
 */
export interface SourceView {
  /** Identifies the source, so per-source state (an expanded author list) resets when the panel switches. */
  id: string;
  /** The number the page cites it by: the evidence rank or the reference number; null for a passage a DR run read but its report does not cite. */
  number: number | null;
  /** Papers carry a byline; trials, labels and database records are named by `label`. */
  byline: {
    authors: readonly string[];
    year: number | null;
    journal: string | null;
    /** JCR quartile, "Q1"–"Q4". */
    quartile: string | null;
  } | null;
  label: string | null;
  objectType: string | null;
  extractionIssue: EvidenceEvent["extractionIssue"];
  pageNum: number | null;
  accessDate: string | null;
  fulltextSource: string | null;
  doi: string | null;
  pmid: string | null;
  /** The stored PDF, opened at the passage's page. */
  pdfUrl: string | null;
  /** The publisher's page for a paper; the live record for anything else. */
  url: string | null;
  /** The section the passage sits under, shown as its heading. */
  section: string | null;
  /** The cited text; empty for records, whose body the caller supplies. */
  passage: string;
  media: EvidenceEvent["media"];
  /** The paper whose abstract opens the view, before the passage; null for records and papers no longer stored. */
  paperId: string | null;
  /** Sentence functions labelled in the passage, one bit each; undefined when the source does not say. */
  discourseMask?: number;
  /** The part of the paper the passage sits in, when a section above its own heading names it. */
  sectionKind?: SectionKind | null;
}

/** A quick-search or follow-up passage, as the source panel shows it. */
export function sourceFromEvidence(item: EvidenceEvent): SourceView {
  return {
    id: item.contextId,
    number: item.rank,
    byline: {
      authors: item.docAuthors ?? [],
      year: item.docYear,
      journal: item.docJournal ?? null,
      quartile: item.docQuartile ?? null,
    },
    label: null,
    objectType: item.objectType ?? null,
    extractionIssue: item.extractionIssue,
    pageNum: item.pageNum ?? null,
    accessDate: null,
    fulltextSource: item.fulltextSource ?? null,
    doi: item.docDoi ?? null,
    pmid: null,
    pdfUrl: item.pdfUrl ?? null,
    url: item.externalUrl ?? null,
    section: item.section ?? null,
    passage: item.sourceText != null && item.sourceText.length > 0 ? item.sourceText : item.summary,
    media: item.media,
    paperId: item.paperId ?? null,
    discourseMask: item.discourseMask,
    sectionKind: item.sectionKind,
  };
}

/** The passage is the abstract itself (its section, or a paper with no body): showing the abstract again repeats it. */
function passageIsAbstract(source: SourceView): boolean {
  if (source.objectType === "abstract" || source.fulltextSource === "abstract_only") return true;
  const heading = source.section?.split(/\r?\n/u, 1)[0] ?? "";
  return /^\s*(?:abstract\b|摘要)/iu.test(heading);
}

/** The paper's abstract, read when the view opens; nothing while it loads or when the paper has none. */
function usePaperAbstract(paperId: string | null): { text: string | null; error: UiMessage | null } {
  const [state, setState] = useState<{ paperId: string; text: string | null; error: UiMessage | null } | null>(null);
  useEffect(() => {
    if (paperId == null) return;
    let cancelled = false;
    api.getPaper(paperId).then(
      (paper) => {
        if (cancelled) return;
        const text = paper.abstract?.trim() ?? "";
        setState({ paperId, text: text.length > 0 ? text : null, error: null });
      },
      (err: unknown) => {
        if (!cancelled) setState({ paperId, text: null, error: readError(err) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [paperId]);
  return state != null && state.paperId === paperId ? state : { text: null, error: null };
}

/**
 * Extracted table chunks store the whole markdown table inline on one line
 * ("caption: | h | h | | --- | --- | | a | b |") which remark-gfm won't parse. Split the
 * caption off and put each row on its own line so it renders as a real table. No-op for
 * text that has no table separator.
 */
export function normalizeInlineTable(text: string): string {
  // Real row boundaries preserve empty cells; only repair legacy flattened tables.
  if (/\r?\n\s*\|/.test(text)) return text;
  if (!/\|\s*:?-{3,}/.test(text)) return text;
  const firstPipe = text.indexOf("|");
  if (firstPipe < 0) return text;
  const caption = text.slice(0, firstPipe).trim();
  const table = text.slice(firstPipe).replace(/\|\s*\|/g, "|\n|");
  return caption.length > 0 ? `${caption}\n\n${table}` : table;
}

function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-5 items-center gap-1 rounded bg-accent-soft px-1.5 text-[11px] font-medium text-accent-ink hover:brightness-95"
    >
      {children}
    </a>
  );
}

/**
 * Drawer body for a cited source: who wrote it and where it appeared, its links, then the cited
 * passage (tables render as tables) and its figures. `children` carries a record's own body — a
 * trial's facts, a label, a database entry.
 */
export function SourceInspector({ source, children }: { source: SourceView; children?: ReactNode }) {
  const { t } = useTranslation();
  const images = source.media.filter((media) => media.url != null && media.mediaType !== "table");
  const tables = source.media.filter((media) => media.tableMarkdown != null && media.tableMarkdown.length > 0);
  // A table chunk's text is the table itself, which the media block below renders with its caption.
  const passageIsTable = source.objectType === "table" && tables.length > 0;
  const showPassage = source.passage.length > 0 && !passageIsTable;
  const page = source.pageNum != null ? t("search.pageLabel", { page: source.pageNum }) : null;
  const doiUrl = source.doi != null ? `https://doi.org/${source.doi}` : null;
  const paperAbstract = usePaperAbstract(passageIsAbstract(source) ? null : source.paperId);
  const passageContent = normalizeInlineTable(source.passage);
  // Sentence labels belong to a paper's text passage as stored: not to a record, a passage known to have
  // none, or a legacy flattened table whose text is rewritten before rendering.
  const labelledPassage =
    showPassage && source.byline != null && source.discourseMask !== 0 && passageContent === source.passage;
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        {source.byline != null ? (
          <>
            <AuthorList
              key={source.id}
              authors={source.byline.authors}
              unknown={t("search.unknownAuthors")}
              className="text-sm leading-relaxed text-ink-2"
            />
            <div className="text-xs text-muted">
              {source.byline.journal ?? t("search.journalUnknown")}
              {source.byline.year != null ? ` · ${source.byline.year}` : ""}
            </div>
          </>
        ) : (
          <div className="text-sm text-ink-2">{source.label}</div>
        )}
        <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
          {source.number != null && (
            <Badge tone="neutral" mono>
              [{source.number}]
            </Badge>
          )}
          {source.byline != null && <QuartileBadge quartile={source.byline.quartile} />}
          <ObjectTypeBadge objectType={source.objectType} />
          <ExtractionBadge issue={source.extractionIssue} />
          {/* With a PDF the page goes on its link instead. */}
          {page != null && source.pdfUrl == null && <Badge tone="neutral">{page}</Badge>}
          {source.accessDate != null && <Badge tone="neutral">{t("dr.accessed", { date: source.accessDate })}</Badge>}
          <FulltextSourceBadge source={source.fulltextSource} />
          {doiUrl != null && <SourceLink href={doiUrl}>DOI</SourceLink>}
          {source.pmid != null && (
            <SourceLink href={`https://pubmed.ncbi.nlm.nih.gov/${source.pmid}/`}>PubMed</SourceLink>
          )}
          {source.pdfUrl != null && (
            <AuthenticatedPdfLink
              href={apiUrl(source.pdfUrl)}
              pageNum={source.pageNum}
              className="inline-flex h-5 items-center gap-1 rounded bg-accent-soft px-1.5 text-[11px] font-medium text-accent-ink hover:brightness-95"
            >
              PDF{page != null ? ` · ${page}` : ""}
            </AuthenticatedPdfLink>
          )}
          {source.url != null && source.url !== doiUrl && (
            <SourceLink href={source.url}>
              <ExternalLink size={10} /> {source.byline != null ? t("common.open") : t("dr.openRecord")}
            </SourceLink>
          )}
        </div>
      </div>

      {paperAbstract.text != null && (
        <div className="space-y-3">
          <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{t("source.abstract")}</div>
          <div className="rounded-lg border border-line bg-surface-2 p-4">
            <ClampedAbstract
              key={source.id}
              text={paperAbstract.text}
              lines={3}
              textClassName="whitespace-pre-line text-[13px]"
            />
          </div>
        </div>
      )}
      {paperAbstract.error != null && (
        <div className="text-xs text-danger">
          {t("source.abstractFailed", { message: messageText(paperAbstract.error) })}
        </div>
      )}

      {(showPassage || tables.length > 0) && (
        <div className="space-y-3">
          <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{t("source.citedPassage")}</div>
          {showPassage && (
            <div className="rounded-lg border border-line bg-surface p-4">
              {/* The section the passage comes from reads as its heading, the way it does in the paper. */}
              {source.section != null && source.section.length > 0 && (
                <h4 className="mb-2 text-sm font-semibold leading-snug text-ink">
                  {source.sectionKind != null && (
                    <span className="mr-1.5 text-xs font-medium text-muted">
                      {t(SECTION_KIND_KEY[source.sectionKind])} ·
                    </span>
                  )}
                  {source.section}
                </h4>
              )}
              <PassageWithFunctions
                key={source.id}
                contextId={labelledPassage ? source.id : null}
                content={passageContent}
              />
            </div>
          )}
          {tables.map((media, index) => (
            <div key={`table-${index}`} className="rounded-lg border border-struct/30 bg-struct-soft/40 p-3">
              {media.description != null && (
                <div className="mb-1 text-[11px] font-medium text-struct">{media.description}</div>
              )}
              <Markdown content={normalizeInlineTable(media.tableMarkdown ?? "")} />
            </div>
          ))}
        </div>
      )}

      {images.map((media, index) => (
        <figure key={`img-${index}`} className="rounded-lg border border-line bg-surface-2 p-2">
          <AuthenticatedImage
            src={apiUrl(media.url ?? "")}
            alt={media.description ?? t("search.figure")}
            className="mx-auto max-h-[60vh] max-w-full rounded"
          />
          {media.description != null && (
            <figcaption className="mt-1 text-center text-[11px] text-muted">{media.description}</figcaption>
          )}
        </figure>
      ))}

      {children}
    </div>
  );
}
