/**
 * Recompute the passage masks from the stored sentence labels under the installed manifest's thresholds.
 * Run it after installing a manifest whose thresholds changed but whose model did not: nothing is labelled
 * again. A new model needs scripts/discourse-requeue.ts --all instead. Stop the daemon first.
 *
 * Usage: npx tsx scripts/discourse-remask.ts [modelDir]
 * Runs against CITEMINE_DATA_DIR when set, else the repository's data/.
 */
import { discourseModelDir, readDiscourseModel } from "@/Providers/Discourse/DiscourseModel";
import { recomputeDiscourseMasks } from "@/Services/Discourse/DiscourseRepository";

const dir = process.argv[2] ?? discourseModelDir();
const model = readDiscourseModel(dir);
if (model == null) throw new Error(`${dir}: no usable discourse model (see the log line above)`);
const changed = recomputeDiscourseMasks(model.manifest.thresholds);
console.log(`model ${model.manifest.version}: ${changed} passage mask(s) changed`);
