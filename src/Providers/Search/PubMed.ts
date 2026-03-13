import { withRetry } from "@/Lib/Retry";

/** Europe PMC result entry (covers both PubMed and preprint sources) */
export interface EuropePmcResult {
  id: string;
  source: string;
  pmid: string | null;
  doi: string | null;
  title: string;
  authorString: string;
  journalTitle: string | null;
  pubYear: string | null;
  citedByCount: number;
  abstractText: string | null;
  isOpenAccess: string;
  fullTextUrlList: { fullTextUrl: Array<{ url: string; documentStyle: string }> } | null;
}

interface EuropePmcResponse {
  hitCount: number;
  resultList?: { result?: EuropePmcResult[] };
}

const EPMC_BASE = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";

/**
 * Search PubMed/MEDLINE via Europe PMC REST API.
 * Europe PMC mirrors the full MEDLINE corpus and provides a clean JSON API
 * with abstracts — avoids NCBI's efetch XML parsing.
 */
export async function searchPubMed(query: string, limit: number): Promise<EuropePmcResult[]> {
  return searchEuropePmc(query, limit, "MED");
}

/** Shared Europe PMC search (reused by BioRxiv provider) */
export async function searchEuropePmc(query: string, limit: number, source: string): Promise<EuropePmcResult[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query: `${query} AND (SRC:${source})`,
        format: "json",
        pageSize: String(limit),
        resultType: "core",
      });

      const response = await fetch(`${EPMC_BASE}?${params.toString()}`, {
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        throw new Error(`Europe PMC API error: ${response.status} ${await response.text()}`);
      }

      const data = (await response.json()) as EuropePmcResponse;
      return data.resultList?.result ?? [];
    },
    { label: `Europe PMC search (${source})`, attempts: 2, baseDelayMs: 2000 },
  );
}
