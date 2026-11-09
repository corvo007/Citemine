/**
 * Shared heuristics for detecting non-evidence chunks (headings, reference lists).
 * Used by both:
 *   - Retrieval (post-search filter to remove junk from results)
 *   - Ingestion (ObjectProjection to avoid creating standalone heading views)
 */

import { htmlToText } from "@/Lib/HtmlParser";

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
  const trimmed = stripExtractionMarker(line).trim();
  if (trimmed.length < 40) return false;
  if (isStandaloneReference(trimmed)) return true;
  // A DOI, patent, standard, or proceedings mention in prose is not a bibliography.
  return (
    /^(?:\[\d+\]|\(\d+\)|\d+[.)]|[-\u2013\u2022])\s*/.test(trimmed) && REF_ENTRY_PATTERNS.some((p) => p.test(trimmed))
  );
}

/** A single citation needs an author-list opening AND a publication locator.
 * Years, DOIs, or numbered citations inside scientific prose are insufficient. */
function isStandaloneReference(text: string): boolean {
  // ACS lists group several entries under one number: "(2) (a) Wang, W.; \u2026 (b) Vaz, B.; \u2026".
  const prefix = /^(?:(?:\[\^?\d+\]:?\s*|\(\d+\)\.?\s*|\d+[.)]\s*|[-\u2013\u2022]\s+)(?:\([a-z]\)\s*)?|\([a-z]\)\s*)/;
  const marked = stripExtractionMarker(text);
  const body = marked.replace(prefix, "");
  if (isFullNameVenueReference(body) || isQuotedTitleReference(body)) return true;
  const authorOpening =
    /^(?:[A-Z][\p{L}'’\-]+(?:\s+[A-Z][\p{L}'’\-]+)?\s+(?:[A-Z][‐‑-]?){1,4}(?:[.,]|\s)|[A-Z][\p{L}'’\-]+,\s*(?:[A-Z]\.\s*){1,3}|(?:[A-Z]\.\s*){1,3}[A-Z][\p{L}'’\-]+[,\s])/u;
  if (!authorOpening.test(body) || !/\b(?:18|19|20)\d{2}[a-z]?\b/.test(body)) return false;
  const locator =
    /(?:\b\d{4}[a-z]?\s*[;,]\s*\d+\s*(?:\([^)]*\))?\s*[:,]\s*(?:No\.\s*)?[eEsS]?\d|\b\d+\s*\(\d{4}\)\s*:?\s+\d|\b\d+\s*,\s*[A-Za-z]*\d+(?:\s*[-–−]\s*[A-Za-z]*\d+)?\s*\(\d{4}\)|\b\d{1,4}\s*:\s*[eE]?\d+\s*[-–−]\s*\d+|\b(?:18|19|20)\d{2}[a-z]?\.\s+[A-Z][^\n]{1,120}?\s\d{1,4}\s*:\s*[A-Za-z]?\d+[A-Za-z0-9]*(?:\s*[-–−]\s*\d+)?\s*$)/i;
  // Economics and APA give volume(issue) with pages, or end on it: "85(2), 238-243", "… Policy, 3(24)."
  // Also an issue range and a bare "volume, pages" at the end: "149(3-4), 133–173", "… Review, 67, 608-648."
  const volumeIssue =
    /\b\d{1,4}\s*\(\d{1,4}(?:\s*[-–]\s*\d{1,4})?\)\s*,\s*[eE]?\d+\s*[-–−]\s*\d+|\b\d{1,4}\s*\(\d{1,4}\)\.?\s*$|\b\d{1,4}\s*,\s*[eE]?\d+\s*[-–−]\s*\d+\.?\s*$/;
  const navigation = body.match(/\[(?:DOI|PMC free article|PubMed|Google Scholar)\]/g) ?? [];
  const bookChapter = /\bIn:\s/.test(body) && /\beditors?\b/i.test(body) && /\bpp\.\s*\d+\s*[-–−]\s*\d+/.test(body);
  return (
    locator.test(body) ||
    volumeIssue.test(body) ||
    bookChapter ||
    ((prefix.test(marked) || navigation.length >= 2) && /10\.\d{4,9}\//.test(body))
  );
}

