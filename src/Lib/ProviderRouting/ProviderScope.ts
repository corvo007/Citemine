/**
 * Which DOIs a PDF source can resolve, read from its own schema: `.meta({ publishers: [...] })` on the
 * provider object limits it to those publishers (wiley_tdm only answers for Wiley DOIs); a source
 * without it applies to any DOI. Users still control order and enabled state in settings; this only
 * skips a source that cannot handle the DOI's publisher.
 *
 * Publisher ids match the canonical ids produced by DoiPrefix.ts (e.g. "wiley" covers all
 * Wiley/Blackwell prefixes).
 */

import type { z } from "zod";
import { getLivePdfSourceUnion, type PdfSourceProviderConfig } from "@/Types/ProviderSettings";
import { literalDiscriminator, providerSchema, servedPublishers } from "@/Lib/ProviderRouting/ProviderFields";

/**
 * True when this source should be skipped for this DOI's publisher: it declares publishers and the
 * DOI's publisher is unknown (null) or not among them.
 */
export function isScopeMismatch(provider: PdfSourceProviderConfig["provider"], publisher: string | null): boolean {
  const schema = providerSchema(getLivePdfSourceUnion(), provider);
  const publishers = schema != null ? servedPublishers(schema) : null;
  if (publishers == null) return false;
  if (publisher == null) return true;
  return !publishers.includes(publisher);
}

/** Validate candidate PDF source schemas before publishing them into live registries. */
export function validatePdfSourceSchemasScope(schemas: readonly z.ZodObject[], knownPublishers: Set<string>): void {
  for (const schema of schemas) {
    const providerId = literalDiscriminator(schema) ?? "unknown";
    for (const pub of servedPublishers(schema) ?? []) {
      if (!knownPublishers.has(pub)) {
        throw new Error(
          `PDF source "${providerId}" declares publisher "${pub}" that is not in ` +
            `resources/doi-prefixes.json. Either add the publisher's prefixes or fix its schema's publishers.`,
        );
      }
    }
  }
}

/** Startup / plugin-load check: every publisher a PDF source declares must exist in resources/doi-prefixes.json. */
export function validateProviderScope(knownPublishers: Set<string>): void {
  validatePdfSourceSchemasScope(getLivePdfSourceUnion().options, knownPublishers);
}
