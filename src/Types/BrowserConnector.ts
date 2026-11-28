import { z } from "zod";

/** POST /api/browser-connector/pairings: revoke every paired browser. */
export const connectorPairingsActionSchema = z.object({ action: z.literal("clear") });
export type ConnectorPairingsAction = z.infer<typeof connectorPairingsActionSchema>;
