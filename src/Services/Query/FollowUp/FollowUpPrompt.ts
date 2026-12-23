import type { RetrieveResult } from "@/Types/Library";
import type { SectionKind } from "@/Types/Retrieval";
import type { DrDomainEvidence } from "@/Types/DeepResearch";
import type { DomainReference } from "@/Types/DomainReference";
import type { EvidenceRationale } from "@/Types/EvidenceRationale";
import type { CitedPaper } from "@/Types/Library";
import { formatCitedPapers } from "@/Lib/Query/PaperMentions";
import { DATABASE_SOURCES } from "@/Types/Database";
import type { FollowUpPassage, FollowUpRecord } from "@/Types/FollowUp";
import { splitContextPrefix } from "@/Lib/Evidence/ContextPrefix";
import { storedPdfUrl } from "@/Lib/Acquisition/StoredPdfUrl";
import { ctxId } from "@/Lib/Evidence/ContextIds";
import { domainReference } from "@/Lib/Report/DomainReference";
import { NON_ENGLISH_SCIENTIFIC_STYLE_RULE, SHARED_PROSE_STYLE_RULES } from "@/Services/Query/LanguageStyleRules";

/** A passage already on the reader's page, shown to the model under its thread number. */
export interface ThreadPassage {
  tag: string;
  title: string | null;
  authors: string[] | null;
  year: number | null;
  journal: string | null | undefined;
  section: string | null | undefined;
  text: string;
  abstractOnly?: boolean;
  doi?: string | null;
  /** The AI note the reader sees on the passage's card, when the run judged it. */
  rationale?: EvidenceRationale | null;
}

export interface FollowUpPromptInput {
  kind: "quick" | "deep_research";
  originalQuestion: string;
  /**
   * The answer or report, citations already shown as [E#] (and the report's own [n]); null for a
   * list-only quick search, which returned its evidence without an answer.
   */
  result: string | null;
  passages: ThreadPassage[];
  /** Records earlier follow-ups found, under their thread numbers. */
  records: FollowUpRecord[];
  earlierTurns: Array<{ question: string; quote: string | null; answer: string }>;
  quote: string | null;
  /** Papers this question cites with @. */
  cited: CitedPaper[];
  question: string;
}

