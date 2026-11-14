"""
Run a discourse model directory over exported sentences (scripts/discourse-export.ts --keep-unlabelled) the way the
server does: the directory's INT8 file, inputs assembled from token ids, the manifest's temperature.

Usage:
  uv run --with onnxruntime --with tokenizers --with numpy python -I scripts/discourse-predict.py <model dir> <rows.jsonl> <out.jsonl>
Writes one line per sentence: id, paper, predicted label, calibrated confidence, and whether it reaches the label's
threshold in the manifest.
"""
import importlib.util
import json
import os
import sys

_spec = importlib.util.spec_from_file_location(
    "discourse_accept", os.path.join(os.path.dirname(os.path.abspath(__file__)), "discourse-accept.py")
)
accept = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(accept)


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: discourse-predict.py <model dir> <rows.jsonl> <out.jsonl>")
    model_dir, rows_path, out_path = sys.argv[1:]
    manifest = json.load(open(os.path.join(model_dir, "manifest.json"), encoding="utf-8"))
    labels, thresholds = manifest["labels"], manifest["thresholds"]
    inputs = accept.Inputs(model_dir, manifest)
    rows = accept.read_jsonl(rows_path)
    logits, speed = accept.run(os.path.join(model_dir, "discourse.int8.onnx"), [inputs.build(r) for r in rows])
    probs = accept.softmax(logits, manifest["temperature"])
    with open(out_path, "w", encoding="utf-8") as f:
        for row, p in zip(rows, probs):
            label = labels[int(p.argmax())]
            confidence = round(float(p.max()), 4)
            f.write(json.dumps(dict(id=row["id"], paper=row["paper"], label=label, confidence=confidence,
                                    counts=label in thresholds and confidence >= thresholds[label])) + "\n")
    print(f"{len(rows)} sentences at {speed} sentences/s; version {manifest['version']}")


if __name__ == "__main__":
    main()
