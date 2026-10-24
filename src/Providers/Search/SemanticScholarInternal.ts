import { Impit, type ImpitResponse } from "impit";
import { CookieJar } from "tough-cookie";
import { z } from "zod";
import { ProviderError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";
import { getS2BrowserProfile, type S2BrowserProfile } from "@/Providers/Search/SemanticScholarBrowserProfile";
import { normalizeS2Paper, type S2Paper } from "@/Providers/Search/SemanticScholar";
import { mapInternalResultToS2Paper, parseS2InternalResults } from "@/Providers/Search/SemanticScholarInternalShared";
import {
  buildWafPayload,
  parseWafChallengeScript,
  takeMultipartPayload,
  type WafInputs,
} from "@/Providers/Search/SemanticScholarWaf";
import type { SearchAdapter } from "@/Providers/Search/types";

const S2_ORIGIN = "https://www.semanticscholar.org";
const S2_INTERNAL_SEARCH = `${S2_ORIGIN}/api/1/search`;
const S2_DOMAIN = "www.semanticscholar.org";
const S2_INTERNAL_MAX_PAGE_SIZE = 10;

const wafInputsSchema = z
  .object({
    challenge_type: z.string(),
    difficulty: z.number().int().positive(),
    challenge: z.object({ input: z.string() }).passthrough(),
  })
  .passthrough();

const wafVerifySchema = z.object({ token: z.string().min(1) }).passthrough();

interface InternalSearchOptions {
  timeoutMs: number;
  proxyUrl?: string;
  signal?: AbortSignal;
}

interface PageBootstrap {
  pageUrl: string;
  challengeUrl: string | undefined;
  uiVersion: string | undefined;
}

interface SessionOptions extends InternalSearchOptions {
  profile: S2BrowserProfile;
}

/**
 * Browserless Semantic Scholar web search.
 *
 * The WAF algorithm is adapted from pytr/xKiian; transport stays in-process
 * through the project's existing impit dependency, preserving SEA packaging.
 */
export async function searchS2Internal(
  query: string,
  limit: number,
  options: InternalSearchOptions,
): Promise<S2Paper[]> {
  const profile = await getS2BrowserProfile(options);
  try {
    return await searchWithProfile(query, limit, { ...options, profile });
  } catch (error) {
    options.signal?.throwIfAborted();
    if (!(error instanceof ProviderError) || error.details?.["wafAction"] !== "captcha") throw error;
    const refreshed = await getS2BrowserProfile(options, true);
    // A fresh token already failed. Retry only when the browser version has changed.
    if (refreshed.major === profile.major) throw error;
    log.info({ module: "S2Internal" }, `Retrying search with refreshed Chrome/${refreshed.major} profile`);
    return searchWithProfile(query, limit, { ...options, profile: refreshed });
  }
}

async function searchWithProfile(query: string, limit: number, options: SessionOptions): Promise<S2Paper[]> {
  options.signal?.throwIfAborted();
  log.debug({ module: "S2Internal" }, `Starting fresh WAF session with Chrome/${options.profile.major}`);
  const jar = new CookieJar();
  const client = new Impit({
    browser: "chrome142",
    cookieJar: jar,
    timeout: options.timeoutMs,
    proxyUrl: options.proxyUrl,
  });

  let bootstrap = await loadPageBootstrap(client, query, options);
  if (bootstrap.challengeUrl != null) {
    const token = await solveWafToken(client, bootstrap.challengeUrl, options);
    await jar.setCookie(
      `aws-waf-token=${token}; Domain=.semanticscholar.org; Path=/; Secure; SameSite=None`,
      S2_ORIGIN,
    );
    // A 202 interstitial contains the challenge but no application metadata.
    if (bootstrap.uiVersion == null || bootstrap.uiVersion.length === 0) {
      bootstrap = await loadPageBootstrap(client, query, options);
    }
  }

  return requestInternalSearch(client, bootstrap, query, limit, options);
}

async function loadPageBootstrap(client: Impit, query: string, options: SessionOptions): Promise<PageBootstrap> {
  const pageUrl = new URL("/search", S2_ORIGIN);
  pageUrl.searchParams.set("q", query);
  pageUrl.searchParams.set("sort", "relevance");

  const response = await client.fetch(pageUrl, {
    headers: pageHeaders(options.profile),
    timeout: options.timeoutMs,
    signal: options.signal,
  });
  const html = await response.text();
  ensureStatus("S2 internal bootstrap page", response, html.length, [200, 202]);

  const challengeUrl = extractChallengeUrl(html);
  const uiVersion = extractMetaContent(html, "s2-ui-version");

  if (challengeUrl == null && (uiVersion == null || uiVersion.length === 0)) {
    throw new Error(
      `S2 internal bootstrap metadata missing: challenge=${challengeUrl != null}, uiVersion=${uiVersion != null}`,
    );
  }
  if (challengeUrl != null) validateChallengeUrl(challengeUrl);

  return { pageUrl: pageUrl.toString(), challengeUrl, uiVersion };
}

async function solveWafToken(client: Impit, challengeUrl: string, options: SessionOptions): Promise<string> {
  const challengeResponse = await client.fetch(challengeUrl, {
    headers: wafHeaders(options.profile),
    timeout: options.timeoutMs,
    signal: options.signal,
  });
  const challengeScript = await challengeResponse.text();
  ensureStatus("S2 AWS WAF challenge.js", challengeResponse, challengeScript.length);

  const endpointBase = challengeUrl.slice(0, -"/challenge.js".length);
  const inputsResponse = await client.fetch(`${endpointBase}/inputs?client=browser`, {
    headers: wafHeaders(options.profile),
    timeout: options.timeoutMs,
    signal: options.signal,
  });
  const inputsText = await inputsResponse.text();
  ensureStatus("S2 AWS WAF inputs", inputsResponse, inputsText.length);
  const inputs = wafInputsSchema.parse(parseJson(inputsText, "S2 AWS WAF inputs")) as WafInputs;

  const parsedScript = parseWafChallengeScript(challengeScript);
  const payload = buildWafPayload(inputs, S2_DOMAIN, options.profile.userAgent, parsedScript);
  const multipartPayload = takeMultipartPayload(payload);
  const form = new FormData();
  form.append(parsedScript.solutionField, multipartPayload.solution);
  form.append(parsedScript.metadataField, multipartPayload.metadata);

  const verifyResponse = await client.fetch(`${endpointBase}/mp_verify`, {
    method: "POST",
    headers: wafHeaders(options.profile),
    body: form,
    timeout: options.timeoutMs,
    signal: options.signal,
  });
  const verifyText = await verifyResponse.text();
  ensureStatus("S2 AWS WAF mp_verify", verifyResponse, verifyText.length);
  return wafVerifySchema.parse(parseJson(verifyText, "S2 AWS WAF mp_verify")).token;
}

async function requestInternalSearch(
  client: Impit,
  bootstrap: PageBootstrap,
  query: string,
  limit: number,
  options: SessionOptions,
): Promise<S2Paper[]> {
  if (bootstrap.uiVersion == null || bootstrap.uiVersion.length === 0) {
    throw new Error("S2 internal bootstrap metadata missing after WAF verification: uiVersion=false");
  }
  const pageSize = clampInternalPageSize(limit);
  const payload = {
    queryString: query,
    page: 1,
    pageSize,
    sort: "relevance",
    authors: [],
    coAuthors: [],
    venues: [],
    yearFilter: null,
    requireViewablePdf: false,
    fieldsOfStudy: [],
    hydrateWithDdb: true,
    includeTldrs: true,
    performTitleMatch: true,
    includeBadges: true,
    getQuerySuggestions: false,
    cues: ["CitedByLibraryPaperCue", "CitesYourPaperCue", "CitesLibraryPaperCue"],
    includePdfVisibility: true,
  };

  const response = await client.fetch(S2_INTERNAL_SEARCH, {
    method: "POST",
    headers: searchHeaders(options.profile, bootstrap.uiVersion, bootstrap.pageUrl),
    body: JSON.stringify(payload),
    timeout: options.timeoutMs,
    signal: options.signal,
  });
  const text = await response.text();
  ensureStatus("S2 internal search", response, text.length);
  return parseS2InternalResults(parseJson(text, "S2 internal search")).slice(0, limit).map(mapInternalResultToS2Paper);
}

export function clampInternalPageSize(limit: number): number {
  return Math.max(1, Math.min(limit, S2_INTERNAL_MAX_PAGE_SIZE));
}

function commonBrowserHeaders(profile: S2BrowserProfile): Record<string, string> {
  return {
    Connection: "keep-alive",
    "sec-ch-ua-platform": '"Windows"',
    "User-Agent": profile.userAgent,
    "sec-ch-ua": profile.clientHints,
    "sec-ch-ua-mobile": "?0",
    Accept: "*/*",
    "Accept-Encoding": "gzip, deflate, br, zstd",
    "Accept-Language": "en-US,en;q=0.9",
  };
}

function pageHeaders(profile: S2BrowserProfile): Record<string, string> {
  return {
    ...commonBrowserHeaders(profile),
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8," +
      "application/signed-exchange;v=b3;q=0.7",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Dest": "document",
  };
}

function wafHeaders(profile: S2BrowserProfile): Record<string, string> {
  return {
    ...commonBrowserHeaders(profile),
    "Sec-Fetch-Site": "cross-site",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
  };
}

function searchHeaders(profile: S2BrowserProfile, uiVersion: string, referer: string): Record<string, string> {
  return {
    ...commonBrowserHeaders(profile),
    "Cache-Control": "no-cache,no-store,must-revalidate,max-age=-1",
    "X-S2-UI-Version": uiVersion,
    "X-S2-Client": "webapp-browser",
    "Content-Type": "application/json",
    Origin: S2_ORIGIN,
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
    Referer: referer,
  };
}

function validateChallengeUrl(value: string): void {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    !(url.hostname.endsWith(".awswaf.com") || url.hostname === "awswaf.com") ||
    !url.pathname.endsWith("/challenge.js")
  ) {
    throw new Error(`Unexpected S2 AWS WAF challenge URL: ${url.origin}${url.pathname}`);
  }
}

