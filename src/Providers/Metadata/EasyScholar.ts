import { withRetry } from "@/Lib/Retry";

/** Raw easyScholar officialRank response (partial — only fields we use) */
export interface EasyScholarRank {
  /** JCR Impact Factor (string like "48.5") */
  sciif?: string;
  /** 5-year IF */
  sciif5?: string;
  /** JCR SCI quartile: "Q1"-"Q4" */
  sci?: string;
  /** JCI index */
  jci?: string;
  /** 中科院基础版分区 (e.g. "综合性期刊1区") */
  sciBase?: string;
  /** 中科院升级版分区 (e.g. "综合性期刊1区") */
  sciUp?: string;
  /** 中科院升级版 Top */
  sciUpTop?: string;
  /** 中科院预警 — presence indicates warning */
  sciwarn?: string;
  /** SSCI quartile */
  ssci?: string;
}

interface EasyScholarResponse {
  code: number;
  msg: string;
  data: {
    officialRank: {
      all: Record<string, string>;
    };
  } | null;
}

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

      const response = await fetch(`${EASYSCHOLAR_API}?${params.toString()}`, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) {
        throw new Error(`easyScholar API error: ${response.status}`);
      }

      const body = (await response.json()) as EasyScholarResponse;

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
    { label: `easyScholar:${journalName}`, attempts: 2, baseDelayMs: 1000 },
  );
}
