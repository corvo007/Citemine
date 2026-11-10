/**
 * Binary checks on evidence chunks (placeholders, the paper's own title, reference / acknowledgement section
 * headings) and the structural labels other gates use (publisher navigation and access prompts, paywall
 * previews, table and figure captions). Whether text is evidence is decided by EvidenceClassifier, not by
 * patterns here.
 */

import { htmlToText } from "@/Lib/HtmlParser";
import { isLikelyNonEvidence, type ChunkPlacement } from "@/Lib/EvidenceClassifier";

/**
 * Numbered section heading: "3. Title", "3.4. Title", "28.3.4.2 Title".
 * Requires the dot to be followed by a space or another digit (not a letter),
 * to avoid matching decimals like "10.5 patients".
 */
const SECTION_NUM_RE = /^\d+\.(?:\d+\.?)*\s(?!\d)/;

/** Sentence-level punctuation (Latin + CJK) — indicates structured prose, not just a heading */
const SENTENCE_PUNCT_RE = /[.!?\u3002\uff01\uff1f\uff1a]\s|[.!?\u3002\uff01\uff1f\uff1a]$|:\s/;

/** Extraction markers describe HTML structure, not scientific content. */
export function stripExtractionMarker(text: string): string {
  return text.replace(/^\s*\[\d+:(?:h[1-6]|p|div|figcaption)\]\s*/i, "").trimStart();
}

/** Publisher navigation in place of an extracted figure, never a scientific caption. */
export function isExtractionPlaceholder(text: string): boolean {
  const body = stripExtractionMarker(text).replace(/\s+/g, " ").trim();
  return /^(?:Details?\s+(?:are|is)\s+in\s+the\s+caption\s+(?:following|below)\s+the\s+image|Refer\s+to\s+(?:the\s+)?caption|(?:Click|Tap)\s+(?:here\s+)?to\s+(?:view|open|enlarge)\s+(?:the\s+)?(?:full[- ]size\s+)?(?:image|figure)|\[(?:Image|Figure)\s+(?:on\s+)?page\s+\d+\])\.?$/i.test(
    body,
  );
}

/** Exact publisher interface headings, never inferred from short scientific text. */
export function isPublisherNavigationLabel(text: string): boolean {
  return /^(?:Rights and permissions|Access options|Citing Literature|Open in (?:a )?new tab|Open in figure viewer|Download (?:slide|PowerPoint)|Go to Figure in Article)\s*[.:]?$/i.test(
    stripExtractionMarker(text).trim(),
  );
}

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
  const trimmed = stripExtractionMarker(text);
  // A short extracted HTML heading remains a heading even when it ends in a period.
  // Full captions and unmarked figure/table prose retain the normal prose checks.
  if (/^\s*\[\d+:h[1-6]\]/i.test(text) && trimmed.length < 150 && !/^(?:Figure|Fig\.|Table)\s*\d/i.test(trimmed))
    return true;
  // Roman outline numbers ("II.B. Empirical Implementation", "IV. Results") carry their own periods.
  const outlineTitle = trimmed.replace(/^[IVX]{1,4}\.(?:[A-Z]\.)?\s+(?=\S)/, "");
  if (outlineTitle !== trimmed && !SENTENCE_PUNCT_RE.test(outlineTitle) && trimmed.length < 150) return true;
  const hasNumber = SECTION_NUM_RE.test(trimmed);
  // Nested section numbering is layout punctuation. Keep single-level numbered
  // lists conservative: they can contain methods or results without a final dot.
  const withoutSectionNumber = /^\d+\.\d/.test(trimmed) ? trimmed.replace(SECTION_NUM_RE, "") : trimmed;
  const hasSentencePunct = SENTENCE_PUNCT_RE.test(withoutSectionNumber);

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
    if (!hasSentencePunct) return trimmed.length < 150;
    if (trimmed.length < 80) return true;
    return false;
  }

  // No number: no sentence punctuation + short → unnamed heading ("Polymeric nanoparticles")
  if (!hasSentencePunct && trimmed.length < 150) return true;

  return false;
}

/** Non-evidence section patterns: reference lists, keywords, acknowledgments, author info, etc. */
const NON_EVIDENCE_RE =
  /^(?:References|参考文献|Bibliography|Key\s*words|关键词|文章信息|Article\s*Info|Acknowledg\w*|致谢|Author\s*(?:Contributions?|Info)|作者(?:信息|简介|贡献)|Corresponding\s*Author|通讯作者|Funding(?:\s*Information)?|基金|Received|Accepted|收稿|修订|Conflicts?\s*of\s*interest|Competing\s*interests?|利益冲突(?:声明)?|声明|Disclosure\s*statement|Data\s*(?:Availability|Sharing)|数据可用性|Code\s*(?:Availability|Sharing)|代码可用性|Abbreviations?|缩略词|Accepted\s*Manuscript|About\s*the\s*authors?|Explore\s*related\s*subjects|Ethical?\s*(?:Approval|Clearance|Statement)|Ethics\s*Committee|Informed\s*Consent|知情同意|伦理|Supplementary\s*(?:Materials?|Information)|补充(?:资料|材料|信息)|Appendix|附录|个人简历)\s*[\uff1a:]?/i;

