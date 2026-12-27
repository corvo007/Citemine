import { z } from "zod";

export const queryGroupSchema = z.object({ id: z.string(), name: z.string() });
export type QueryGroup = z.infer<typeof queryGroupSchema>;

const groupNameSchema = z.string().trim().min(1).max(100);
export const queryGroupActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: groupNameSchema }).strict(),
  z.object({ action: z.literal("rename"), id: z.string().min(1), name: groupNameSchema }).strict(),
  z.object({ action: z.literal("delete"), id: z.string().min(1) }).strict(),
]);
export type QueryGroupAction = z.infer<typeof queryGroupActionSchema>;

export const queryGroupAssignmentSchema = z.object({ groupId: z.string().min(1).nullable() }).strict();
