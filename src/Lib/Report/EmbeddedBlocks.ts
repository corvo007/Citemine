import { boxRuleIssue, extractBoxes, inlineBoxNumberIssue, MAX_BOXES_PER_SECTION } from "@/Lib/Report/CalloutBoxes";
import { extractFigures, figureRuleIssue, inlineTableNumberIssue, MAX_FIGURES_PER_SECTION } from "@/Lib/Report/Figures";
import { validateMermaidSyntax } from "@/Lib/Report/Mermaid";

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

  const spansToRemove: Array<{ start: number; end: number }> = [];
  for (const figure of extractFigures(text)) {
    const syntax = await validateMermaidSyntax(figure.code);
    if (!syntax.ok) {
      spansToRemove.push({ start: figure.start, end: figure.end });
      issues.push(`a ${figure.keyword} diagram did not parse and was removed (${syntax.error})`);
    }
  }
  let settled = text;
  if (spansToRemove.length > 0) {
    for (let i = spansToRemove.length - 1; i >= 0; i--) {
      const span = spansToRemove[i];
      if (span == null) continue;
      settled = settled.slice(0, span.start) + settled.slice(span.end);
    }
    settled = settled.replace(/\n{3,}/gu, "\n\n").trimEnd();
  }

  const figureIssue = figureRuleIssue(extractFigures(settled), options.maxFigures ?? MAX_FIGURES_PER_SECTION);
  if (figureIssue != null) issues.push(figureIssue);
  const tableIssue = inlineTableNumberIssue(settled);
  if (tableIssue != null) issues.push(tableIssue);
  const boxIssue =
    boxRuleIssue(extractBoxes(settled), options.maxBoxes ?? MAX_BOXES_PER_SECTION, {
      allowCanonicalCitations: true,
    }) ?? inlineBoxNumberIssue(settled);
  if (boxIssue != null) issues.push(boxIssue);

  return { text: settled, issue: issues.length === 0 ? null : issues.join("; ") };
}
