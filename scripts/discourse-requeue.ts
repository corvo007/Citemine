/**
 * Queue works for sentence labelling again: after a new discourse model is installed, or to retry works whose
 * labelling failed. The daemon labels queued works in the background from its next start
 * (Services/Discourse/DiscourseTagger.ts); nothing is labelled here.
 *
 * Usage: npx tsx scripts/discourse-requeue.ts --all | --failed | <workId> [<workId> ...]
 * Runs against CITEMINE_DATA_DIR when set, else the repository's data/.
 */
import { inArray, ne } from "drizzle-orm";
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";

const args = process.argv.slice(2);
if (args.length === 0) throw new Error("usage: discourse-requeue.ts --all | --failed | <workId> [<workId> ...]");

const scope = args.includes("--all")
  ? ne(works.discourseStatus, "pending")
  : args.includes("--failed")
    ? inArray(works.discourseStatus, ["failed"])
    : inArray(works.id, args);
const queued = db.update(works).set({ discourseStatus: "pending" }).where(scope).run().changes;
console.log(`${queued} work(s) queued for sentence labelling; restart the daemon to start on them`);