/**
 * Economics journals (QJE, AER) put the surname first, spell the given name out and quote the title:
 * "Dickens, Richard, Stephen Machin, and Alan Manning, “Estimating …,” Labour Economics, 5 (2), (1998),"
 * (11-09 ten-discipline check). A surname-first opening, a quoted title and a year, within one entry.
 */
function isQuotedTitleReference(body: string): boolean {
  return (
    body.length <= 500 &&
    /^[A-Z][\p{L}'’\-]+,\s+[A-Z][\p{L}'’\-]+(?:\s+[A-Z]\.)*(?:,|\s+and\s)/u.test(body) &&
    /[“"][^”"]{10,}[,.]?[”"]/.test(body) &&
    /\b(?:18|19|20)\d{2}[a-z]?\b/.test(body)
  );
}

// A middle initial may lack its period ("Aaditya K Singh").
const FULL_NAME = String.raw`[A-Z][\p{L}'’\-]+(?:\s+(?:[A-Z][\p{L}'’\-]+|[A-Z]\.?|van|von|de|der|den|del|da|di|le|la)){1,3}`;
const FULL_NAME_AUTHORS = new RegExp(
  String.raw`^${FULL_NAME}(?:,\s+${FULL_NAME})*(?:,?\s+and\s+${FULL_NAME})?(?:,?\s+et\s+al)?\.\s+`,
  "u",
);
/**
 * Where a computing entry was published: "In <venue>" (not "In Figure 2"), a preprint server or link,
 * a venue named without "In" ("Advances in Neural …", "IEEE Transactions on …"), or vol(issue):page.
 */
const COMPUTING_VENUE = new RegExp(
  [
    String.raw`\bIn\s+(?!(?:Figure|Fig|Table|Section|Appendix|Eq|Equation|Algorithm|This|These|Our)\b)[A-Z]`,
    String.raw`\barXiv\b|\bCoRR\b|\bURL\s+https?:\/\/|\bopenreview\.net\b`,
    String.raw`\bAdvances in Neural Information Processing Systems\b|\b(?:IEEE|ACM)\b|\bTransactions on\b|\bJournal of\b`,
    String.raw`\b\d{1,4}\s*(?:\(\d{1,4}\))?\s*:\s*\d+|\bpages\s+\d+`,
  ].join("|"),
);

/**
 * Computing venues (natbib plainnat, ACL) spell given names out and often give no volume or pages:
 * "Thomas Coste, Usman Anwar, and David Krueger. Title. In International Conference on Learning
 * Representations, 2024. URL …", "… Title. arXiv preprint arXiv:2310.02743, 2023." (11-09 RLHF run).
 * The whole entry shape is required — full-name author list, then a year and a venue — within one
 * entry's length.
 */
function isFullNameVenueReference(body: string): boolean {
  if (body.length > 500) return false;
  const authors = FULL_NAME_AUTHORS.exec(body);
  if (authors == null) return false;
  const rest = body.slice(authors[0].length);
  // "Alzheimer’s Dement. 2024;20:8661–8672. … Our findings …" is a running head: a journal, not authors.
  if (/^\d{4}[a-z]?\s*;/.test(rest)) return false;
  return /\b(?:19|20)\d{2}[a-z]?\b/.test(rest) && COMPUTING_VENUE.test(rest);
}

/** PDF lines and HTML footnotes may contain several citations without newlines. */
function referenceDisplayText(text: string): string {
  return stripExtractionMarker(text)
    .replace(/\[(?:Article|CAS|PubMed(?: Central)?|Google Scholar)\]\([^)]*\)/g, "")
    .replace(/\*+/g, "");
}

