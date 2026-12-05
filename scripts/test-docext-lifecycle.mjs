/**
 * docext's ONNX Runtime lifecycle across dispose() and a failed init(), and one-pixel crops
 * (docs/reports/2026-12-02-unified-ort-review.md §2 #1 #2, §3). 0.5.1 crashes at step 1 (exit 139).
 *
 *   node scripts/test-docext-lifecycle.mjs [path to a docext dist/index.js]
 *
 * Default: the installed package (node_modules/@citemine/docext). Use packages/docext/dist/index.js
 * for a local native build. Needs the local models in data/models (the app downloads them, src/Lib/LocalModels).
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entry = resolve(process.argv[2] ?? join(root, "node_modules", "@citemine", "docext", "dist", "index.js"));
const docext = await import(pathToFileURL(entry).href);
const models = process.env.CITEMINE_MODELS_DIR ?? join(root, "data", "models");
const SIZE = 800;
const f32 = (data, dims) => ({ type: "float32", data, dims });

// 1. The last user disposes while inferences on its session are still queued: they must finish.
const layout = docext.createSession(join(models, "pp_doclayoutv3.onnx"), {
  provider: "cpu",
  threads: 4,
  freeDimensions: { "DynamicDimension.0": 1, "DynamicDimension.1": 1, "DynamicDimension.2": 1 },
});
const feeds = {
  im_shape: f32(Float32Array.from([SIZE, SIZE]), [1, 2]),
  image: f32(new Float32Array(3 * SIZE * SIZE).fill(1), [1, 3, SIZE, SIZE]),
  scale_factor: f32(Float32Array.from([1, 1]), [1, 2]),
};
const runs = [1, 2, 3].map(() => docext.runSession(layout.id, feeds, layout.outputNames));
docext.dispose();
const settled = await Promise.allSettled(runs);
if (settled.some((r) => r.status !== "fulfilled"))
  throw new Error(`inference after dispose: ${JSON.stringify(settled)}`);
console.log("OK: inferences queued before dispose() finish");

// 2. A failed init() leaves the thread able to load ONNX Runtime again.
await docext.init({ modelDir: join(root, "does-not-exist") }).then(
  () => {
    throw new Error("init() with a missing model directory succeeded");
  },
  () => {},
);
const add = docext.createSession(join(root, "packages", "docext", "test", "add.onnx"), { provider: "cpu", threads: 1 });
const x = f32(Float32Array.from([1, 2, 3]), [3]);
const sum = Array.from((await docext.runSession(add.id, { a: x, b: x }, ["sum"])).sum.data).join(",");
if (sum !== "2,4,6") throw new Error(`add.onnx after a failed init gave ${sum}`);
docext.releaseSession(add.id);
await docext.init({ modelDir: models });
const info = docext.getSystemInfo();
console.log(`OK: a failed init() is retried (layout on ${info.layoutBackend}, tables on ${info.tableBackend})`);

// 3. One-pixel-wide, -high and both crops resize without reading outside the image.
const page = Buffer.alloc(100 * 100 * 3, 200);
for (const box of [
  [10, 10, 11, 60],
  [10, 10, 60, 11],
  [10, 10, 11, 11],
])
  await docext.detectTableFromPage(page, 100, 100, ...box);
console.log("OK: one-pixel crops");

docext.dispose();
console.log("=== docext lifecycle checks passed ===");
