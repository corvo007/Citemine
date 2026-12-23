import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { BadRequestError, ProviderError, RateLimitError } from "@/Lib/Errors/ApiError";
import { isUpstreamParseError, wrapUpstreamParseError } from "./DatabaseShared";
import { withRetry } from "@/Lib/Concurrency/Retry";
import {
  drugIdentitySchema,
  rxNormConceptSchema,
  rxNormIngredientGroupSchema,
  type DrugIdentity,
  type RxNormConcept,
  type RxNormIngredientGroup,
} from "@/Types/Domain";

/**
 * RxNorm identity normalizer.
 *
 * RxNorm is deliberately not exposed as an Agent tool and is never a report reference. It resolves
 * user-entered ingredient/brand/product names into a typed identity that openFDA can query with the
 * correct concept scope. An ingredient RxCUI is NOT assumed to equal openFDA's product-level RxCUIs.
 */

const RXNORM_BASE = "https://rxnav.nlm.nih.gov/REST";
const BRAND_DOSAGE_FORM_SUFFIX =
  /\s+(?:ODT|ER|XR|SR|CR|DR|IR|LA|XL|CD|EC|HFA|IV|IM|SC|SQ|SL|DT|MR|PR|TR|SA|MD|FC|FCT|Oral|Tablets?|Capsules?|Injection|Solution|Suspension|Cream|Gel|Ointment|Patch|Spray|Inhaler)$/iu;
const OPENFDA_PRODUCT_RXCUI_TTYS = new Set(["SCD"]);
const OPENFDA_UNSUPPORTED_PRODUCT_TTYS = new Set([
  "SBD",
  "SCDC",
  "SBDC",
  "SCDF",
  "SBDF",
  "SCDG",
  "SBDG",
  "GPCK",
  "BPCK",
  "PSN",
]);

const rawRxcuiResponseSchema = z.object({
  idGroup: z.object({ rxnormId: z.array(z.string()).optional() }).optional(),
});

const rawConceptSchema = z.object({
  rxcui: z.string(),
  name: z.string(),
  tty: z.string(),
});

const rawPropertiesResponseSchema = z.object({ properties: rawConceptSchema.optional() });

