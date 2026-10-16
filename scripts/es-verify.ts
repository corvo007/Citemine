import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { elasticRequest } from "@/Services/Query/Search/ElasticClient";
import { sourceManifestSchema } from "@/Services/Query/Search/ProjectionFingerprint";
import {
  assertProjectionSnapshot,
  manifestSchema,
  verifyAndPublishProjection,
  verifyProjection,
} from "./es-projection";

const args = parseArgs({
  options: {
    manifest: { type: "string" },
    "publish-alias": { type: "string" },
  },
}).values;
if (args.manifest === undefined)
  throw new Error(
    "Usage: tsx scripts/es-verify.ts --manifest <manifest.json> | --manifest <manifest.json.pending> --publish-alias citemine-es-experiment",
  );
const path = resolve(args.manifest);
const manifest = manifestSchema.parse(JSON.parse(readFileSync(path, "utf8")));
const controller = new AbortController();
process.once("SIGINT", () =>
  controller.abort(new Error("Verification interrupted; alias publication requires a complete rerun")),
);
process.once("SIGTERM", () =>
  controller.abort(new Error("Verification terminated; alias publication requires a complete rerun")),
);
if (args["publish-alias"] !== undefined) {
  if (!path.endsWith(".pending")) throw new Error("Recovery publication requires an explicit .pending manifest");
  const completedPath = path.slice(0, -".pending".length);
  if (existsSync(completedPath) || existsSync(`${completedPath}.verification.json`))
    throw new Error("Completed manifest/proof already exists; refusing to overwrite");
  // This repeats every source, document, vector and count check; it never blindly publishes a pending file.
  const { completed, proof } = await verifyAndPublishProjection(manifest, args["publish-alias"], controller.signal);
  writeFileSync(`${completedPath}.verification.json`, `${JSON.stringify(proof, null, 2)}\n`, { flag: "wx" });
  writeFileSync(path, `${JSON.stringify(completed, null, 2)}\n`);
  renameSync(path, completedPath);
  console.log(
    JSON.stringify({ stage: "complete", manifest: completedPath, alias: completed.published_alias, proof }, null, 2),
  );
} else {
  await assertProjectionSnapshot(manifest);
  const mappings = z
    .record(
      z.string(),
      z.object({ mappings: z.object({ _meta: z.object({ source_manifest: sourceManifestSchema }) }) }),
    )
    .parse(await elasticRequest(`/${manifest.index}/_mapping`, { signal: controller.signal }));
  const actualManifest = mappings[manifest.index]?.mappings._meta.source_manifest;
  if (JSON.stringify(actualManifest) !== JSON.stringify(manifest.source_manifest))
    throw new Error("Published mapping source manifest differs from export");
  const proof = await verifyProjection(manifest, controller.signal);
  await assertProjectionSnapshot(manifest);
  console.log(JSON.stringify({ index: manifest.index, snapshot_verified: true, proof }, null, 2));
}
