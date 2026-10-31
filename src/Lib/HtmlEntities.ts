import { decodeHTMLStrict } from "entities/decode";

/**
 * Decode XML/HTML character references (every WHATWG named entity plus numeric ones) in one pass,
 * so `&amp;lt;` yields `&lt;`, not `<`. Only references ending in `;` are decoded, which keeps a bare
 * ampersand in prose ("R&D", "AT&T") as written.
 */
export function decodeHtmlEntities(text: string): string {
  return decodeHTMLStrict(text);
}