export function buildFollowUpSystemPrompt(kind: FollowUpPromptInput["kind"]): string {
  const paperEvidenceRule =
    kind === "quick"
      ? "Use candidate metadata to select papers for acquisition. Base findings on passages read with search_library or read_paper, or on tagged abstract-only evidence supplied after acquisition fails. Qualify abstract-based findings explicitly as based on the abstract, and keep claims within what it states. Include the supplied DOI link or, without a DOI, the full title with available authors and year."
      : "Use candidate metadata to select papers for acquisition. Base new study findings in the answer on evidence read with search_library or read_paper, using its citation tags. Report acquisition failures or abstract-only coverage when they limit the answer; a failed download does not establish that evidence is absent.";
  const reportRule =
    kind === "deep_research"
      ? `\n- The report cites its references as [n]; the reference list is at its end. Cite [n] for what the report already supports. Anything new needs evidence from your tools, cited [E#].`
      : "";
  return `You answer a follow-up question about a research result the user is reading: a quick-search answer, a quick-search evidence list or a Deep Research report, with the evidence behind it.

## How to answer

- Answer the follow-up itself, in the same language as the follow-up question. Be direct and write clear, flowing scientific prose; add what the question asks rather than restating the result. Use a table or headings only when the question calls for them. ${SHARED_PROSE_STYLE_RULES}
- ${NON_ENGLISH_SCIENTIFIC_STYLE_RULE}
- When the user quoted part of the result, the question is about that passage first.
- When the question cites papers with @ (listed under "Papers the user cited"), read each of them first: read_paper with its paperId, or search_library with its paperIds for the passages the question needs. Then investigate further as the question requires.
- Investigate sufficiently before answering. Check whether the evidence covers the question's key aspects, requested scope and recency. Use the evidence already shown, search_library for additional passages and read_paper for source context; follow important gaps with online literature or relevant database searches.
- When the user asks whether reports exist, or asks for recent developments, check relevant online sources before drawing a conclusion about the literature. Sparse results call for alternative terms or sources. State the scope of the searches actually completed and distinguish a gap in those results from absence of published evidence.
- A tool error leaves the intended investigation unfinished. Read the error, correct invalid parameters and retry, or use another relevant search route. Complete the necessary investigation before writing the answer; if access, service availability or the step budget still prevents it, state the unresolved gap and its effect on the conclusion.

## New papers

- Use search_online when the user asks for new or recent papers, or the existing evidence leaves a gap that needs additional literature. Each call covers one topic; its queries are reformulations of that topic. Search the academic sources enabled in the user's settings.
- Select relevant candidates, then call ingest_papers with their candidateIds to acquire and index their full text. The application chooses the destination library. After ingestion, search_library (with the returned paperIds when useful) and read_paper provide the passages to cite.
- ${paperEvidenceRule}

## Databases

- Query a database when the answer rests on what a registry, a regulator or a scientific database records: a trial's status, design, endpoints or posted results; a marketed drug's current U.S. label; postmarketing adverse-event reports; a gene, protein, compound, pathway or approval record. Papers remain the source for what studies found and how to read it.
- ClinicalTrials.gov: search_clinical_trials finds trials; get_trial_details reads one trial's record.
- FDA labels: get_drug_label with a drug name lists the matching labels. Choose one by brand, application, product type and route, then call get_drug_label with its setId to read that label.
- FAERS (get_drug_safety) counts spontaneous reports. With no exposure denominator, the counts show a reporting signal, not incidence, risk or causality.
- Other databases: database_guide gives each source's coverage and query syntax; search_database finds records and get_database_record reads one.
- Search results and candidate lists only point to records and carry no tag. A record becomes citable once read: before you state what it says (a trial's status, enrolment, dates, design or results; a label's text; a database entry's values), read it with get_trial_details, get_drug_label with its setId, or get_database_record, and cite the tag its result shows.

## Citations

- Factual claims cite the source they rest on with the tag shown on it, e.g. [E3]; several sources: [E3][E7]. Copy tags verbatim; never invent one or merge them as [E3, E7].
- A tag is only a bracketed citation after the claim it supports; to refer to a source in a sentence, name its study, authors or design (e.g., "a 2019 cohort study [E3] found …").
- Domain knowledge and your own reasoning need no citation.${reportRule}`;
}

export const FOLLOW_UP_FINAL_PROMPT =
  "Answer the follow-up question now from the evidence gathered so far, with citations. Do not call more tools.";

export function buildFollowUpUserMessage(input: FollowUpPromptInput): string {
  const parts = [`# Original question\n\n${input.originalQuestion}`];
  if (input.result != null) parts.push(`# ${input.kind === "deep_research" ? "Report" : "Answer"}\n\n${input.result}`);
  if (input.passages.length > 0) {
    const heading =
      input.result == null
        ? "# Evidence list\n\nThe user asked for the evidence only, so no answer was written. These are the search's passages in rank order, each with the AI note shown on its card when it has one."
        : "# Evidence passages";
    parts.push(`${heading}\n\n${input.passages.map(formatPassage).join("\n\n")}`);
  }
  if (input.records.length > 0) {
    const lines = input.records.map((record) => `[E${record.rank}] ${recordHeadline(record.reference)}`);
    parts.push(`# Database records earlier follow-ups read\n\n${lines.join("\n")}`);
  }
  if (input.earlierTurns.length > 0) {
    const turns = input.earlierTurns.map((turn, index) => {
      const quote = turn.quote != null ? `\nQuoted:\n${blockquote(turn.quote)}` : "";
      return `## Follow-up ${index + 1}\n\nQuestion: ${turn.question}${quote}\n\nAnswer:\n${turn.answer}`;
    });
    parts.push(`# Earlier follow-ups\n\n${turns.join("\n\n")}`);
  }
  if (input.quote != null) parts.push(`# The user quoted this from the result\n\n${blockquote(input.quote)}`);
  if (input.cited.length > 0) parts.push(`# Papers the user cited\n\n${formatCitedPapers(input.cited)}`);
  parts.push(`# Follow-up question\n\n${input.question}`);
  return parts.join("\n\n");
}

