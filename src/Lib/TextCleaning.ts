import { parseHTML } from "linkedom";
import type { ContentRegion, SourceLink } from "@/Types/Retrieval";

/** Keep readable evidence and retain removed addresses outside embedding/readback text. */
export function cleanEvidenceText(input: string): { text: string; links: SourceLink[] } {
  const links: SourceLink[] = [];
  const retain = (url: string, label: string, kind: SourceLink["kind"] = "link") => {
    links.push({ url, label, kind });
    return label;
  };
  // OCR often inserts a line break after the scheme or www.; join only a recognizable host.
  let text = input.replace(/((?:https?|ftp):\/\/|www\.)\s+(?=[\p{L}\p{N}\u200b\u00ad-]+[./:])/giu, "$1");
  if (/<(?:a|img)\b[^>]*>/i.test(text)) {
    const { document } = parseHTML(`<div id="evidence-cleaning-root">${text}</div>`);
    const root = document.getElementById("evidence-cleaning-root");
    if (root != null) {
      for (const img of root.querySelectorAll("img[src]")) {
        img.replaceWith(
          document.createTextNode(retain(img.getAttribute("src") ?? "", img.getAttribute("alt") ?? "", "image")),
        );
      }
      for (const anchor of root.querySelectorAll("a[href]")) {
        anchor.replaceWith(
          document.createTextNode(retain(anchor.getAttribute("href") ?? "", anchor.textContent ?? "")),
        );
      }
      text = root.innerHTML;
    }
  }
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
  text = text.replace(/\bGo to Figure in Article\b/gi, "");
  return { text: text === input ? input : text.replace(/[\t ]{2,}/g, " ").trim(), links };
}

/** Abstracts are plain metadata, including those supplied as HTML or JATS fragments. */
export function cleanAbstractText(input: string | null | undefined): string | null {
  if (input == null) return null;
  let text = input;
  let previous: string;
  do {
    previous = text;
    if (!/<\/?[a-z][\w:-]*(?:\s[^<>]*)?>|&(?:#\d+|#x[\da-f]+|\w+);/i.test(text)) break;
    const { document } = parseHTML(`<div id="abstract-cleaning-root">${text}</div>`);
    const root = document.getElementById("abstract-cleaning-root");
    if (root != null) {
      for (const node of root.querySelectorAll("script, style")) node.remove();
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
    /^ {0,3}\[([^\]^][^\]]*)\]:\s*<?((?:https?:\/\/|ftp:\/\/|www\.)[^\s>]+)>?[^\n]*$/gm,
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
    const punctuation = match.match(/[.,;:!?\])}，。；：！？）】]+$/u)?.[0] ?? "";
    retain(match.slice(0, match.length - punctuation.length), "");
    return punctuation;
  });
}

/** Common pre-chunk cleaning for PDF/OCR, publisher HTML and API/JATS regions. */
export function cleanEvidenceRegion(region: ContentRegion): ContentRegion {
  const content = cleanEvidenceText(region.content);
  const caption = region.caption == null ? null : cleanEvidenceText(region.caption);
  const links = [...(region.sourceLinks ?? []), ...content.links, ...(caption?.links ?? [])];
  const unique = [...new Map(links.map((link) => [JSON.stringify(link), link])).values()];
  return {
    ...region,
    content: content.text,
    caption: caption?.text ?? null,
    ...(unique.length > 0 ? { sourceLinks: unique } : {}),
    ...(content.text !== region.content ? { sourceSpan: undefined } : {}),
  };
}
