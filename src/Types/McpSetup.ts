import { z } from "zod";

export const mcpClientIdSchema = z.enum([
  "claude-code",
  "claude-desktop",
  "codex",
  "opencode",
  "cursor",
  "gemini-cli",
  "antigravity",
  "zed",
  "vscode",
  "windsurf",
]);
export type McpClientId = z.infer<typeof mcpClientIdSchema>;

export const mcpClientStateSchema = z.enum(["not_configured", "configured", "outdated", "conflict", "invalid_config"]);
export type McpClientState = z.infer<typeof mcpClientStateSchema>;

export const mcpInvocationSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()).optional(),
});
export type McpInvocation = z.infer<typeof mcpInvocationSchema>;

export const mcpClientInfoSchema = z.object({
  id: mcpClientIdSchema,
  name: z.string().min(1),
  configPath: z.string().min(1),
  installed: z.boolean(),
  state: mcpClientStateSchema,
  /** Current command/args found under `citemine` when configured/outdated/conflict. */
  existingCommand: z.string().nullable(),
  error: z.string().nullable(),
});
export type McpClientInfo = z.infer<typeof mcpClientInfoSchema>;

export const mcpUnavailableReasonSchema = z.enum(["remote", "container", "translocated"]);
export type McpUnavailableReason = z.infer<typeof mcpUnavailableReasonSchema>;

export const mcpClientsResponseSchema = z.object({
  available: z.boolean(),
  unavailableReason: mcpUnavailableReasonSchema.nullable(),
  invocation: mcpInvocationSchema,
  /** Standard `mcpServers` JSON snippet for manual copy into any unlisted AI client. */
  standardConfigJson: z.string(),
  clients: z.array(mcpClientInfoSchema),
});
export type McpClientsResponse = z.infer<typeof mcpClientsResponseSchema>;

export const mcpClientsActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("install"),
      clientIds: z.array(mcpClientIdSchema).min(1),
      /** Overwrite conflicting custom `citemine` entries when explicitly confirmed by the user. */
      force: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      action: z.literal("uninstall"),
      clientIds: z.array(mcpClientIdSchema).min(1),
      /** Remove conflicting custom `citemine` entries when explicitly confirmed by the user. */
      force: z.boolean().default(false),
    })
    .strict(),
]);
export type McpClientsAction = z.infer<typeof mcpClientsActionSchema>;

export const mcpClientActionOutcomeSchema = z.object({
  id: mcpClientIdSchema,
  ok: z.boolean(),
  status: z.enum(["installed", "updated", "uninstalled", "unchanged", "conflict", "error"]),
  backupPath: z.string().nullable(),
  error: z.string().nullable(),
});
export type McpClientActionOutcome = z.infer<typeof mcpClientActionOutcomeSchema>;

export const mcpClientsActionResponseSchema = z.object({
  outcomes: z.array(mcpClientActionOutcomeSchema),
  clients: z.array(mcpClientInfoSchema),
});
export type McpClientsActionResponse = z.infer<typeof mcpClientsActionResponseSchema>;
