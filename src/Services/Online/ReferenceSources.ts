import { getReferenceProvider } from "@/Lib/ProviderRegistry";
import { getSettings } from "@/Services/Settings";
import type { ReferenceAdapter } from "@/Providers/References/Types";
import type { ReferenceProviderConfig } from "@/Types/Settings";

export interface ReferenceSource {
  name: ReferenceProviderConfig["provider"];
  adapter: ReferenceAdapter;
  /** The key set for this service under the search sources; one account per service. */
  apiKey: string | undefined;
}

/** The enabled reference sources, in the order the settings give them. */
export function referenceSources(): ReferenceSource[] {
  const { referenceProviders, searchProviders } = getSettings().onlineSearch;
  return referenceProviders
    .filter((p) => p.enabled)
    .map((p) => {
      const search = searchProviders.find((s) => s.provider === p.provider);
      const apiKey = search != null && "apiKey" in search ? search.apiKey : undefined;
      return {
        name: p.provider,
        adapter: getReferenceProvider(p.provider),
        apiKey: apiKey != null && apiKey.length > 0 ? apiKey : undefined,
      };
    });
}
