// Pure HTML parsing: no scripts execute and no browser tab is opened.
import { DOMParser } from "linkedom/worker";
// connectorCore.js is loaded once by the worker before this parser bundle.

// Send inert article markup to the local parser, excluding scripts and form data.
export function cleanSnapshot(html) {
  const document = new DOMParser().parseFromString(html, "text/html");
  for (const node of document.querySelectorAll("script, style, input, textarea, select, iframe, object, embed, template")) node.remove();
  // ASP.NET publishers can wrap the entire article in a form; retain its body.
  for (const form of document.querySelectorAll("form")) form.replaceWith(...form.childNodes);
  for (const node of document.querySelectorAll("*")) {
    for (const attribute of [...node.attributes]) {
      if (/^on/i.test(attribute.name) || attribute.name === "srcdoc") node.removeAttribute(attribute.name);
    }
  }
  return document.toString();
}

// `proxyConfig` is either a structured `{ kind, host, key?, iv? }` or legacy EZproxy host string.
export function parseArticle(html, articleUrl, proxyConfig) {
  const document = new DOMParser().parseFromString(html, "text/html");
  const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
  // IEEE exposes article metadata in a JSON assignment before its app renders.
  // Parse only that JSON value; never execute publisher scripts.
  let ieee;
  const pageUrl = new URL(articleUrl);
  const realUrl = globalThis.CiteMineCore.unproxyUrl(articleUrl, proxyConfig);
  const ieeeId = realUrl.pathname.match(/^\/document\/(\d+)\/?$/)?.[1];
  if (ieeeId && realUrl.hostname === "ieeexplore.ieee.org") {
    for (const script of document.querySelectorAll("script")) {
      const value = script.textContent.match(/xplGlobal\.document\.metadata\s*=\s*(\{[^\n]+\});/);
      if (!value) continue;
      try {
        const data = JSON.parse(value[1]);
        if (String(data.articleNumber) === ieeeId) ieee = data;
      } catch { /* unrelated or invalid data */ }
    }
  }
  // Dublin Core identifiers may include a local article ID before the DOI.
  const doi = [
    ieee?.doi,
    meta("citation_doi"),
    ...Array.from(document.querySelectorAll('meta[name="dc.Identifier"], meta[name="DC.Identifier"], meta[name="dc.identifier"]'))
      .map((m) => m.getAttribute("content")),
    document.querySelector('a[href*="doi.org/10."]')?.getAttribute("href")?.split("doi.org/")[1],
  ].find((value) => /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/\S+$/i.test((value || "").trim()));
  const candidates = [
    ieee?.pdfPath,
    meta("citation_pdf_url"),
    document.querySelector('a[href*="/pdfft"]')?.getAttribute("href"),
    ...Array.from(document.querySelectorAll("a[href]"))
      .filter((a) =>
        /^(?:(view|download)\s*(full.text\s*)?pdf|article\s+pdf$|pdf(?:\/epub)?$)/i.test((a.textContent || a.getAttribute("aria-label") || "").trim()),
      )
      .sort((a, b) => {
        const rank = (link) => /^download\s/i.test((link.textContent || link.getAttribute("aria-label") || "").trim()) ? 0 : 1;
        return rank(a) - rank(b);
      })
      .map((a) => a.getAttribute("href")),
  ];
  const page = new URL(articleUrl);
  if (/(^|\.)sciencedirect\.com$/.test(realUrl.hostname)) {
    // Retain the original prototype's signed PDF metadata extraction, using
    // inert response HTML rather than an existing browser tab.
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      try {
        const m = JSON.parse(script.textContent)?.article?.pdfDownload?.urlMetadata;
        if (m?.path && m?.pii && m?.pdfExtension) {
          candidates.push(`/${m.path}/${m.pii}${m.pdfExtension}?${new URLSearchParams(m.queryParams || {})}`);
        }
      } catch {
        /* unrelated embedded data */
      }
    }
    if (/^\/science\/article\/pii\/[A-Za-z0-9]+\/?$/.test(realUrl.pathname)) {
      candidates.push(page.origin + page.pathname.replace(/\/$/, "") + "/pdfft?isDTMRedir=true&download=true");
    }
  }
  const pdf = candidates.find((value) => {
    if (!value || value === "#") return false;
    try { return new URL(value, articleUrl).protocol === "https:"; } catch { return false; }
  });
  return {
    articleUrl,
    title: ieee?.title || meta("citation_title") || document.querySelector("title")?.textContent,
    doi: doi ? decodeURIComponent(doi).trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, "") : undefined,
    pdfUrl: pdf ? globalThis.CiteMineCore.normalizePdfUrl(pdf, articleUrl, proxyConfig) : undefined,
  };
}

export function parseIeeePdfViewer(html, viewerUrl, expectedId, proxyConfig) {
  const viewer = new URL(viewerUrl);
  const realViewer = globalThis.CiteMineCore.unproxyUrl(viewerUrl, proxyConfig);
  if (realViewer.hostname !== "ieeexplore.ieee.org" ||
      realViewer.pathname !== '/stamp/stamp.jsp' || !expectedId || viewer.searchParams.get('arnumber') !== expectedId) return undefined;
  const document = new DOMParser().parseFromString(html, 'text/html');
  for (const frame of document.querySelectorAll('iframe[src]')) {
    try {
      const pdf = new URL(frame.getAttribute('src'), viewerUrl);
      const realPdf = globalThis.CiteMineCore.unproxyUrl(pdf.href, proxyConfig);
      if (pdf.protocol === 'https:' && pdf.origin === viewer.origin && realPdf.pathname === '/stampPDF/getPDF.jsp' && pdf.searchParams.get('arnumber') === expectedId) return pdf.href;
    } catch { /* invalid frame URL */ }
  }
  return undefined;
}
