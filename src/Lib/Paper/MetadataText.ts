import { decodeHtmlEntities } from "@/Lib/Html/HtmlEntities";

/** Sub- and superscripts join their base: CO<sub>2</sub> → CO2, <sup>18</sup>F → 18F. */
const SCRIPT_TAG = /<\/?su[bp](?:\s[^<>]*)?>/giu;
/** Any other element tag, including namespaced JATS and MathML ones (<jats:italic>, <mml:mi>, <scp>). */
const INLINE_TAG = /<\/?[a-z][\w.:-]*(?:\s[^<>]*)?\/?>/giu;
/** A tag glued between two letters stands for a word gap some deposits drop: DNA<i>versus</i>RNA. */
const GLUED_TAG = new RegExp(`(\\p{L})${INLINE_TAG.source}(?=\\p{L})`, "giu");

/** Line breaks and indentation from deposit markup; a lone typographic space ("2.4 mg") is content. */
const LAYOUT_SPACE = /\s*[\t\n\v\f\r ]\s*/gu;

/**
 * Single-line bibliographic metadata (titles, journal and author names) as plain text. Providers
 * deliver it with character references ("Protein &amp; Cell"), escaped or literal inline markup
 * ("&lt;i&gt;in vivo&lt;/i&gt;", "<sup>18</sup>F") and line breaks; markup is removed and its text
 * kept. A "<" that opens no tag stays ("BMI <25 kg/m2").
 */
export function plainMetadataText(text: string): string {
  return decodeHtmlEntities(text)
    .replace(SCRIPT_TAG, "")
    .replace(GLUED_TAG, "$1 ")
    .replace(INLINE_TAG, "")
    .replace(LAYOUT_SPACE, " ")
    .trim();
}

/**
 * Metadata text as a search compares it, folded as the page's find folds text (frontend
 * Features/Find/Match.ts): compatibility forms (NFKC: ¹⁰B → 10B, B₄C → B4C, ＢＰＡ → BPA), lower case,
 * every whitespace a space, final sigma as sigma.
 */
export function searchFoldedText(text: string): string {
  return text.normalize("NFKC").replace(/\s/gu, " ").toLowerCase().replace(/ς/gu, "σ");
}

/** The key journal quality is cached and looked up under: the journal's name, lower-cased and trimmed. */
export function journalQualityKey(name: string): string {
  return name.toLowerCase().trim();
}

/**
 * One journal however its sources spell it, for counting papers per journal. PubMed gives the NLM
 * catalogue title ("The New England journal of medicine", "Journal of controlled release : official
 * journal of the Controlled Release Society", "Advanced materials (Deerfield Beach, Fla.)", "Diabetes,
 * obesity & metabolism"), Crossref and OpenAlex the publisher's ("New England Journal of Medicine").
 * On top of the quality key: no leading "the", no NLM subtitle (" : …") or trailing place "(…)", "&" as
 * "and". Not an identity: two journals of one title (which NLM tells apart by place) count as one.
 */
export function journalGroupKey(name: string): string {
  return journalQualityKey(name)
    .replace(/^the\s+/u, "")
    .replace(/\s+:\s.*$/u, "")
    .replace(/\s*\([^()]*\)$/u, "")
    .replace(/\.+$/u, "")
    .replace(/\.\s+/gu, " ")
    .replace(/\s*&\s*/gu, " and ")
    .replace(/\s+/gu, " ")
    .trim();
}
