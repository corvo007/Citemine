import * as ort from "onnxruntime-node";

async function main() {
  const modelPath = process.argv[2] ?? "models/doclayout_yolo_docstructbench.onnx";
  console.log(`Loading: ${modelPath}`);
  const s = await ort.InferenceSession.create(modelPath, { executionProviders: ["cpu"] });
  console.log("Inputs:", JSON.stringify(s.inputNames));
  console.log("Outputs:", JSON.stringify(s.outputNames));

  // Try dummy inference to see output shapes
  const inputName = s.inputNames[0]!;
  console.log(`\nTrying dummy inference with input "${inputName}" shape [1,3,1024,1024]...`);
  const dummy = new ort.Tensor("float32", new Float32Array(1 * 3 * 1024 * 1024), [1, 3, 1024, 1024]);

  const t0 = performance.now();
  const r = await s.run({ [inputName]: dummy });
  console.log(`Inference: ${(performance.now() - t0).toFixed(0)}ms`);

  for (const [k, v] of Object.entries(r)) {
    const t = v as ort.Tensor;
    const data = t.data as Float32Array;
    console.log(`  ${k}: shape=[${t.dims}] dtype=${t.type} len=${data.length}`);
    if (data.length > 0 && data.length <= 50) {
      console.log(`    all: [${Array.from(data).map((v) => v.toFixed(3)).join(", ")}]`);
    } else if (data.length > 0) {
      console.log(`    first 10: [${Array.from(data.slice(0, 10)).map((v) => v.toFixed(3)).join(", ")}]`);
    }
  }
}

main().catch(console.error);
