import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import {
  searchTrialsBodySchema,
  getTrialBodySchema,
  getDrugLabelBodySchema,
  getDrugSafetyBodySchema,
} from "@/Types/Domain";
import { searchTrialPage, getTrial } from "@/Providers/Domain/ClinicalTrials";
import { lookupDrugLabel, lookupDrugSafety } from "@/Providers/Domain/OpenFda";
import { searchDatabase, readDatabase, getDatabaseGuide } from "@/Providers/Domain/Databases";
import { databaseSearchSchema, databaseReadSchema } from "@/Types/Database";

/**
 * Domain-database routes — live structured queries against external DBs (ClinicalTrials.gov, …).
 *
 * These are NOT persisted or embedded: every call hits the source API fresh (the data mutates).
 * Consumers (MCP tools, DR agent tools, quick-search UI) render the structured results and cite
 * by canonical id + access date. See docs/plans/2026-07-20-domain-database-integration-design.md.
 */
export const domainRoute = new Hono();

domainRoute.get("/databases/guide", (c) => c.json({ guide: getDatabaseGuide() }));
domainRoute.post("/databases/search", zValidator("json", databaseSearchSchema), async (c) =>
  c.json(await searchDatabase(c.req.valid("json"), c.req.raw.signal)),
);
domainRoute.post("/databases/read", zValidator("json", databaseReadSchema), async (c) =>
  c.json(await readDatabase(c.req.valid("json"), c.req.raw.signal)),
);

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
    return c.json(await searchTrialPage(body, c.req.raw.signal));
  },
);

domainRoute.post(
  "/fda/drug-label",
  describeRoute({
    tags: ["Domain"],
    summary: "Resolve a drug name to FDA SPL candidates, or fetch one explicitly selected label set",
    responses: {
      200: { description: "Candidate list, one complete selected label, or not-found result" },
      422: { description: "Invalid name/setId/section selection" },
    },
  }),
  zValidator("json", getDrugLabelBodySchema),
  async (c) => {
    const body = c.req.valid("json");
    const result = await lookupDrugLabel(body, c.req.raw.signal);
    return c.json({ result });
  },
);

domainRoute.post(
  "/fda/drug-safety",
  describeRoute({
    tags: ["Domain"],
    summary: "Fetch a descriptive openFDA FAERS spontaneous-report signal summary for a drug",
    responses: {
      200: { description: "Frozen-ready FAERS aggregate, or null when no matching reports exist" },
      422: { description: "Invalid drug name or date range" },
    },
  }),
  zValidator("json", getDrugSafetyBodySchema),
  async (c) => {
    const body = c.req.valid("json");
    const summary = await lookupDrugSafety(body, c.req.raw.signal);
    return c.json({ summary });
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
