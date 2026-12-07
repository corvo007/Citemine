import { boxRuleIssue, extractBoxes, inlineBoxNumberIssue, MAX_BOXES_PER_SECTION } from "@/Lib/Report/CalloutBoxes";
import { extractFigures, figureRuleIssue, inlineTableNumberIssue, MAX_FIGURES_PER_SECTION } from "@/Lib/Report/Figures";
import { validateMermaidSyntax } from "@/Lib/Report/Mermaid";

const FENCE_WITH_CAPTION = /```mermaid[^\n]*\n([\s\S]*?)\n```[ \t]*\n*(?:[*_]*(?:图|Figure|Fig\.)[^\n]*\n)?/gu;

/**
 * A figure, table or callout box sits inside a section's prose, and its rules are about how the
 * report reads. The writing loop's only remedy is to ask for the whole chapter again, which the
 * 12-07 replay showed buys nothing: one quadrant label had a chapter written three times and shipped
 * violating anyway, because AgentLoop returns the last reply once its two attempts are spent. So the
 * problems are reported and the prose stands as written.
 *
 * A diagram that does not parse is the exception, and it needs no rewrite: it renders as nothing
 * wherever it goes, so it leaves with its caption.
 */
export async function settleEmbeddedBlocks(
  text: string,
  options: { maxFigures?: number; maxBoxes?: number } = {},
): Promise<{ text: string; issue: string | null }> {
  const issues: string[] = [];

  const unparsable = new Set<string>();
  for (const figure of extractFigures(text)) {
    const syntax = await validateMermaidSyntax(figure.code);
    if (!syntax.ok) {
      unparsable.add(figure.code);
      issues.push(`a ${figure.keyword} diagram did not parse and was removed (${syntax.error})`);
    }
  }
  const settled =
    unparsable.size === 0
      ? text
      : text
          .replace(FENCE_WITH_CAPTION, (block, code: string) => (unparsable.has(code) ? "" : block))
          .replace(/\n{3,}/gu, "\n\n");

  const figureIssue = figureRuleIssue(extractFigures(settled), options.maxFigures ?? MAX_FIGURES_PER_SECTION);
  if (figureIssue != null) issues.push(figureIssue);
  const tableIssue = inlineTableNumberIssue(settled);
  if (tableIssue != null) issues.push(tableIssue);
  const boxIssue =
    boxRuleIssue(extractBoxes(settled), options.maxBoxes ?? MAX_BOXES_PER_SECTION) ?? inlineBoxNumberIssue(settled);
  if (boxIssue != null) issues.push(boxIssue);

  return { text: settled, issue: issues.length === 0 ? null : issues.join("; ") };
}
