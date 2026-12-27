import { parseHTML } from "linkedom";
import type { ContentRegion, SourceLink } from "@/Types/Retrieval";
import { isPublisherNavigationLabel } from "@/Lib/Evidence/ChunkFilter";
import {
  escapeNonMarkup,
  findInlineMarkupSpans,
  readableInlineText,
  STRICT_HTML_ENTITY_RE,
} from "@/Lib/Html/HtmlParser";

/** Escaped SVG is text to HTML parsers; isolate complete graphics before decoding them. */
function cleanEscapedSvg(text: string): string {
  const lt = "&(?:amp;)*(?:lt|#0*60|#x0*3c);";
  const gt = "&(?:amp;)*(?:gt|#0*62|#x0*3e);";
  const tags = new RegExp(`${lt}(/?)svg(?=[\\s/&])[\\s\\S]*?${gt}`, "gi");
  const selfClosing = new RegExp(`/\\s*${gt}$`, "i");
  let depth = 0;
  let start = 0;
  let cursor = 0;
  let result = "";
  for (const match of text.matchAll(tags)) {
    if (match[1] === "/") {
      if (depth === 0) continue;
      depth--;
    } else {
      if (depth === 0) start = match.index;
      depth++;
      if (selfClosing.test(match[0])) depth--;
    }
    if (depth !== 0) continue;
    let fragment = text.slice(start, match.index + match[0].length);
    // Decode only this SVG, including repeated escaping; prose entities stay untouched.
    while (fragment.startsWith("&")) {
      const { document } = parseHTML(fragment);
      const decoded = [...document.childNodes].map((node) => node.textContent ?? "").join("");
      if (decoded === fragment) break;
      fragment = decoded;
    }
    const { document } = parseHTML(fragment);
    const svg = document.querySelector("svg");
    result += text.slice(cursor, start) + (svg == null ? "" : readableInlineText(svg));
    cursor = match.index + match[0].length;
  }
  return result + text.slice(cursor);
}

/** Embedded payloads are neither evidence text nor useful resource locators, regardless of MIME type. */
function isDataUrl(url: string): boolean {
  return /^data:/i.test(url.trim());
}

