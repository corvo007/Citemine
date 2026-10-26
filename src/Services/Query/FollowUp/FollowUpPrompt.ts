import type { RetrieveResult } from "@/Types/Library";
import type { SseEvidenceEvent } from "@/Types/Query";
import { splitContextPrefix } from "@/Lib/ContextPrefix";
import { storedPdfUrl } from "@/Lib/StoredPdfUrl";
import { ctxId } from "@/Services/Query/Evidence";
import { canonicalCitationRegex } from "@/Services/Query/CitationRepair";

/** A passage already on the reader's page, shown to the model under its thread number. */
export interface ThreadPassage {
  tag: string;
  title: string | null;
  authors: string[] | null;
  year: number | null;
  journal: string | null | undefined;
  section: string | null | undefined;
  text: string;
}

export interface FollowUpPromptInput {
  kind: "quick" | "deep_research";
  originalQuestion: string;
  /** The answer or report, citations already shown as [E#] (and the report's own [n]). */
  result: string;
  passages: ThreadPassage[];
  earlierTurns: Array<{ question: string; quote: string | null; answer: string }>;
  quote: string | null;
  question: string;
}

export function buildFollowUpSystemPrompt(kind: FollowUpPromptInput["kind"]): string {
  const reportRule =
    kind === "deep_research"
      ? `\n- The report cites its references as [n]; the reference list is at its end. Cite [n] for what the report already supports. Anything new needs passages from your tools, cited [E#].`
      : "";
  return `You answer a follow-up question about a research result the user is reading: a quick-search answer or a Deep Research report, with the evidence behind it.

## How to answer

- Answer the follow-up itself, in the same language as the follow-up question. Be direct; add what the question asks rather than restating the result. Use a table or headings only when the question calls for them.
- When the user quoted part of the result, the question is about that passage first.
- Use the evidence already shown when it is enough. When it is not (a new aspect, a detail or a number the passages do not give), call search_library to find passages in the user's library, or read_paper to read more of a paper. Do not search for what the evidence already answers.
- If the library has no evidence for something, say so instead of guessing.

## Citations

- Factual claims cite the passage they rest on with the tag shown on it, e.g. [E3]; several sources: [E3][E7]. Copy tags verbatim; never invent one or merge them as [E3, E7].
- Domain knowledge and your own reasoning need no citation.${reportRule}`;
}

export const FOLLOW_UP_FINAL_PROMPT =
  "Answer the follow-up question now from the evidence gathered so far, with citations. Do not call more tools.";

export function buildFollowUpUserMessage(input: FollowUpPromptInput): string {
  const parts = [`# Original question\n\n${input.originalQuestion}`];
  parts.push(`# ${input.kind === "deep_research" ? "Report" : "Answer"}\n\n${input.result}`);
  if (input.passages.length > 0) {
    parts.push(`# Evidence passages\n\n${input.passages.map(formatPassage).join("\n\n")}`);
  }
  if (input.earlierTurns.length > 0) {
    const turns = input.earlierTurns.map((turn, index) => {
      const quote = turn.quote != null ? `\nQuoted:\n${blockquote(turn.quote)}` : "";
      return `## Follow-up ${index + 1}\n\nQuestion: ${turn.question}${quote}\n\nAnswer:\n${turn.answer}`;
    });
    parts.push(`# Earlier follow-ups\n\n${turns.join("\n\n")}`);
  }
  if (input.quote != null) parts.push(`# The user quoted this from the result\n\n${blockquote(input.quote)}`);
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
  return `[${passage.tag}] ${passage.title ?? "Untitled"}${byline.length > 0 ? ` (${byline})` : ""}${section}\n${passage.text}`;
}

function blockquote(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

/** Show stored canonical citations as the thread's [E#] tags; an id the thread does not know is dropped. */
export function canonicalToShortTags(text: string, tagByContextId: ReadonlyMap<string, string>): string {
  return text.replace(canonicalCitationRegex(), (_whole, id: string) => {
    const tag = tagByContextId.get(id);
    return tag != null ? `[${tag}]` : "";
  });
}

/** A passage a follow-up retrieved, in the shape of a quick-search evidence item numbered `rank` in the thread. */
export function evidenceFromRetrieved(result: RetrieveResult, rank: number): SseEvidenceEvent {
  const quartile = result.quartile?.match(/^Q([1-4])$/u)?.[1];
  // Readers see the passage itself, as quick-search evidence shows it; the section is its own field.
  const { section, body } = splitContextPrefix(result.content, result.paperTitle);
  return {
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
    sourceQuality: quartile != null ? Number(quartile) : null,
    fullTextAvailable: result.fullTextAvailable,
    pdfUrl: storedPdfUrl(result.paperId, result.fulltextSource),
    fulltextSource: result.fulltextSource,
    externalUrl: result.doi != null ? `https://doi.org/${result.doi}` : null,
    media: [],
  };
}
