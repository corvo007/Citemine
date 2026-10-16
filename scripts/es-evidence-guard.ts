import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { elasticRequest, getElasticConfig } from "@/Services/Query/Search/ElasticClient";
import {
  assertProjectionSnapshot,
  manifestSchema,
  openSnapshot,
  sha256,
  type ProjectionManifest,
} from "./es-projection";
import {
  assertEvidencePolicy,
  completedEmbeddingFingerprint,
  evidenceManifestSchema,
  policyIdentitySchema,
  evidenceMappingHash,
  projectionImplementationHash,
  readEvidenceIndexState,
  type EvidenceManifest,
} from "./es-evidence-projection";

export function experimentSourceHash(): string {
  const files = execFileSync("rg", ["--files", "src", "scripts"], { encoding: "utf8" })
    .trim()
    .split("\n")
    .filter((path) => path.endsWith(".ts") && (path.startsWith("src/") || path.includes("/es-")))
    .sort();
  return sha256(JSON.stringify(files.map((path) => ({ path, sha256: sha256(readFileSync(path)) }))));
}

export async function legacyBridgeIdentity(manifest: ProjectionManifest, signal?: AbortSignal): Promise<string> {
  await assertProjectionSnapshot(manifest);
  const mappings = z
    .record(
      z.string(),
      z.object({
        mappings: z.object({
          _meta: z.object({
            source_manifest: manifestSchema.shape.source_manifest,
          }),
        }),
      }),
    )
    .parse(await elasticRequest(`/${manifest.index}/_mapping`, { signal }));
  if (
    JSON.stringify(mappings[manifest.index]?.mappings._meta.source_manifest) !==
    JSON.stringify(manifest.source_manifest)
  )
    throw new Error("Old bridge index metadata differs from its verified source");
  const settings = z
    .record(z.string(), z.object({ settings: z.record(z.string(), z.string()) }))
    .parse(await elasticRequest(`/${manifest.index}/_settings?flat_settings=true`, { signal }));
  const uuid = z.string().min(1).parse(settings[manifest.index]?.settings["index.uuid"]);
  const stats = z
    .object({
      indices: z.record(
        z.string(),
        z.object({
          primaries: z.object({
            docs: z.object({ count: z.number(), deleted: z.number() }),
            indexing: z.object({ index_total: z.number(), delete_total: z.number() }),
          }),
        }),
      ),
    })
    .parse(await elasticRequest(`/${manifest.index}/_stats/docs,indexing`, { signal }));
  const state = stats.indices[manifest.index]?.primaries;
  if (state?.docs.count !== manifest.source_manifest.view_count + manifest.source_manifest.lance_row_count)
    throw new Error("Old bridge document count differs");
  return sha256(JSON.stringify({ uuid, state, manifest, endpoint: sha256(getElasticConfig().url) }));
}

export async function evidenceIndexIdentity(manifest: EvidenceManifest, signal?: AbortSignal): Promise<string> {
  const metaSchema = z.object({
    source_manifest: evidenceManifestSchema.shape.source_manifest,
    evidence_policy: policyIdentitySchema,
    completed_embedding_fingerprint: z.string(),
    vector_rows_sha256: z.string(),
    projected_sha256: z.string(),
  });
  const mappings = z
    .record(z.string(), z.object({ mappings: z.object({ _meta: metaSchema }) }))
    .parse(await elasticRequest(`/${manifest.index}/_mapping`, { signal }));
  const meta = mappings[manifest.index]?.mappings._meta;
  if (
    manifest.mapping_sha256 === null ||
    (await evidenceMappingHash(manifest.index, signal)) !== manifest.mapping_sha256
  )
    throw new Error("V2 mapping differs from the verified mapping hash");
  if (
    meta == null ||
    JSON.stringify(meta.source_manifest) !== JSON.stringify(manifest.source_manifest) ||
    JSON.stringify(meta.evidence_policy) !== JSON.stringify(manifest.policy) ||
    meta.completed_embedding_fingerprint !== manifest.completed_embedding_fingerprint ||
    meta.vector_rows_sha256 !== manifest.vector_rows_sha256 ||
    meta.projected_sha256 !== manifest.projected_sha256
  )
    throw new Error("V2 index metadata differs from the verified manifest");
  const state = await readEvidenceIndexState(manifest.index, signal);
  if (manifest.index_state === null || JSON.stringify(state) !== JSON.stringify(manifest.index_state))
    throw new Error("V2 index differs from its verified publication state");
  return sha256(JSON.stringify({ meta, state, endpoint: sha256(getElasticConfig().url) }));
}

export async function captureEvidenceExperiment(
  manifest: EvidenceManifest,
  inputFiles: string[],
  signal?: AbortSignal,
) {
  if (manifest.verified_at === undefined || manifest.published_alias === undefined)
    throw new Error("A verified published evidence projection is required");
  const sourceHash = experimentSourceHash();
  const inputHash = () =>
    sha256(JSON.stringify(inputFiles.map((path) => ({ path, hash: sha256(readFileSync(path)) }))));
  const inputs = inputHash();
  const identity = await evidenceIndexIdentity(manifest, signal);
  async function assertUnchanged(nextSignal?: AbortSignal) {
    nextSignal?.throwIfAborted();
    assertEvidencePolicy(manifest.policy);
    if (projectionImplementationHash() !== manifest.projection_code_sha256)
      throw new Error("Projection implementation changed");
    if (experimentSourceHash() !== sourceHash || inputHash() !== inputs)
      throw new Error("Experiment source/input files changed");
    await assertProjectionSnapshot(manifest);
    const source = openSnapshot(manifest.snapshot_path);
    try {
      if (completedEmbeddingFingerprint(source) !== manifest.completed_embedding_fingerprint)
        throw new Error("Completed vector identity changed");
    } finally {
      source.close();
    }
    if ((await evidenceIndexIdentity(manifest, nextSignal)) !== identity) throw new Error("Experimental index changed");
    nextSignal?.throwIfAborted();
  }
  await assertUnchanged(signal);
  return { identity, sourceHash, inputs, assertUnchanged };
}
