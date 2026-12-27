import { canShareSearchConfigWithReference, findReferenceProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { log } from "@/Lib/Logger";
import { getSettings } from "@/Services/Settings";
import type { ReferenceAdapter, ReferenceSourceConfig } from "@/Providers/References/Types";
import type { ReferenceProviderConfig } from "@/Types/ProviderSettings";

export interface ReferenceSource {
  name: ReferenceProviderConfig["provider"];
  adapter: ReferenceAdapter;
  /** The search source for the same service (only when owned by the exact same built-in or plugin principal). */
  config: ReferenceSourceConfig;
}

/** The enabled and currently loaded reference sources, in the order the settings give them. */
export function referenceSources(): ReferenceSource[] {
  const { referenceProviders, searchProviders } = getSettings().onlineSearch;
  const out: ReferenceSource[] = [];
  for (const p of referenceProviders) {
    if (!p.enabled) continue;
    const adapter = findReferenceProvider(p.provider);
    if (adapter == null) {
      log.warn({ module: "References" }, `Skipping unloaded reference provider "${p.provider}"`);
      continue;
    }
    out.push({
      name: p.provider,
      adapter,
      config: canShareSearchConfigWithReference(p.provider)
        ? searchProviders.find((s) => s.provider === p.provider)
        : undefined,
    });
  }
  return out;
}
