/**
 * Shared heuristics for detecting non-evidence chunks (headings, reference lists).
 * Used by both:
 *   - Retrieval (post-search filter to remove junk from results)
 *   - Ingestion (ObjectProjection to avoid creating standalone heading views)
 */

/**
 * Numbered section heading: "3. Title", "3.4. Title", "28.3.4.2 Title".
 * Requires the dot to be followed by a space or another digit (not a letter),
 * to avoid matching decimals like "10.5 patients".
 */
const SECTION_NUM_RE = /^\d+\.(?:\d+\.?)*\s(?!\d)/;

/** Sentence-level punctuation (Latin + CJK) — indicates structured prose, not just a heading */
const SENTENCE_PUNCT_RE = /[.!?。！？：]\s|[.!?。！？：]$|:\s/;

/**
 * Heuristic: is this text a section heading rather than substantive content?
 *
 * Combines two signals:
 * - Starts with numbered section prefix (e.g., "3.4. Methods") → strong heading signal
 * - No sentence-level punctuation → no complete sentences → likely a heading
 *
 * A numbered prefix alone is not enough ("10.5 patients were studied." is valid content).
 * A short text without punctuation is likely a heading even without a number prefix.
 */
export function isLikelyHeading(text: string): boolean {
  const trimmed = text.trimStart();
  const hasNumber = SECTION_NUM_RE.test(trimmed);
  const hasSentencePunct = SENTENCE_PUNCT_RE.test(trimmed);

  // If numbered, check if there's substantive content after the heading part.
  // "1.1 试验材料: 氟苯尼考由浙江万方..." has real content after the colon → NOT a heading.
  // "3. Results and discussion" has no content after the heading → IS a heading.
  if (hasNumber) {
    // Find where the heading title ends: after first colon/period-space
    const colonIdx = trimmed.search(/[：:]\s/);
    if (colonIdx >= 0) {
      const afterColon = trimmed.slice(colonIdx + 2).trim();
      // Substantial content after colon → not just a heading
      if (afterColon.length > 20) return false;
    }
    // No colon, or nothing after it → short numbered text is a heading
    if (!hasSentencePunct) return true;
    if (trimmed.length < 80) return true;
    return false;
  }

  // No number: no sentence punctuation + short → unnamed heading ("Polymeric nanoparticles")
  if (!hasSentencePunct && trimmed.length < 150) return true;

  return false;
}

/** Non-evidence section patterns: reference lists, keywords, acknowledgments, author info, etc. */
const NON_EVIDENCE_RE =
  /^(?:References|参考文献|Bibliography|Keywords|关键词|文章信息|Article\s*Info|Acknowledg\w*|致谢|Author\s*(?:Contributions?|Info)|作者(?:信息|简介|贡献)|Corresponding\s*Author|通讯作者|Funding(?:\s*Information)?|基金|Received|Accepted|收稿|修订|Conflicts?\s*of\s*interest|Competing\s*interests?|利益冲突(?:声明)?|声明|Disclosure\s*statement|Data\s*(?:Availability|Sharing)|数据可用性|Abbreviations?|缩略词|Accepted\s*Manuscript|About\s*the\s*authors?|Explore\s*related\s*subjects|Address)\s*[：:]/i;

/** PubMed/PMC author affiliation blocks: "Name: 1Department of...\nFind articles by Name" */
const AUTHOR_AFFIL_RE =
  /^[A-Z][a-z]+(?:\s[A-Z][a-z]+){0,3}:\s*\d+\s*(?:Department|Institute|Center|Centre|School|College|Faculty|Laboratory|University|Hospital)/i;

/** Journal boilerplate that slips through OCR */
const BOILERPLATE_RE = /^(?:Submit\s*your\s*article|Find\s*articles\s*by\b)/i;

/**
 * Heuristic: is this chunk a reference list, keyword list, bibliography, author block, or boilerplate?
 * These contain citation metadata, keyword enumerations, or non-research content.
 */
export function isNonEvidenceSection(text: string): boolean {
  const trimmed = text.trimStart();
  if (NON_EVIDENCE_RE.test(trimmed)) return true;
  if (AUTHOR_AFFIL_RE.test(trimmed)) return true;
  if (BOILERPLATE_RE.test(trimmed)) return true;
  // "Find articles by X" anywhere in chunk (PMC author blocks)
  if (trimmed.includes("Find articles by")) return true;
  return false;
}