function extractChallengeUrl(html: string): string | undefined {
  for (const match of html.matchAll(/<script\b[^>]*>/gi)) {
    const src = extractHtmlAttribute(match[0], "src");
    if (src != null && src.includes(".awswaf.com/") && src.endsWith("/challenge.js")) return src;
  }
  return undefined;
}

function extractMetaContent(html: string, expectedName: string): string | undefined {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (extractHtmlAttribute(match[0], "name") === expectedName) {
      return extractHtmlAttribute(match[0], "content");
    }
  }
  return undefined;
}

function extractHtmlAttribute(tag: string, attribute: string): string | undefined {
  const escaped = attribute.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\s*=\\s*["']([^"']+)["']`, "i").exec(tag)?.[1];
}

function parseJson(text: string, stage: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${stage} returned invalid JSON (${text.length} bytes)`, { cause: error });
  }
}

function ensureStatus(
  stage: string,
  response: ImpitResponse,
  bodyLength: number,
  allowed: readonly number[] = [200],
): void {
  if (!allowed.includes(response.status)) {
    const wafAction = response.headers.get("x-amzn-waf-action");
    const reason = wafAction === "captcha" ? "; AWS WAF CAPTCHA required" : "";
    throw new ProviderError(
      `${stage} failed: HTTP ${response.status}${reason} (${bodyLength} bytes)`,
      "semantic_scholar_internal",
      wafAction !== "captcha",
      { stage, upstreamStatus: response.status, wafAction },
    );
  }
}

export const adapter: SearchAdapter<"semantic_scholar_internal"> = {
  async search(config, _plan, plain, limit, signal) {
    const proxyUrl = config.proxyUrl.length > 0 ? config.proxyUrl : undefined;
    return (
      await searchS2Internal(plain, limit, {
        timeoutMs: config.timeoutMs,
        proxyUrl,
        signal,
      })
    ).map(normalizeS2Paper);
  },
};
