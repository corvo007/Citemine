import { z } from "zod";

/**
 * One field a request failed validation on, as the API's 422 details list it (Lib/Server/Validator.ts):
 * the dotted path, the English message, Zod's issue code and, where Zod gives them, the bound or the
 * expected type or format, so a client can word it in its own language. Free of backend imports.
 */
export const validationIssueSchema = z.object({
  path: z.string(),
  message: z.string(),
  code: z.string(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  inclusive: z.boolean().optional(),
  origin: z.string().optional(),
  expected: z.string().optional(),
  format: z.string().optional(),
});
export type ValidationIssue = z.infer<typeof validationIssueSchema>;

export const validationDetailsSchema = z.object({ issues: z.array(validationIssueSchema).min(1), count: z.number() });
