import { z } from "zod";
import { llmRoleNameSchema } from "@/Types/ModelRoles";

/**
 * One setting a run is missing, as the start-time check finds it. The client words each in the
 * interface language and links it to the settings section that fixes it; the error text keeps an
 * English line for the CLI and MCP. Kept free of backend imports so the client can use it too.
 */
export const preflightProblemSchema = z.discriminatedUnion("kind", [
  /** Roles the run calls that have no model. */
  z.object({ kind: z.literal("rolesWithoutModel"), roles: z.array(llmRoleNameSchema).min(1) }),
  /** A role whose model's service has no address or no key. */
  z.object({ kind: z.literal("roleServiceIncomplete"), role: llmRoleNameSchema }),
  /** A role whose model belongs to a service the user switched off. */
  z.object({ kind: z.literal("roleServiceDisabled"), role: llmRoleNameSchema, service: z.string() }),
  z.object({ kind: z.literal("noLlmService") }),
  z.object({ kind: z.literal("serviceUnconfigured"), service: z.enum(["embedding", "reranker"]) }),
  z.object({ kind: z.literal("serviceDown"), service: z.enum(["embedding", "reranker"]), reason: z.string() }),
  /** Online runs need at least one enabled entry in each of these lists. */
  z.object({ kind: z.literal("noneEnabled"), list: z.enum(["search", "download", "pdfSource", "fullText", "ocr"]) }),
]);
export type PreflightProblem = z.infer<typeof preflightProblemSchema>;

/** The error details of a run refused before it started: everything it is missing. */
export const preflightRefusalDetailsSchema = z.object({ problems: z.array(preflightProblemSchema).min(1) });
