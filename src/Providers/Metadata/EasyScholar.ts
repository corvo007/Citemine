import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";

/** Raw easyScholar officialRank response (partial — only fields we use) */
export const easyScholarRankSchema = z.object({
  /** JCR Impact Factor (string like "48.5") */
  sciif: z.string().optional(),
  /** 5-year IF */
  sciif5: z.string().optional(),
  /** JCR SCI quartile: "Q1"-"Q4" */
  sci: z.string().optional(),
  /** JCI index */
  jci: z.string().optional(),
  /** 中科院基础版分区 (e.g. "综合性期刊1区") */
  sciBase: z.string().optional(),
  /** 中科院升级版分区 (e.g. "综合性期刊1区") */
  sciUp: z.string().optional(),
  /** 中科院升级版 Top */
  sciUpTop: z.string().optional(),
  /** 中科院预警 — presence indicates warning */
  sciwarn: z.string().optional(),
  /** SSCI quartile */
  ssci: z.string().optional(),
});
export type EasyScholarRank = z.infer<typeof easyScholarRankSchema>;

const easyScholarResponseSchema = z
  .object({
    code: z.number(),
    msg: z.string(),
    data: z
      .object({
        officialRank: z.object({
          all: z.record(z.string(), z.string()).nullable(),
        }),
      })
      .nullable(),
  })
  .passthrough();

const EASYSCHOLAR_API = "https://www.easyscholar.cc/open/getPublicationRank";

/**
 * Look up journal quality from easyScholar.
 * Rate limit: max 2 req/sec (enforced by caller via delay).
 */
export async function lookupEasyScholar(journalName: string, secretKey: string): Promise<EasyScholarRank | null> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        secretKey,
        publicationName: journalName,
      });

      const response = await http.fetch(`${EASYSCHOLAR_API}?${params.toString()}`, { timeout: 10_000 });
      if (!response.ok) {
        throw new Error(`easyScholar API error: ${response.status}`);
      }

      const body = easyScholarResponseSchema.parse(await response.json());

      // Distinguish "not found" (code 200 + null data) from API errors (code != 200)
      if (body.code !== 200) {
        throw new Error(`easyScholar business error: code=${body.code} msg=${body.msg}`);
      }
      if (body.data === null) {
        return null; // Journal not found — legitimate empty result
      }

      const raw = body.data.officialRank?.all;
      if (raw == null) return null;
      const rank: EasyScholarRank = {
        sciif: raw["sciif"],
        sciif5: raw["sciif5"],
        sci: raw["sci"],
        jci: raw["jci"],
        sciBase: raw["sciBase"],
        sciUp: raw["sciUp"],
        sciUpTop: raw["sciUpTop"],
        sciwarn: raw["sciwarn"],
        ssci: raw["ssci"],
      };
      return rank;
    },
    {
      label: `easyScholar:${journalName}`,
      attempts: 2,
      baseDelayMs: 1000,
      shouldRetry: (err) => !(err instanceof Error && err.name === "AbortError"),
    },
  );
}
