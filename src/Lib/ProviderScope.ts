/**
 * Provider capability declarations: which DOIs each provider can handle.
 *
 * "publisher" type → only applies to listed publishers (e.g. wiley_tdm only
 *   works for Wiley DOIs).
 * "universal" type → applies to any DOI.
 *
 * This is a CODE-LEVEL declaration, not user configuration. Users control
 * order and enabled state via settings; PROVIDER_SCOPE only filters out
 * providers that fundamentally can't handle a given DOI's publisher.
 *
 * Publisher ids match the canonical ids produced by DoiPrefix.ts
 * (e.g. "wiley" covers all Wiley/Blackwell prefixes).
 */

export type ProviderScope = { type: "publisher"; publishers: readonly string[] } | { type: "universal" };

export const PROVIDER_SCOPE: Record<string, ProviderScope> = {
  // PDF source providers
  wiley_tdm: { type: "publisher", publishers: ["wiley"] },
  scihub: { type: "universal" },
  unpaywall: { type: "universal" },
  oa_direct: { type: "universal" },

  // FullText API providers (provider type field on FullTextProviderConfig)
  elsevier_api: { type: "publisher", publishers: ["elsevier"] },
  springer_api: { type: "publisher", publishers: ["springer"] },
  html_scraper: { type: "universal" },

  // Download providers
  browser_extension: { type: "universal" },
  fetch: { type: "universal" },
  browser: { type: "universal" },
};

/**
 * Returns true if this provider should be skipped for this DOI's publisher.
 * Universal providers and providers without a registered scope are never
 * skipped. Publisher-specific providers are skipped when the publisher is
 * unknown (null) or doesn't match the provider's declared scope.
 */
export function isScopeMismatch(provider: string, publisher: string | null): boolean {
  const scope = PROVIDER_SCOPE[provider];
  if (scope == null || scope.type === "universal") return false;
  if (publisher == null) return true;
  return !scope.publishers.includes(publisher);
}

/**
 * Startup validation:
 * (1) Every publisher referenced in PROVIDER_SCOPE must exist in the
 *     doi-prefixes registry — catches drift when PROVIDER_SCOPE adds a
 *     publisher without a matching prefix entry.
 * (2) Every registered provider name (passed in by the caller) must have a
 *     PROVIDER_SCOPE entry — catches drift when a new provider is added but
 *     forgotten in PROVIDER_SCOPE (which would silently default to universal,
 *     missing the chance to declare publisher-specificity).
 */
export function validateProviderScope(knownPublishers: Set<string>, registeredProviders: Set<string>): void {
  for (const [provider, scope] of Object.entries(PROVIDER_SCOPE)) {
    if (scope.type !== "publisher") continue;
    for (const pub of scope.publishers) {
      if (!knownPublishers.has(pub)) {
        throw new Error(
          `PROVIDER_SCOPE references publisher "${pub}" (via provider "${provider}") ` +
            `that is not in resources/doi-prefixes.json. Either add the publisher's ` +
            `prefixes or remove the reference.`,
        );
      }
    }
  }
  for (const provider of registeredProviders) {
    if (PROVIDER_SCOPE[provider] == null) {
      throw new Error(
        `Registered provider "${provider}" has no PROVIDER_SCOPE entry. ` +
          `Add it to src/Lib/ProviderScope.ts as either { type: "universal" } ` +
          `or { type: "publisher", publishers: [...] }.`,
      );
    }
  }
}