function hasInlineReferenceDensity(text: string, threshold: number): boolean {
  const normalized = referenceDisplayText(text);
  // Preserve bracketed formats independently: extra numeric boundaries must
  // not split years or page locators inside otherwise complete citations.
  const separators = [
    /(?=(?:\(\d{1,4}\)|\[\^?\d{1,4}\]:?|\([a-z]\))\s+(?:[A-Z][\p{L}'’\-]+,?\s+[A-Z]|[A-Z]\.))/u,
    // Split explanatory numbered notes too, then classify each part. Otherwise
    // a citation would absorb the scientific prose in the following footnote.
    /(?=(?:\(\d{1,3}\)\.?|\[\^?\d{1,4}\]:?|\b\d{1,3}[.)])\s*\p{L})/u,
    // Unnumbered author-year lists (Springer: "… Science 323:396–401 Shah D, Zhang Z, … (2006) Title …")
    // run on in one PDF line; each entry starts after the last one's pages, at an author list and year.
    /(?<=\d)\s+(?=[A-Z][\p{L}'’\-]+\s+[A-Z]{1,4}(?:,\s*[A-Z][\p{L}'’\-]+\s+[A-Z]{1,4})*(?:,?\s*et al\.?)?\s*\((?:18|19|20)\d{2}[a-z]?\))/u,
    // APA lists run on the same way, each entry opening "Autor, D.H., Levy, F., & Murnane, R.J. (2003)".
    /\s+(?=[A-Z][\p{L}'’\-]+,\s*(?:[A-Z]\.\s*){1,3}(?:,\s*(?:&\s*)?[A-Z][\p{L}'’\-]+,\s*(?:[A-Z]\.\s*){1,3})*\s*\((?:18|19|20)\d{2}[a-z]?\))/u,
  ];
  return separators.some((separator) => {
    const references = normalized.split(separator).filter(isStandaloneReference);
    const referenceChars = references.reduce((sum, part) => sum + part.trim().length, 0);
    return references.length >= 2 && referenceChars / normalized.trim().length >= threshold;
  });
}

/** Footnote definitions remain citations across Markdown emphasis and publisher links.
 * Require complete publication entries; appended explanatory prose stays in the denominator. */
function hasMarkdownReferenceDensity(text: string, threshold: number): boolean {
  const normalized = referenceDisplayText(text).trim();
  const parts = normalized.split(/(?=\[\^\d{1,4}\]:\s)/u);
  const references = parts.filter((part) => {
    const entry = part.trim();
    return (
      /^\[\^\d{1,4}\]:\s+[A-Z][\p{L}'’\-]+,\s+[A-Z]\./u.test(entry) &&
      /\((?:18|19|20)\d{2}[a-z]?\)\.?$/.test(entry) &&
      (isStandaloneReference(entry) || /\b\d{1,4},\s*[eEsS]?\d+\s*\(\d{4}\)\.?$/.test(entry))
    );
  });
  return (
    references.length >= 2 &&
    references.reduce((sum, part) => sum + part.trim().length, 0) / normalized.length >= threshold
  );
}

/** Wrapped PMC citations split author, title, year and navigation across lines. */
function hasWrappedReferenceDensity(text: string, threshold: number): boolean {
  const navigation = /(?:\[(?:DOI|PMC free article|PubMed|Google Scholar)\][ \t\r\n]*){2,}/g;
  const numberedStart = /(?:^|\n)[ \t]*(?:\[\^?\d+\]:?|\(\d+\)|\d+[.)])[ \t]*/g;
  let cursor = 0;
  let referenceChars = 0;
  let entries = 0;
  for (const match of text.matchAll(navigation)) {
    const before = text.slice(cursor, match.index);
    const starts = [...before.matchAll(numberedStart)];
    const start = starts.at(-1);
    if (start != null) {
      const body = before.slice(start.index + start[0].length).trim();
      const fields = body.split(/\r?\n/).map((line) => line.trim());
      // Recognize the publisher's author / title / locator layout. Unknown
      // wrapped or interleaved prose stays eligible rather than being absorbed.
      const titleFields = fields.slice(fields[1] === "et al." ? 2 : 1);
      const authors =
        /^[\p{L}'’\-]+(?:\s+[\p{L}'’\-]+){0,2}\s+[A-Z]{1,4}(?:(?:,\s*|\s*&\s*)[\p{L}'’\-]+(?:\s+[\p{L}'’\-]+){0,2}\s+[A-Z]{1,4})*$/u;
      const locator =
        /^\d{1,4}\s*,\s*(?:\d|[eEsS][a-z]*)[\w.]*(?:\s*[-–−]\s*\d[\w.]*)?\s*\((?:18|19|20)\d{2}[a-z]?\)\s*\.?$/;
      if (authors.test(fields[0] ?? "") && titleFields.length === 2 && locator.test(titleFields[1] ?? "")) {
        referenceChars += before.slice(start.index).trim().length + match[0].trim().length;
        entries++;
      }
    }
    cursor = match.index + match[0].length;
  }
  return entries >= 2 && referenceChars / text.trim().length >= threshold;
}