/**
 * Publisher access prompts on paywalled pages, shown instead of or beside the article body. The box
 * may arrive as a Markdown link ("[Log in via an institution](...)"), hence the optional bracket.
 */
const ACCESS_PROMPT_RE =
  /^\[?(?:Access\s+(?:this\s+article|options|through\s+your\s+institution)|Log\s+in\s+via\s+an\s+institution|Institutional\s+subscriptions|(?:Buy|Purchase)\s+(?:this\s+)?article|Subscribe\s+to\s+(?:this\s+)?journal)\b/i;

export function isPublisherAccessPrompt(text: string): boolean {
  return ACCESS_PROMPT_RE.test(stripExtractionMarker(text).trim());
}

/** PubMed/PMC author affiliation blocks: "Name: 1Department of...\nFind articles by Name" */
const AUTHOR_AFFIL_RE =
  /^[A-Z][a-z]+(?:\s[A-Z][a-z]+){0,3}:\s*\d+\s*(?:Department|Institute|Center|Centre|School|College|Faculty|Laboratory|University|Hospital)/i;

/** Journal boilerplate that slips through OCR */
const BOILERPLATE_RE =
  /^(?:Authors?['’]?\s+Contributions?\s*:|Submit\s*your\s*article|Find\s*articles\s*by\b|Publisher[’']s\s*Note\s*:|Springer\s+Nature\s+remains\s+neutral|Published\s+in\s+final\s+edited\s+form\s+as\s*:|Copyright\s+and\s+License\s+information\b|Click\s+here\s+for\s+additional\s+data\s+file\b|The\s+publisher[’']s\s+version\s+of\s+this\s+article\s+is\s+available\b|Supplementary\s+data\s+(?:associated\s+with|to|for)\s+this\s+article\b|Published\s+on\s+\d{1,2}\s+[A-Za-z]+\s+\d{4}\.\s+Downloaded\s+(?:by|from)\b|Published\s+online\s*:|Cite\s+this\s*:)/i;

/** Author lines with their postal affiliations and e-mail (Wiley, RSC): "Dr. J. H. Heo, Y. K. Choi, Prof. S. H. Im Department … E-mail: …". */
function isAuthorAffiliationBlock(text: string): boolean {
  const author = String.raw`(?:(?:Dr|Prof)\.\s+)?(?:[A-Z]\.[\s-]*){1,3}[A-Z][\p{L}'’-]+`;
  return (
    new RegExp(`^${author}(?:,\\s+${author})*\\s`, "u").test(text) &&
    /\bE-?mail\s*:/i.test(text) &&
    /\b(?:Department|Institute|University|Division|Laborator(?:y|ies)|School|College|Hospital|Corporation)\b/.test(text)
  );
}

/**
 * Heuristic: is this chunk a reference list, keyword list, bibliography, author block, or boilerplate?
 * These contain citation metadata, keyword enumerations, or non-research content.
 */
export function isNonEvidenceSection(text: string): boolean {
  const trimmed = stripExtractionMarker(text);
  if (NON_EVIDENCE_RE.test(trimmed)) return true;
  if (ACCESS_PROMPT_RE.test(trimmed)) return true;
  if (AUTHOR_AFFIL_RE.test(trimmed)) return true;
  if (BOILERPLATE_RE.test(trimmed)) return true;
  if (isAuthorAffiliationBlock(trimmed)) return true;
  if (/^Available\s+online\s+\d{1,2}\s+[A-Za-z]+\s+\d{4}\s+Keywords\s*:/i.test(trimmed)) return true;
  // "Find articles by X" anywhere in chunk (PMC author blocks)
  if (trimmed.includes("Find articles by")) return true;
  return false;
}

/** Exact structural labels only; words such as "contribution" in scientific headings remain valid.
 * Includes publisher interface sections, which hold licence text, publisher notes or swallowed
 * reference lists on some HTML pages, never scientific evidence. */
export function isNonEvidenceSectionHeading(heading: string): boolean {
  const normalized = stripExtractionMarker(heading)
    .replace(/\s*\[[^\]\r\n]*\]\s*$/, "")
    .replace(/^\s*(?:\d+(?:\.\d+)*[.)]?|[IVXLCDM]+\.)\s+/i, "")
    .trim();
  return /^(?:References|Bibliography|参考文献|Author(?:s[’'])?\s+(?:Contributions?|Information)|Contributor\s+Information|Acknowledg(?:e)?ments?|致谢|作者(?:信息|贡献)|Access\s+(?:this\s+article|options)|Rights\s+and\s+permissions|About\s+this\s+article|Additional\s+information|Similar\s+content\s+being\s+viewed\s+by\s+others)\s*[:：.]?$/i.test(
    normalized,
  );
}

/**
 * The paper's own abstract as a section ("Abstract", "ABSTRACT\nAims: …", "摘要"): the same text that
 * `works.abstract` holds, so readers who get the abstract beside a passage must not get it twice.
 */
export function isAbstractSection(heading: string | null | undefined): boolean {
  if (heading == null) return false;
  const firstLine = stripExtractionMarker(heading).split(/\r?\n/u, 1)[0] ?? "";
  return /^\s*(?:abstract\b|摘要)/iu.test(firstLine);
}

function matchesPaperTitle(body: string, paperTitle: string | null, sectionHeading?: string | null): boolean {
  const normalize = (text: string): string =>
    text
      .normalize("NFKC")
      .replace(/[‐‑‒–—−]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[.:。]+$/u, "")
      .toLowerCase();
  if (paperTitle == null || paperTitle.trim().length === 0) return false;
  const hasMarkup = /<\/?[a-z][^>]*>|&(?:#\w+|\w+);/i.test(paperTitle);
  const title = normalize(hasMarkup ? htmlToText(paperTitle) : paperTitle);
  const normalizedBody = normalize(body.replace(/^Title:\s*/i, ""));
  if (normalizedBody === title) return true;
  // A notice can repeat the original article title without its notice prefix.
  // Require that exact title and matching stored section; retain correction prose.
  const notice = /^(corrigendum|correction|erratum):\s+(.+)$/.exec(title);
  if (notice != null && normalize(sectionHeading ?? "") === notice[1] && normalizedBody === notice[2]) return true;
  // A running footer must end with this paper's exact title. A page number or
  // DOI in a scientific paragraph alone never establishes a metadata block.
  const footer = /^\d+\s+of\s+\d+\s+[^\n]{0,160}?https?:\/\/doi\.org\/10\.\d{4,9}\/\S+\s+(.+)$/i.exec(body);
  return footer?.[1] != null && normalize(footer[1]) === title;
}

/**
 * Validate an authoritative text body, without its retrieval context prefix. Code keeps the binary invariants:
 * too short, a placeholder, the paper's own title, a stored reference / acknowledgement section heading. Whether
 * the text is evidence is the classifier's call (EvidenceClassifier, 11-10), not a pattern list: the patterns
 * that were here let 15% non-evidence through and dropped a quarter of what they filtered as real evidence.
 */
export function isSubstantiveTextBody(body: string, paperTitle: string | null, placement: ChunkPlacement): boolean {
  const trimmed = body.trim();
  if (trimmed.length < 30 || isExtractionPlaceholder(trimmed)) return false;
  if (matchesPaperTitle(trimmed, paperTitle, placement.section)) return false;
  // Use stored structural metadata, never a guessed split of the displayed prefix.
  if (placement.section != null && isNonEvidenceSectionHeading(placement.section)) return false;
  return !isLikelyNonEvidence(body, placement);
}

function isMediaBoilerplate(text: string): boolean {
  // Appendix and supplementary labels locate evidence; they do not establish
  // whether the accompanying table or figure contains scientific results.
  const supplementary = /^(?:Supplementary\s*(?:Materials?|Information)\b|Appendix\b|补充(?:资料|材料|信息)|附录)/i;
  return !supplementary.test(stripExtractionMarker(text)) && isNonEvidenceSection(text);
}

/** Media text must contain evidence too; a table type alone does not validate its caption. */
export function isSubstantiveMediaBody(
  body: string,
  paperTitle: string | null,
  caption: string | null,
  isTable: boolean,
): boolean {
  if (isExtractionPlaceholder(body) || isMediaBoilerplate(body)) return false;
  if (caption != null && isMediaBoilerplate(caption)) return false;
  if (matchesPaperTitle(body, paperTitle, caption)) return false;
  if (isTable) {
    // Qualitative and terse numeric tables need not contain prose punctuation.
    // Require cells after a Markdown header separator, not just a table label/header.
    const separator = /\|(?:\s*:?-{2,}:?\s*\|)+/.exec(body);
    if (separator != null) {
      const data = body.slice(separator.index + separator[0].length);
      return data.split("\n").some((row) =>
        row
          .split("|")
          .slice(1, -1)
          .some((cell) => /[^\s:-]/.test(cell)),
      );
    }
  }
  if (/^\s*\[\d+:h[1-6]\]/i.test(body) && isLikelyHeading(body)) return false;
  // Captions can report results without terminal punctuation. Ambiguous labels
  // survive here; a complete sibling table can supersede them at the view layer.
  return body.trim().length >= (isTable ? 20 : 30);
}
