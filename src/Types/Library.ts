import { z } from "zod";

// --- Library ID validation ---

/** Library IDs: lowercase letter start, then lowercase alphanumeric + hyphens */
const LIBRARY_ID_REGEX = /^[a-z][a-z0-9-]*$/;
const LIBRARY_ID_MSG = "Library ID must start with a letter and contain only lowercase letters, digits, and hyphens";

// --- Library entity ---

export const librarySchema = z.object({
  id: z.string().regex(LIBRARY_ID_REGEX, LIBRARY_ID_MSG),
  displayName: z.string().min(1),
  description: z.string().optional(),
});
export type Library = z.infer<typeof librarySchema>;

// --- Library API action (POST /api/libraries body) ---

export const libraryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({
    action: z.literal("create"),
    id: z.string().regex(LIBRARY_ID_REGEX, LIBRARY_ID_MSG),
    displayName: z.string().min(1),
    description: z.string().optional(),
  }),
  z.object({ action: z.literal("switch"), id: z.string() }),
  z.object({ action: z.literal("delete"), id: z.string() }),
  z.object({ action: z.literal("rename"), id: z.string(), displayName: z.string().min(1) }),
]);
export type LibraryAction = z.infer<typeof libraryActionSchema>;

/**
 * Assert a library ID is safe for LanceDB filter interpolation.
 * Defense-in-depth: even though Zod validates on API entry, internal callers
 * (e.g. deleteLibrary, annSearch) should guard before string interpolation.
 */
export function assertSafeLibraryId(id: string): string {
  if (!LIBRARY_ID_REGEX.test(id)) {
    throw new Error(`Unsafe library ID for filter interpolation: ${id}`);
  }
  return id;
}
