import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { RateLimitError } from "@/Lib/Errors/ApiError";
import { parseRetryAfter } from "@/Lib/Concurrency/Retry";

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
  /** ESCI quartile (Clarivate unified JCR Q1-Q4 since 2024) */
  esci: z.string().optional(),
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
/** The business code easyScholar answers when requests come too fast ("请求频繁，请稍后再试") */
const TOO_FREQUENT_CODE = 40006;

/**
 * Look up journal quality from easyScholar: one request, not retried here. easyScholar publishes no
 * rate limit; when it applies one it answers HTTP 429 or code 40006, thrown as RateLimitError (with the
 * Retry-After wait when one is sent). The caller paces the requests and retries them
 * (JournalQuality.ts): the pace is shared by every lookup, so a refusal must slow all of them.
 */
export async function lookupEasyScholar(
  journalName: string,
  secretKey: string,
  signal?: AbortSignal,
): Promise<EasyScholarRank | null> {
  const params = new URLSearchParams({
    secretKey,
    publicationName: journalName,
  });

  const response = await http.fetch(`${EASYSCHOLAR_API}?${params.toString()}`, { timeout: 10_000, signal });
  const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
  const tooFrequent = (reason: string) =>
    new RateLimitError(
      `easyScholar rate limit: ${reason}`,
      "easyscholar",
      retryAfterMs != null ? { retryAfterMs } : {},
    );
  if (response.status === 429) throw tooFrequent("HTTP 429");
  if (!response.ok) {
    throw new Error(`easyScholar API error: ${response.status}`);
  }

  const body = easyScholarResponseSchema.parse(await response.json());

  // Distinguish "not found" (code 200 + null data) from API errors (code != 200)
  if (body.code === TOO_FREQUENT_CODE) throw tooFrequent(`code=${body.code} msg=${body.msg}`);
  if (body.code !== 200) {
    throw new Error(`easyScholar business error: code=${body.code} msg=${body.msg}`);
  }
  if (body.data === null) {
    return null; // Journal not found — legitimate empty result
  }

  const raw = body.data.officialRank?.all;
  if (raw == null) return null;
  return easyScholarRankSchema.parse(raw);
}
