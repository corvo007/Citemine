/**
 * Built-in API-based full-text adapters for major publishers (Elsevier & Springer Nature).
 * API keys are read from provider config (DB-backed Settings), NOT from env vars.
 *
 * Both Elsevier and Springer APIs return full XML with sections, figures, and references.
 * XML is parsed with fast-xml-parser (not hand-written regex).
 */

import { http } from "@/Lib/HttpClient";
import type { FullTextAdapter, FullTextResult } from "./Types";
import { parseElsevierXml } from "@/Providers/FullText/ElsevierXml";
import { parseSpringerContent } from "@/Providers/FullText/JatsXml";
import { sectionsToMarkdown } from "@/Providers/FullText/PublisherXml";

export const elsevierFullTextAdapter: FullTextAdapter<"elsevier_api"> = {
  rules: [
    {
      domains: ["sciencedirect.com", "cell.com", "thelancet.com"],
      doiPrefixes: ["10.1016"],
      priority: 1,
      endpoint: "https://api.elsevier.com/content/article",
    },
  ],
  async extract({ doi, providerConfig, endpoint, timeoutMs, signal }) {
    return extractFromElsevier(doi, endpoint, providerConfig.apiKey, providerConfig.insttoken, timeoutMs, signal);
  },
};

export const springerFullTextAdapter: FullTextAdapter<"springer_api"> = {
  rules: [
    {
      domains: ["nature.com", "springer.com"],
      doiPrefixes: ["10.1007", "10.1038"],
      priority: 1,
      endpoint: "https://api.springernature.com/openaccess/jats",
    },
  ],
  async extract({ doi, providerConfig, endpoint, timeoutMs, signal }) {
    return extractFromSpringer(doi, endpoint, providerConfig.apiKey, timeoutMs, signal);
  },
};

async function extractFromElsevier(
  doi: string,
  endpoint: string,
  apiKey: string,
  insttoken: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<FullTextResult> {
  if (apiKey.length === 0) return { success: false, error: "Elsevier API key not configured" };

  try {
    const url = `${endpoint}/doi/${doi}`;
    const headers: Record<string, string> = { "X-ELS-APIKey": apiKey, Accept: "text/xml" };
    if (insttoken.length > 0) headers["X-ELS-Insttoken"] = insttoken;

    const response = await http.fetch(url, { headers, timeout: timeoutMs, signal });
    if (!response.ok) return { success: false, error: `Elsevier API: ${response.status}` };
    return { success: true, content: parseElsevierXml(await response.text(), url) };
  } catch (err) {
    signal?.throwIfAborted();
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function extractFromSpringer(
  doi: string,
  endpoint: string,
  apiKey: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<FullTextResult> {
  if (apiKey.length === 0) return { success: false, error: "Springer API key not configured" };

  try {
    const url = `${endpoint}?q=doi:${doi}&api_key=${apiKey}`;
    const response = await http.fetch(url, { timeout: timeoutMs, signal });
    if (!response.ok) return { success: false, error: `Springer API: ${response.status}` };

    const xml = await response.text();
    const { title, abstract, sections, figures, references } = parseSpringerContent(xml, doi);

    return {
      success: true,
      content: {
        title,
        abstract,
        sections,
        figures,
        references,
        source: "api",
        sourceUrl: `${endpoint}?q=doi:${doi}`,
        markdown: sectionsToMarkdown(sections, abstract),
      },
    };
  } catch (err) {
    signal?.throwIfAborted();
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
