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
 * The question with each @label written as "[cited paper N]" (N its place in `cited`), for planning and
 * retrieval. The cited papers reach the candidates on their own; their label would be searched as a
 * term, and their title pulled its whole topic in (11-08: citing a statin paper in an SGLT2 question
 * brought three other statin papers into the band). The planner learns what each one is from
 * `citedPapersForPlanner` and decides whether the question is about them.
 */
export function questionWithoutCitations(question: string, cited: CitedPaper[]): string {
  return replaceMentions(question, cited, (paper) => `[cited paper ${cited.indexOf(paper) + 1}]`);
}

/**
 * What the planner reads after the question: which paper each "[cited paper N]" is (title, first author,
 * year and abstract), and when their topics belong in the search. A question about the papers
 * themselves ("compare [cited paper 1] and
 * [cited paper 2]", "find work like [cited paper 1]") has no topic of its own (11-08: the planner gave
 * no concepts and the search returned papers on education inequality); a question with its own topic
 * keeps to it.
 */
/**
 * One cited paper as a prompt names it: title, first author, year and abstract. A title alone can say
 * little ("Time to deliver", a trial acronym, "Safety of Semaglutide"); the abstract names the design,
 * model, population and the issues it covers, which "find work like it" or "what do others say about
 * its concerns" turns on.
 */
function describeCitedPaper(paper: CitedPaper, name: string): string {
  const author = paper.authors[0];
  const byline = [
    author != null ? `${author}${paper.authors.length > 1 ? " et al." : ""}` : null,
    paper.year > 0 ? String(paper.year) : null,
  ]
    .filter((part) => part != null)
    .join(", ");
  const abstract = paper.abstract?.trim() ?? "";
  const head = `${name} = "${paper.title}"${byline.length > 0 ? ` (${byline})` : ""}`;
  return abstract.length > 0 ? `${head}\nAbstract: ${abstract}` : head;
}

export function citedPapersForPlanner(cited: CitedPaper[]): string {
  const lines = cited.map((paper, index) => describeCitedPaper(paper, `[cited paper ${index + 1}]`));
  return [
    "Papers the question cites (each is retrieved and kept on its own, whatever the search finds):",
    ...lines,
    "When the question asks about these papers themselves — comparing them, what they report, or finding work like them — plan the search around their topics. When the question names a topic of its own, plan for that topic only.",
  ].join("\n");
}

/**
 * What the judge reads after the question about each paper it names: with only a title it guessed
 * what the paper covers (11-08: "Safety of Semaglutide" read as only its cancer concerns, so other
 * studies' gastrointestinal and gallbladder findings were judged partial).
 */
export function citedPapersForJudge(cited: readonly CitedPaper[]): string {
  return ["Papers the question names:", ...cited.map((paper) => describeCitedPaper(paper, paper.label))].join("\n");
}

/**
 * The question with each @label followed by its paper's title, for reranking and judging: both score
 * what retrieval already found, so the title pulls nothing new in, and both need to know which paper
 * is meant (with "[cited paper]" the judge named an aspect "the cited papers' findings" and gave it to
 * passages of other papers; a question like "find work like [cited paper]" gives the reranker nothing
 * to score against).
 */
export function questionNamingCitedPapers(question: string, cited: CitedPaper[]): string {
  return replaceMentions(question, cited, (paper) => `${paper.label} ("${paper.title}")`);
}
