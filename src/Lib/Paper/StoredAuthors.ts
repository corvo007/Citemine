import { z } from "zod";
import { log } from "@/Lib/Logger";

// Built once: safeParseAuthors runs for every evidence row a search or a history page returns.
const authorListSchema = z.array(z.string());

/** Safely parse JSON-encoded authors array */
export function safeParseAuthors(authors: string | null | undefined): string[] | null {
  if (authors == null) return null;
  try {
    return authorListSchema.parse(JSON.parse(authors));
  } catch {
    log.warn({ module: "Evidence" }, `Malformed authors JSON: ${authors.slice(0, 100)}`);
    return null;
  }
}
