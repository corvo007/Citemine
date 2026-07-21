import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import { searchTrialsBodySchema, getTrialBodySchema } from "@/Types/Domain";
import { searchTrials, getTrial } from "@/Providers/Domain/ClinicalTrials";

/**
 * Domain-database routes — live structured queries against external DBs (ClinicalTrials.gov, …).
 *
 * These are NOT persisted or embedded: every call hits the source API fresh (the data mutates).
 * Consumers (MCP tools, DR agent tools, quick-search UI) render the structured results and cite
 * by canonical id + access date. See docs/plans/2026-07-20-domain-database-integration-design.md.
 */
export const domainRoute = new Hono();

domainRoute.post(
  "/clinical-trials/search",
  describeRoute({
    tags: ["Domain"],
    summary: "Search ClinicalTrials.gov (live) by condition/intervention/term + phase/status filters",
    responses: { 200: { description: "Trial summaries" }, 400: { description: "No query term / invalid filter" } },
  }),
  zValidator("json", searchTrialsBodySchema),
  async (c) => {
    const body = c.req.valid("json");
    const trials = await searchTrials(body, c.req.raw.signal);
    return c.json({ trials });
  },
);

domainRoute.post(
  "/clinical-trials/detail",
  describeRoute({
    tags: ["Domain"],
    summary: "Fetch one trial's full record + posted results (live) by NCT id",
    responses: { 200: { description: "Trial detail, or null if not found" } },
  }),
  zValidator("json", getTrialBodySchema),
  async (c) => {
    const body = c.req.valid("json");
    const trial = await getTrial(body.nctId, c.req.raw.signal);
    return c.json({ trial });
  },
);