function stripDataUrls(text: string): string {
  return text.replace(
    /(?<![\p{L}\p{N}_])data:(?:[\w.+-]+\/[\w.+-]+)?(?:;[\w.+-]+(?:=[^,\s;<>"']+)?)*,[^\s<>"'`)\]}]*/giu,
    "",
  );
}

/** Stable public resource addresses remain readable; transport URLs stay in provenance. */
function displayUrl(url: string): boolean {
  if (url.length > 256 || !/^(?:https?:\/\/|ftp:\/\/|www\.)/i.test(url)) return false;
  const address = /^www\./i.test(url) ? `https://${url}` : url;
  if (!URL.canParse(address)) return false;
  const parsed = new URL(address);
  return (
    parsed.username.length === 0 &&
    parsed.password.length === 0 &&
    ![...parsed.searchParams.keys()].some((key) =>
      /^(?:x-amz-.+|x-goog-.+|signature|sig|token|access_token|auth|authorization|api[_-]?key|expires|policy|key-pair-id)$/i.test(
        key,
      ),
    )
  );
}

/**
 * Dot leaders join a label to its page number or value ("Introduction . . . . . 4", "Mean ........ 47.9"): a run of
 * five or more of one leader glyph, spaced or not, is layout. Shorter runs stay, being text: across the library's
 * passages three are almost all ellipses ("Corey, L., ..., &"), four quoted ellipses (". . . ."), and three middle
 * dots also hydrogen bonds ("C−H···C"). liteparse strips from three (`strip_leader_runs`).
 */
const LEADER_RUN = /([.·…•_∙])(?: ?\1){4,}/gu;

/** Keep readable evidence and retain addresses for provenance/resource access. */
export function cleanEvidenceText(input: string): { text: string; links: SourceLink[] } {
  const links: SourceLink[] = [];
  const retain = (url: string, label: string, kind: SourceLink["kind"] = "link") => {
    if (isDataUrl(url)) return stripDataUrls(label);
    links.push({ url, label, kind });
    if (kind !== "link" || !displayUrl(url)) return label;
    // Inline citations already have a readable identity; keep their fragment target in provenance.
    if (label.length > 0 && url.includes("#")) return label;
    return label.length === 0 || label === url ? url : `${label} (${url})`;
  };
  // OCR often inserts a line break after the scheme or www.; join only a recognizable host.
  let text = cleanEscapedSvg(input).replace(
    /((?:https?|ftp):\/\/|www\.)\s+(?=[\p{L}\p{N}\u200b\u00ad-]+[./:])/giu,
    "$1",
  );
  text = replaceInlineAnchorsAndImages(text, retain);
  // Markdown links/images, including escaped labels and one level of nested URL parentheses.
  const inlineLink = /(?<!\\)(!?)\[((?:\\.|[^\[\]\\]|\[[^\]]*\])*)\]\(\s*(<[^>]*>|(?:\\.|[^()\\]|\([^()]*\))*)\s*\)/g;
  let previous: string;
  do {
    previous = text;
    text = text.replace(inlineLink, (match, image: string, label: string, destination: string) => {
      const url = destination
        .trim()
        .replace(/^<([^>]*)>.*$/, "$1")
        .replace(/\s+["'][\s\S]*$/, "");
      // Bracketed scientific notation can resemble a link; require an address-like destination.
      if (
        image !== "!" &&
        !/^(?:(?:https?|ftp):\/\/|www\.|mailto:|data:|[/#?]|\.\.?\/)|^[^\s]+\/[^\s]+|\.(?:html?|pdf|png|jpe?g|gif|svg|webp)(?:[?#]|$)/i.test(
          url,
        )
      )
        return match;
      const nested = cleanEvidenceText(label);
      links.push(...nested.links);
      return retain(url, nested.text, image === "!" ? "image" : "link");
    });
  } while (text !== previous);
  text = cleanRemainingUrls(text, retain);
  text = stripDataUrls(text);
  text = text.replace(/\bGo to Figure in Article\b/gi, "");
  text = text
    .replace(/(^|\n)[ \t]*\[\d+:(?:h[1-6]|p|div|figcaption)\][ \t]*/gi, "$1")
    .replace(/^--- PDF PAGE \d+ ---[ \t]*$/gm, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(LEADER_RUN, " ");
  return { text: text === input ? input : text.replace(/[\t ]{2,}/g, " ").trim(), links };
}

/** Replace recognized HTML `<a>` and `<img>` spans in place without re-serializing surrounding text. */
function replaceInlineAnchorsAndImages(
  text: string,
  retain: (url: string, label: string, kind?: SourceLink["kind"]) => string,
): string {
  const spans = findInlineMarkupSpans(text);
  if (spans.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (span == null || span.start < cursor) continue;
    if (span.name === "img" && !span.closing) {
      const { document } = parseHTML(text.slice(span.start, span.end));
      const img = document.querySelector("img[src]");
      if (img != null) {
        out +=
          text.slice(cursor, span.start) +
          retain(img.getAttribute("src") ?? "", img.getAttribute("alt") ?? "", "image");
        cursor = span.end;
      }
      continue;
    }
    if (span.name === "a" && !span.closing && span.pairIndex != null) {
      const closeSpan = spans[span.pairIndex];
      if (closeSpan == null) continue;
      const fragment = text.slice(span.start, closeSpan.end);
      const innerSpans = spans
        .slice(i, span.pairIndex + 1)
        .map((s) => ({ ...s, start: s.start - span.start, end: s.end - span.start }));
      const { document } = parseHTML(escapeNonMarkup(fragment, innerSpans));
      const anchor = document.querySelector("a[href]");
      if (anchor != null) {
        for (const img of anchor.querySelectorAll("img[src]")) {
          img.replaceWith(
            document.createTextNode(retain(img.getAttribute("src") ?? "", img.getAttribute("alt") ?? "", "image")),
          );
        }
        out += text.slice(cursor, span.start) + retain(anchor.getAttribute("href") ?? "", readableInlineText(anchor));
        cursor = closeSpan.end;
        i = span.pairIndex;
      }
    }
  }
  return cursor === 0 ? text : out + text.slice(cursor);
}

/** Abstracts are plain metadata, including those supplied as HTML or JATS fragments. */
export function cleanAbstractText(input: string | null | undefined): string | null {
  if (input == null) return null;
  let text = input;
  let previous: string;
  do {
    previous = text;
    const spans = findInlineMarkupSpans(text);
    if (spans.length === 0 && !STRICT_HTML_ENTITY_RE.test(text)) break;
    const { document } = parseHTML(`<div id="abstract-cleaning-root">${escapeNonMarkup(text, spans)}</div>`);
    const root = document.getElementById("abstract-cleaning-root");
    if (root != null) {
      for (const node of root.querySelectorAll("script, style")) node.remove();
      for (const node of root.querySelectorAll("sup, sub")) {
        const value = node.textContent ?? "";
        node.replaceWith(document.createTextNode(`${node.localName === "sup" ? "^" : "_"}(${value})`));
      }
      const blocks = new Set(["p", "div", "section", "title", "h1", "h2", "h3", "h4", "h5", "h6", "li", "br"]);
      for (const node of root.querySelectorAll("*")) {
        if (blocks.has(node.localName.split(":").pop() ?? "")) {
          node.before(document.createTextNode(" "));
          node.after(document.createTextNode(" "));
        }
      }
      text = root.textContent ?? "";
    }
  } while (text !== previous);
  return cleanEvidenceText(text).text.replace(/\s+/g, " ").trim() || null;
}

function cleanRemainingUrls(
  text: string,
  retain: (url: string, label: string, kind?: SourceLink["kind"]) => string,
): string {
  // Reference definitions carry addresses rather than prose; preserve footnotes with actual text.
  const definitions = new Map<string, string>();
  text = text.replace(
    /^ {0,3}\[([^\]^][^\]]*)\]:\s*<?((?:https?:\/\/|ftp:\/\/|www\.|data:)[^\s>]+)>?[^\n]*$/gim,
    (_match, id: string, url: string) => {
      definitions.set(id.toLowerCase(), url);
      return "";
    },
  );
  text = text.replace(/(!?)\[([^\]]*)\]\[([^\]]*)\]/g, (match, image: string, label: string, id: string) => {
    const url = definitions.get((id || label).toLowerCase());
    return url == null ? match : retain(url, label, image === "!" ? "image" : "link");
  });
  for (const [id, url] of definitions) retain(url, id);
  text = text.replace(/<((?:https?:\/\/|ftp:\/\/|www\.)[^<>\s]+)>/gi, (_match, url: string) => retain(url, ""));
  // Footnote numbers may touch the scheme; OCR can also leave a scheme-only fragment.
  return text.replace(/(?:https?:\/\/|ftp:\/\/|w{3,4}\.)[^\s<>"|]*/gi, (match) => {
    let end = match.length;
    while (end > 0 && /[.,;:!?\])}，。；：！？）】]/u.test(match[end - 1] ?? "")) {
      const closer = match[end - 1] ?? "";
      const opener = closer === ")" ? "(" : closer === "]" ? "[" : closer === "}" ? "{" : null;
      if (opener != null) {
        const address = match.slice(0, end);
        if (address.split(closer).length <= address.split(opener).length) break;
      }
      end--;
    }
    return retain(match.slice(0, end), "") + match.slice(end);
  });
}

/** Common pre-chunk cleaning for PDF/OCR, publisher HTML and API/JATS regions. */
export function cleanEvidenceRegion(region: ContentRegion): ContentRegion {
  const content = cleanEvidenceText(region.content);
  const caption = region.caption == null ? null : cleanEvidenceText(region.caption);
  const captionText = caption == null ? null : cleanAbstractText(caption.text);
  const links = [...(region.sourceLinks ?? []), ...content.links, ...(caption?.links ?? [])];
  const unique = [
    ...new Map(links.filter((link) => !isDataUrl(link.url)).map((link) => [JSON.stringify(link), link])).values(),
  ];
  return {
    ...region,
    content: content.text,
    caption: captionText != null && !isPublisherNavigationLabel(captionText) ? captionText : null,
    ...(region.sourceLinks != null || unique.length > 0 ? { sourceLinks: unique } : {}),
  };
}
