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
  let text = input.replace(/\b((?:https?|ftp):\/\/|www\.)\s+(?=[\p{L}\p{N}-]+[./])/giu, "$1");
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
  const inlineLink = /(!?)\[((?:\\.|[^\[\]\\]|\[[^\]]*\])*)\]\(\s*(<[^>]*>|(?:\\.|[^()\\]|\([^()]*\))*)\s*\)/g;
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
  text = cleanRemainingUrls(text, retain);
  return { text: text === input ? input : text.replace(/[\t ]{2,}/g, " ").trim(), links };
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
  return text.replace(/\b(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"|]+/gi, (match) => {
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