const rawRelatedResponseSchema = z.object({
  relatedGroup: z
    .object({
      conceptGroup: z
        .array(
          z.object({
            tty: z.string().optional(),
            conceptProperties: z.array(rawConceptSchema).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

const rawApproximateResponseSchema = z.object({
  approximateGroup: z
    .object({
      candidate: z
        .array(
          z.object({
            rxcui: z.string(),
            score: z.union([z.string(), z.number()]).optional(),
            rank: z.union([z.string(), z.number()]).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

async function throwRxNormError(response: Awaited<ReturnType<typeof http.fetch>>, context: string): Promise<never> {
  const body = (await response.text()).slice(0, 300);
  if (response.status === 429) throw new RateLimitError(`RxNorm ${context} rate-limited`, "rxnorm");
  if (response.status === 408) {
    throw new ProviderError(`RxNorm ${context} timed out: ${response.status} ${body}`, "rxnorm", true);
  }
  if (response.status >= 400 && response.status < 500) {
    throw new BadRequestError(`RxNorm ${context} rejected: ${response.status} ${body}`);
  }
  throw new ProviderError(`RxNorm ${context} error: ${response.status} ${body}`, "rxnorm", true);
}

async function fetchJson(url: string, context: string, signal?: AbortSignal): Promise<unknown> {
  return withRetry(
    async () => {
      const response = await http.fetch(url, {
        headers: { Accept: "application/json" },
        timeout: 15_000,
        signal,
      });
      if (!response.ok) await throwRxNormError(response, context);
      try {
        return (await response.json()) as unknown;
      } catch (err) {
        if (isUpstreamParseError(err)) throw wrapUpstreamParseError("rxnorm", `RxNorm ${context}`, err);
        throw err;
      }
    },
    { label: `RxNorm ${context}`, attempts: 2, baseDelayMs: 1000, signal },
  );
}

function toConcept(raw: z.infer<typeof rawConceptSchema>): RxNormConcept {
  return rxNormConceptSchema.parse({ rxcui: raw.rxcui, name: raw.name, tty: raw.tty });
}

function dedupeConcepts(concepts: RxNormConcept[]): RxNormConcept[] {
  const seen = new Set<string>();
  return concepts.filter((concept) => {
    if (seen.has(concept.rxcui)) return false;
    seen.add(concept.rxcui);
    return true;
  });
}

async function getConcept(rxcui: string, signal?: AbortSignal): Promise<RxNormConcept | null> {
  const raw = rawPropertiesResponseSchema.parse(
    await fetchJson(`${RXNORM_BASE}/rxcui/${encodeURIComponent(rxcui)}/properties.json`, `properties ${rxcui}`, signal),
  );
  return raw.properties != null ? toConcept(raw.properties) : null;
}

interface IngredientRelations {
  ingredients: RxNormConcept[];
  preciseIngredients: RxNormConcept[];
}

async function getIngredientRelations(rxcui: string, signal?: AbortSignal): Promise<IngredientRelations> {
  const raw = rawRelatedResponseSchema.parse(
    await fetchJson(
      `${RXNORM_BASE}/rxcui/${encodeURIComponent(rxcui)}/related.json?tty=IN+PIN`,
      `ingredients ${rxcui}`,
      signal,
    ),
  );
  const groups = raw.relatedGroup?.conceptGroup ?? [];
  const ingredients = groups
    .filter((group) => group.tty === "IN")
    .flatMap((group) => group.conceptProperties ?? [])
    .map(toConcept);
  const preciseIngredients = groups
    .filter((group) => group.tty === "PIN")
    .flatMap((group) => group.conceptProperties ?? [])
    .map(toConcept);
  return {
    ingredients: dedupeConcepts(ingredients),
    preciseIngredients: dedupeConcepts(preciseIngredients),
  };
}

async function getIngredientGroups(
  matchedConcept: RxNormConcept,
  signal?: AbortSignal,
): Promise<RxNormIngredientGroup[]> {
  const direct = await getIngredientRelations(matchedConcept.rxcui, signal);
  const baseIngredients =
    direct.ingredients.length > 0 ? direct.ingredients : matchedConcept.tty === "IN" ? [matchedConcept] : [];

  if (baseIngredients.length === 0 && matchedConcept.tty === "PIN") {
    return [rxNormIngredientGroupSchema.parse({ ingredient: matchedConcept, preciseIngredients: [matchedConcept] })];
  }

  return Promise.all(
    baseIngredients.map(async (ingredient) => {
      const preciseIngredients =
        matchedConcept.tty === "PIN"
          ? [matchedConcept]
          : ingredient.rxcui === matchedConcept.rxcui
            ? direct.preciseIngredients
            : (await getIngredientRelations(ingredient.rxcui, signal)).preciseIngredients;
      return rxNormIngredientGroupSchema.parse({
        ingredient,
        preciseIngredients: dedupeConcepts(preciseIngredients),
      });
    }),
  );
}

async function approximateSuggestions(name: string, signal?: AbortSignal): Promise<RxNormConcept[]> {
  const qs = new URLSearchParams({ term: name, maxEntries: "5", option: "1" });
  const raw = rawApproximateResponseSchema.parse(
    await fetchJson(`${RXNORM_BASE}/approximateTerm.json?${qs.toString()}`, `approximate ${name}`, signal),
  );
  const ids = [...new Set((raw.approximateGroup?.candidate ?? []).map((candidate) => candidate.rxcui))];
  const concepts = await Promise.all(ids.map((id) => getConcept(id, signal)));
  return dedupeConcepts(concepts.filter((concept): concept is RxNormConcept => concept != null));
}

/** Resolve an exact/normalized RxNorm concept. Near matches are suggestions only and are never picked silently. */
export async function resolveDrugIdentity(name: string, signal?: AbortSignal): Promise<DrugIdentity | null> {
  const inputName = name.trim();
  if (inputName.length === 0) throw new BadRequestError("Drug name is required");

  const lookupExactIds = async (term: string): Promise<string[]> => {
    const qs = new URLSearchParams({ name: term, search: "2" });
    const raw = rawRxcuiResponseSchema.parse(
      await fetchJson(`${RXNORM_BASE}/rxcui.json?${qs.toString()}`, `resolve ${term}`, signal),
    );
    return [...new Set(raw.idGroup?.rxnormId ?? [])];
  };

  let ids = await lookupExactIds(inputName);
  let concepts: RxNormConcept[] = [];

  if (ids.length === 0) {
    // FDA brand names often carry a trailing dosage-form/release modifier (e.g. "Nurtec ODT")
    // that RxNorm omits from its BN concept ("Nurtec"). Accept only a unique exact BN match.
    const stem = inputName.replace(BRAND_DOSAGE_FORM_SUFFIX, "").trim();
    if (stem.length > 0 && stem !== inputName) {
      const stemIds = await lookupExactIds(stem);
      if (stemIds.length === 1 && stemIds[0] != null) {
        const stemConcept = await getConcept(stemIds[0], signal);
        if (stemConcept != null && stemConcept.tty === "BN") {
          ids = stemIds;
          concepts = [stemConcept];
        }
      }
    }
  }

  if (ids.length === 0) {
    const suggestions = await approximateSuggestions(inputName, signal);
    if (suggestions.length === 0) return null;
    throw new BadRequestError(
      `RxNorm could not resolve "${inputName}" exactly. Retry with one of: ${suggestions
        .map((concept) => `${concept.name} (${concept.tty}, RxCUI ${concept.rxcui})`)
        .join("; ")}`,
      { suggestions },
    );
  }

  if (concepts.length === 0) {
    concepts = (await Promise.all(ids.map((id) => getConcept(id, signal)))).filter(
      (concept): concept is RxNormConcept => concept != null,
    );
  }
  if (concepts.length !== 1) {
    throw new BadRequestError(
      `RxNorm returned ${concepts.length} exact concepts for "${inputName}"; specify an unambiguous ingredient, brand, or product name.`,
      { concepts },
    );
  }

  const matchedConcept = concepts[0];
  if (matchedConcept == null)
    throw new ProviderError(`RxNorm concept ${ids[0] ?? "unknown"} has no properties`, "rxnorm", false);
  if (OPENFDA_UNSUPPORTED_PRODUCT_TTYS.has(matchedConcept.tty)) {
    throw new BadRequestError(
      `RxNorm resolved "${inputName}" to ${matchedConcept.tty} (${matchedConcept.name}), a concept level that openFDA does not reliably index by RxCUI. Use a complete generic clinical drug name (SCD, including strength and dose form) for product scope, or a brand name for brand-wide scope.`,
      { matchedConcept },
    );
  }
  const ingredientGroups = await getIngredientGroups(matchedConcept, signal);
  const relatedIngredients = dedupeConcepts(
    ingredientGroups.flatMap((group) => [group.ingredient, ...group.preciseIngredients]),
  );
  const ingredients =
    relatedIngredients.length > 0
      ? relatedIngredients
      : matchedConcept.tty === "IN" || matchedConcept.tty === "PIN"
        ? [matchedConcept]
        : [];

  const identity: DrugIdentity =
    matchedConcept.tty === "BN"
      ? {
          inputName,
          matchedConcept,
          ingredientGroups,
          ingredients,
          queryScope: "brand",
          openFdaSearchField: "brand_name",
          openFdaSearchTerm: matchedConcept.name,
        }
      : OPENFDA_PRODUCT_RXCUI_TTYS.has(matchedConcept.tty)
        ? {
            inputName,
            matchedConcept,
            ingredientGroups,
            ingredients,
            queryScope: "product",
            openFdaSearchField: "product_rxcui",
            openFdaSearchTerm: matchedConcept.rxcui,
          }
        : {
            inputName,
            matchedConcept,
            ingredientGroups,
            ingredients,
            queryScope: "ingredient",
            openFdaSearchField: "generic_name",
            openFdaSearchTerm: matchedConcept.name,
          };

  return drugIdentitySchema.parse(identity);
}
