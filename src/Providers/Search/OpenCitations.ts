import { z } from "zod";
import { parseEach } from "@/Lib/ParseEach";
import { http } from "@/Lib/HttpClient";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { ProviderError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { getCrossRefWorksByDoi } from "@/Providers/Clients/CrossRef";
import type { NormalizedPaper } from "@/Types/Retrieval";

const CitationSchema = z.object({ citing: z.string(), cited: z.string() }).passthrough();

/** Incoming citation edges from OpenCitations, enriched independently through Crossref. */
export async function getOpenCitationsCitations(
  doi: string,
  limit: number,
  signal?: AbortSignal,
): Promise<NormalizedPaper[]> {
  const max = Math.min(z.number().int().positive().parse(limit), 100);
  const edges = await withRetry(
    async () => {
      const response = await http.fetch(
        `https://api.opencitations.net/index/v2/citations/doi:${encodeURIComponent(doi)}`,
        { timeout: 15_000, signal },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProviderError(`OpenCitations: HTTP ${response.status}`, "opencitations", response.status >= 500, {
          upstreamStatus: response.status,
        });
      }
      return parseEach(CitationSchema, z.array(z.unknown()).parse(await response.json()), "OpenCitations");
    },
    { label: "OpenCitations citations", attempts: 2, signal },
  );
  signal?.throwIfAborted();
  if (edges.length === 0) return [];
  const dois = [
    ...new Set(
      edges.flatMap((edge) =>
        edge.citing
          .split(/\s+/)
          .filter((id) => /^doi:10\.\d{4,9}\//i.test(id))
          .map((id) => id.slice(4).toLowerCase()),
      ),
    ),
  ].slice(0, max);
  if (dois.length === 0) {
    throw new ProviderError("OpenCitations found citing works, but none has a resolvable DOI.", "opencitations", false);
  }
  const papers = await getCrossRefWorksByDoi(dois, signal);
  signal?.throwIfAborted();
  if (papers.length < dois.length) {
    log.warn(
      { module: "OpenCitations", requested: dois.length, resolved: papers.length },
      "Partial citing-paper metadata",
    );
  }
  return papers.map((paper) => ({ ...paper, sources: ["opencitations", "crossref"] }));
}
