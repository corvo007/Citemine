import { getReferenceProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { getSettings } from "@/Services/Settings";
import type { ReferenceAdapter, ReferenceSourceConfig } from "@/Providers/References/Types";
import type { ReferenceProviderConfig } from "@/Types/ProviderSettings";

export interface ReferenceSource {
  name: ReferenceProviderConfig["provider"];
  adapter: ReferenceAdapter;
  /** The search source for the same service: its key, proxy and timeout. One account per service. */
  config: ReferenceSourceConfig;
}

/** The enabled reference sources, in the order the settings give them. */
export function referenceSources(): ReferenceSource[] {
  const { referenceProviders, searchProviders } = getSettings().onlineSearch;
  return referenceProviders
    .filter((p) => p.enabled)
    .map((p) => ({
      name: p.provider,
      adapter: getReferenceProvider(p.provider),
      config: searchProviders.find((s) => s.provider === p.provider),
    }));
}