/**
 * Density-based heuristic: is this chunk a reference list body?
 * Uses character density (not line count) — ≥80% of characters in citation-formatted lines.
 * Character density is more robust than line count: a few long citations mixed into
 * prose won't trigger, but a reference list where most text is citations will.
 */
export function isReferenceContent(raw: string, threshold = 0.8): boolean {
  // Zero-width spaces from publisher HTML sit inside locators ("2023;​ 389:​1069-84").
  const text = raw.replace(/[​-‍⁠﻿]/g, "");
  // A lone navigation link or a repeated entry number ("45. 45.") is list scaffolding, neither prose nor citation.
  const scaffolding =
    /^(?:\[(?:DOI|PMC free article|PubMed|Google Scholar|CrossRef|Crossref)\](?:\s*\(https?:\/\/\S*\)?)?[\s,]*)+$|^(?:\d{1,4}[.)]\s*)+$/;
  const lines = text.split("\n").filter((l) => l.trim().length > 0 && !scaffolding.test(l.trim()));
  let refChars = 0;
  let totalChars = 0;
  for (const line of lines) {
    const len = line.trim().length;
    totalChars += len;
    // A citation at the start of a mixed chunk must not classify its later prose.
    // Inline footnotes are evaluated per line for the same density guarantee.
    if (isReferenceLine(line) || hasInlineReferenceDensity(line, threshold)) refChars += len;
  }
  return (
    totalChars > 0 &&
    (refChars / totalChars >= threshold ||
      hasWrappedReferenceDensity(text, threshold) ||
      hasMarkdownReferenceDensity(text, threshold))
  );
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

/** Validate an authoritative text body, without its retrieval context prefix. */
export function isSubstantiveTextBody(
  body: string,
  paperTitle: string | null,
  sectionHeading?: string | null,
): boolean {
  const trimmed = body.trim();
  if (trimmed.length < 30 || isExtractionPlaceholder(trimmed)) return false;
  if (matchesPaperTitle(trimmed, paperTitle, sectionHeading)) return false;
  // Use stored structural metadata, never a guessed split of the displayed prefix.
  if (sectionHeading != null && isNonEvidenceSectionHeading(sectionHeading)) return false;
  // A table's title as its own passage ("Table 3. Suzuki-Miyaura Coupling of Various Aryl Chlorides"):
  // the table object carries it with the data, and alone it reports nothing. Not figures: the full-text
  // path keeps no images, so a figure's caption is the only place it is indexed, and often states a finding.
  // A capital or bracket follows a caption's label; prose continues in lower case ("Table 1 shows …").
  const tableLabel = /^(?:Table|Tab\.)\s*S?\d+[A-Za-z]?(?:[.:|]\s*|\s+(?=[A-Z(]))/;
  if (tableLabel.test(trimmed) && trimmed.length < 200 && !/[.!?。]\s+\S/.test(trimmed.replace(tableLabel, "")))
    return false;
  return !isLikelyHeading(trimmed) && !isNonEvidenceSection(trimmed) && !isReferenceContent(trimmed);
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
  return body.trim().length >= (isTable ? 20 : 30) && !isReferenceContent(body);
}
