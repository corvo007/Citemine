import { BadRequestError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { batchGetPaperMetadata } from "@/Services/Library/PaperRepository";
import type { CitedPaper, PaperMention } from "@/Types/Library";

/**
 * The papers a question cites, with what a prompt names them by; a paper cited twice counts once.
 * A new question citing a paper that is not stored is refused (`missing: "refuse"`); a stored
 * question (a rerun, a resumed run) whose paper has since been deleted goes on without it.
 */
export function resolvePaperMentions(mentions: PaperMention[], missing: "refuse" | "skip"): CitedPaper[] {
  const unique = [...new Map(mentions.map((mention) => [mention.paperId, mention])).values()];
  const papers = batchGetPaperMetadata(unique.map((mention) => mention.paperId));
  const absent = unique.filter((mention) => !papers.has(mention.paperId)).map((mention) => mention.paperId);
  if (absent.length > 0) {
    if (missing === "refuse") throw new BadRequestError(`Cited papers not found: ${absent.join(", ")}`);
    log.warn({ module: "PaperMentions" }, `Cited papers no longer stored, left out: ${absent.join(", ")}`);
  }
  return unique.flatMap((mention) => {
    const paper = papers.get(mention.paperId);
    if (paper == null) return [];
    return [
      {
        ...mention,
        title: paper.title,
        authors: paper.authors,
        year: paper.year,
        journal: paper.journal,
        doi: paper.doi,
        fullTextAvailable: paper.fullTextAvailable,
        abstract: paper.abstract,
      },
    ];
  });
}
