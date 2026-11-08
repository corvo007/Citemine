import type { CitedPaper } from "@/Types/Library";

/** The papers a question cites, one line each: what the question calls it, then which paper it is. */
export function formatCitedPapers(cited: CitedPaper[]): string {
  return cited
    .map((paper) => {
      const firstAuthor = paper.authors[0];
      const byline = [
        firstAuthor != null ? `${firstAuthor}${paper.authors.length > 1 ? " et al." : ""}` : null,
        paper.year > 0 ? String(paper.year) : null,
        paper.journal.length > 0 ? paper.journal : null,
      ]
        .filter((part) => part != null)
        .join(", ");
      const doi = paper.doi != null ? `; DOI ${paper.doi}` : "";
      const coverage = paper.fullTextAvailable ? "" : "; abstract only, no full text";
      return `- @${paper.label}: "${paper.title}"${byline.length > 0 ? ` (${byline})` : ""}; paperId ${paper.paperId}${doi}${coverage}`;
    })
    .join("\n");
}

/** The question with each `@label` replaced; the longest label first, so "@Li 2020a" is not cut short by "@Li 2020". */
function replaceMentions(question: string, cited: CitedPaper[], write: (paper: CitedPaper) => string): string {
  const byLength = [...cited].sort((a, b) => b.label.length - a.label.length);
  return byLength.reduce((text, paper) => text.split(`@${paper.label}`).join(write(paper)), question);
}

/**
 * The question with each @label written as "[cited paper]", for planning, retrieval and reranking.
 * The cited papers reach the candidates on their own; their label would be searched as a term, and
 * their title pulled its whole topic in (11-08: citing a statin paper in an SGLT2 question brought
 * three other statin papers into the band).
 */
export function questionWithoutCitations(question: string, cited: CitedPaper[]): string {
  return replaceMentions(question, cited, () => "[cited paper]");
}

/**
 * The question with each @label followed by its paper's title, for judging the band's passages: the
 * judge has to know which paper is meant (with "[cited paper]" it named an aspect "the cited papers'
 * findings" and gave it to passages of other papers). The band is already chosen, so the title pulls
 * nothing new in.
 */
export function questionNamingCitedPapers(question: string, cited: CitedPaper[]): string {
  return replaceMentions(question, cited, (paper) => `${paper.label} ("${paper.title}")`);
}
