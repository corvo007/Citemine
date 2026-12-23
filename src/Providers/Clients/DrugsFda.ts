/** openFDA Drugs@FDA client: application records by search term. Used by the Drugs@FDA database and the FDA label applicant lookup. */
import { z } from "zod";
import { NotFoundError } from "@/Lib/Errors/ApiError";
import { databaseJson } from "@/Providers/Domain/DatabaseShared";

const API = "https://api.fda.gov/drug/drugsfda.json";
const applicationSchema = z
  .object({
    application_number: z.string(),
    sponsor_name: z.string(),
    products: z
      .array(z.object({ brand_name: z.string(), marketing_status: z.string().optional() }).catchall(z.json()))
      .optional(),
  })
  .catchall(z.json());
const responseSchema = z.object({
  meta: z.object({ last_updated: z.string().optional(), results: z.object({ total: z.number().int() }) }),
  results: z.array(applicationSchema),
});

/** One page of applications; null when openFDA answers 404 (no match). */
export async function queryDrugsFda(search: string, offset: number, size: number, signal?: AbortSignal) {
  const url =
    API +
    "?" +
    new URLSearchParams({ search, skip: String(offset), limit: String(size), sort: "application_number:asc" });
  try {
    return { url, response: responseSchema.parse(await databaseJson(url, signal)) };
  } catch (error) {
    if (error instanceof NotFoundError) return { url, response: null };
    throw error;
  }
}

/** Application holders named by Drugs@FDA, in one request. Applications openFDA does not hold are absent. */
export async function getApplicationSponsors(
  applicationNumbers: string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  if (applicationNumbers.length === 0) return new Map();
  // A space separates OR terms in openFDA search; URLSearchParams would encode a literal "+".
  const terms = applicationNumbers.map((number) => JSON.stringify(number)).join(" ");
  const { response } = await queryDrugsFda(
    `application_number:(${terms})`,
    0,
    Math.min(applicationNumbers.length, 100),
    signal,
  );
  return new Map((response?.results ?? []).map((record) => [record.application_number, record.sponsor_name]));
}