function formatPassage(passage: ThreadPassage): string {
  const byline = [
    passage.authors != null && passage.authors.length > 0
      ? `${passage.authors[0]}${passage.authors.length > 1 ? " et al." : ""}`
      : null,
    passage.year,
    passage.journal,
  ]
    .filter((part) => part != null && part !== "")
    .join(", ");
  const section = passage.section != null && passage.section.length > 0 ? ` · ${passage.section}` : "";
  const level = passage.abstractOnly === true ? " [Abstract only; full text not read]" : "";
  const locator = passage.doi != null ? `\nDOI: https://doi.org/${passage.doi}` : "";
  const note = passage.rationale != null ? formatRationale(passage.rationale) : null;
  const judged = note != null ? `\n${note}` : "";
  return `[${passage.tag}] ${passage.title ?? "Untitled"}${byline.length > 0 ? ` (${byline})` : ""}${section}${level}${locator}${judged}\n${passage.text}`;
}

/**
 * The AI note as the card shows it: "likely unrelated" when the judge found the passage unrelated, the
 * aspects it answers, and the note. The card shows no direct / partial grade, and that boundary is where
 * the judge errs (11-07: 27% of passages it called partial were direct), so the model is not given it.
 */
function formatRationale(rationale: EvidenceRationale): string | null {
  const explanation = rationale.explanation?.trim() ?? "";
  const unrelated = rationale.relevance === "none";
  if (explanation.length === 0 && rationale.aspects.length === 0 && !unrelated) return null;
  const label = unrelated
    ? " (likely unrelated)"
    : rationale.aspects.length > 0
      ? ` (answers: ${rationale.aspects.join("; ")})`
      : "";
  return `AI note shown to the user${label}${explanation.length > 0 ? `: ${explanation}` : ""}`;
}

/** One line naming a record; its tool returns the frozen record again. */
function recordHeadline(reference: DomainReference): string {
  switch (reference.kind) {
    case "clinical_trial":
      return `ClinicalTrials.gov ${reference.nctId}: ${reference.title}`;
    case "fda_label": {
      const name = reference.brandNames[0] ?? reference.genericNames[0] ?? "Drug";
      return `FDA label for ${name} (SPL set ${reference.setId})`;
    }
    case "fda_safety": {
      const { startDate, endDate } = reference.snapshot.query;
      return `FAERS report counts for ${reference.drugName}, reports ${startDate ?? "from the earliest"} to ${endDate ?? "the latest"}`;
    }
    case "database_record":
      return `${DATABASE_SOURCES[reference.snapshot.source].displayName} ${reference.snapshot.id}: ${reference.snapshot.title}`;
  }
}

function blockquote(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

/** A passage a follow-up retrieved, in the shape of a quick-search evidence item numbered `rank` in the thread. */
export function evidenceFromRetrieved(
  result: RetrieveResult,
  rank: number,
  hasLocalPdf: boolean,
  sectionKind: SectionKind | null,
): FollowUpPassage {
  // Readers see the passage itself, as quick-search evidence shows it; the section is its own field.
  const { section, body } = splitContextPrefix(result.content, result.paperTitle);
  return {
    kind: "passage",
    contextId: ctxId(result.objectId),
    rank,
    paperId: result.paperId,
    summary: body,
    section,
    score: result.score,
    strategy: "followup",
    sourceText: body,
    objectType: result.chunkType,
    pageNum: result.pageNumber,
    docTitle: result.paperTitle,
    docAuthors: result.authors,
    docYear: result.year > 0 ? result.year : null,
    docJournal: result.journal.length > 0 ? result.journal : null,
    docDoi: result.doi,
    docQuartile: result.quartile,
    fullTextAvailable: result.fullTextAvailable,
    pdfUrl: storedPdfUrl(result.paperId, hasLocalPdf),
    fulltextSource: result.fulltextSource,
    externalUrl: result.doi != null ? `https://doi.org/${result.doi}` : null,
    media: [],
    sectionKind,
  };
}

/** A record a follow-up read, frozen as a report reference numbered `rank` in the thread. */
export function recordFromEvidence(evidence: DrDomainEvidence, rank: number): FollowUpRecord {
  return { kind: "record", contextId: evidence.canonicalId, rank, reference: domainReference(evidence, rank) };
}
