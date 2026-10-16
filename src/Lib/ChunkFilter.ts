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
const SENTENCE_PUNCT_RE = /[.!?\u3002\uff01\uff1f\uff1a]\s|[.!?\u3002\uff01\uff1f\uff1a]$|:\s/;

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
    const colonIdx = trimmed.search(/[\uff1a:]\s/);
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
  /^(?:References|参考文献|Bibliography|Keywords|关键词|文章信息|Article\s*Info|Acknowledg\w*|致谢|Author\s*(?:Contributions?|Info)|作者(?:信息|简介|贡献)|Corresponding\s*Author|通讯作者|Funding(?:\s*Information)?|基金|Received|Accepted|收稿|修订|Conflicts?\s*of\s*interest|Competing\s*interests?|利益冲突(?:声明)?|声明|Disclosure\s*statement|Data\s*(?:Availability|Sharing)|数据可用性|Code\s*(?:Availability|Sharing)|代码可用性|Abbreviations?|缩略词|Accepted\s*Manuscript|About\s*the\s*authors?|Explore\s*related\s*subjects|Ethical?\s*(?:Approval|Clearance|Statement)|Ethics\s*Committee|Informed\s*Consent|知情同意|伦理|Supplementary\s*(?:Materials?|Information)|补充(?:资料|材料|信息)|Appendix|附录|个人简历)\s*[\uff1a:]?/i;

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

/**
 * Reference entry detection — matches structural markers unique to citation formats.
 * Covers: Vancouver, IEEE, APA, Harvard, Chicago, ACS, Nature, AMA, GB/T 7714.
 * Each pattern targets a feature that appears in reference entries but not in body text.
 */
const REF_ENTRY_PATTERNS: RegExp[] = [
  // ── GB/T 7714 ──
  /\[[JMDCPSNR]\]/,
  /\[(?:EB|DB|CP)\/OL\]/,

  // ── Numbered references ──
  // Vancouver/IEEE/GB/T: [1] + year
  /^\s*\[\d{1,3}\]\s.*\b\d{4}\b/,

  // ── DOI ──
  /(?:doi[:\s]*)?10\.\d{4,9}\/[^\s]+/i,

  // ── Journal citation formats ──
  // Vancouver/AMA: Year;Vol:Pages or Year;Vol(Issue):Pages
  /\b\d{4};\s*\d{1,4}\s*(?:\(\d{1,4}\)\s*)?:\s*\d/,
  // Nature/Science/PNAS: Vol, StartPage\u2013EndPage (Year)
  /\b\d{1,4},\s*\d+[-\u2013]\d+\s*\(\d{4}\)/,
  // ACS: Year, Vol, Pages (comma-separated)
  /\b\d{4},\s*\d{1,4},\s*\d+[-\u2013]/,
  // IEEE/MLA: vol. / pp. / no.
  /\bvol\.\s*\d+/i,
  /\bpp\.\s*\d+/i,

  // ── Author-year formats ──
  // APA/Cell: "Author, A. B. (Year)." at line start
  /^[A-Z][a-z]+,\s+[A-Z]\.\s*[A-Z]?\.?.*\(\d{4}\)\./,
  // Chicago Author-Date: "Author, First. Year. "Title"" at line start
  /^[A-Z][a-z]+,\s+[A-Z][a-z]+\.\s+\d{4}\.\s/,

  // ── Patents ──
  /(?:US|CN|WO|EP|JP|KR)\s*\d{4,}[.,\s]/,
  /\b(?:Patent|专利)\b/i,

  // ── Standards ──
  /\b(?:ISO|GB\/T?|ASTM|USP|BP)\s*\d+/,

  // ── ISBN / ISSN ──
  /\bISBN\s*[\d-]+/,
  /\bISSN\s*[\d-]+/,

  // ── Thesis/dissertation ──
  /\b(?:Doctoral|Master['']?s?|PhD)\s*(?:dissertation|thesis)\b/i,
  /\b(?:博士|硕士)(?:学位)?论文\b/,

  // ── Conference proceedings ──
  /\b(?:Proc\.|Proceedings\s+of)\b/i,

  // ── List-style references (Harvard / Springer / Elsevier) ──
  // "- Author et al (Year) Title. Journal" or "- Author, Author (Year)"
  /^\s*[-\u2013\u2022]\s+[A-Z][a-z]+.*\(\d{4}[a-z]?\)/,
];

function isReferenceLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 40) return false;
  return REF_ENTRY_PATTERNS.some((p) => p.test(trimmed));
}

/**
 * Density-based heuristic: is this chunk a reference list body?
 * Uses character density (not line count) — ≥80% of characters in citation-formatted lines.
 * Character density is more robust than line count: a few long citations mixed into
 * prose won't trigger, but a reference list where most text is citations will.
 */
export function isReferenceContent(text: string, threshold = 0.8): boolean {
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 3) return false;
  let refChars = 0;
  let totalChars = 0;
  for (const line of lines) {
    const len = line.trim().length;
    totalChars += len;
    if (isReferenceLine(line)) refChars += len;
  }
  return totalChars > 0 && refChars / totalChars >= threshold;
}

/** Validate an authoritative text body, without its retrieval context prefix. */
export function isSubstantiveTextBody(
  body: string,
  paperTitle: string | null,
  sectionHeading?: string | null,
): boolean {
  const trimmed = body.trim();
  if (trimmed.length < 30) return false;
  const normalizeTitle = (text: string): string =>
    text
      .normalize("NFKC")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[.:。]+$/u, "")
      .toLowerCase();
  if (paperTitle != null && paperTitle.trim().length > 0 && normalizeTitle(trimmed) === normalizeTitle(paperTitle))
    return false;
  // A structural bibliography heading is stronger evidence than citation-like prose.
  if (
    sectionHeading != null &&
    /^(?:\d+(?:\.\d+)*[.)]?\s+)?(?:References|Bibliography|参考文献)\s*[:：.]?$/i.test(sectionHeading.trim())
  )
    return false;
  return !isLikelyHeading(trimmed) && !isNonEvidenceSection(trimmed) && !isReferenceContent(trimmed);
}
