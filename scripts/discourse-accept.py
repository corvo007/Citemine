"""
Acceptance of a discourse model directory on the frozen gold set, scored with the ONNX file the server runs rather
than the training-time weights (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.7). Inputs are assembled
from token ids exactly as training and serving do; the directory's tokenizer-fixture.jsonl is checked first.

Usage:
  uv run --with onnxruntime --with tokenizers --with numpy python -I scripts/discourse-accept.py <model dir> <export dir>
      [--onnx discourse.int8.onnx] [--reference discourse.onnx] [--teacher labels.jsonl] [--papers paper-order.json]
      [--weights gold-weights.json] [--refit] [--write-manifest manifest.json] [--version name] [--out report.json]
<export dir> holds dev.jsonl and test.jsonl from scripts/discourse-export.ts. --reference is the float model the
quantized one must agree with; --teacher scores a labelling run on the same sentences; --papers comes from
scripts/discourse-gold-paper-order.ts. --refit fits the temperature and thresholds again on the dev logits of the
file scored here (the trainer fits them on its own weights, which the server does not run); --write-manifest
writes the manifest the server should use with that file.
"""
import argparse
import importlib.util
import json
import os
import re
import sys
import time

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

# Calibration and the acceptance rule are the trainer's own functions, not a second copy.
_spec = importlib.util.spec_from_file_location(
    "discourse_train", os.path.join(os.path.dirname(os.path.abspath(__file__)), "discourse-train-kaggle.py")
)
train = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(train)
softmax, wilson_lower = train.softmax, train.wilson_lower

KEY = ["GAP", "LIMITATION", "FUTURE"]
SOCIAL = {"Psychology", "Sociology", "Education", "Economics", "Political Science", "econ.GN"}
# The keyword rules of the first model's fallback labeller (docs/reports/2026-11-14-discourse-classifier-audit.md):
# a positive these would catch says little about whether the model learned more than the rules.
OLD_RULES = {
    "GAP": re.compile(r"\b(however|remains|remain|poorly|unclear|unknown|challenge|despite|lack)\b", re.I),
    "LIMITATION": re.compile(r"\b(however|remains|remain|poorly|unclear|unknown|challenge|despite|lack)\b", re.I),
    "FUTURE": re.compile(r"\b(future|warrants|potential|promising|perspective)\b", re.I),
    "OBJECTIVE": re.compile(r"\b(here, we|in this study|we aimed|we hypothesized)\b", re.I),
}
THREADS = 4  # what the server's worker uses on a machine with six or more cores


def read_jsonl(path: str) -> list:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


class Inputs:
    """[CLS] text [SEP] heading [SEP] prev [SEP] next [SEP], each part cut at its own limit; token type 1 after the first [SEP]."""

    def __init__(self, model_dir: str, manifest: dict):
        self.tokenizer = Tokenizer.from_file(os.path.join(model_dir, "tokenizer.json"))
        self.tokenizer.no_truncation()
        self.tokenizer.no_padding()
        special = self.tokenizer.encode("").ids
        if len(special) != 2:
            raise SystemExit(f"the tokenizer wraps an empty text in {special}, not one start and one end token")
        self.cls, self.sep = special
        self.m = manifest
        self.cache: dict = {}

    def ids(self, text: str) -> list:
        if not text:
            return []
        if text not in self.cache:
            self.cache[text] = self.tokenizer.encode(text, add_special_tokens=False).ids
        return self.cache[text]

    def build(self, row: dict, with_heading: bool = True) -> tuple:
        m = self.m
        first = [self.cls] + self.ids(row["text"])[: m["maxTarget"]] + [self.sep]
        second = []
        if m["input"] == "context":
            heading = row["heading"] if with_heading else ""
            second = (
                self.ids(heading)[: m["maxHeading"]] + [self.sep] + self.ids(row["prev"])[: m["maxContextPart"]]
                + [self.sep] + self.ids(row["next"])[: m["maxContextPart"]] + [self.sep]
            )
        return first + second, [0] * len(first) + [1] * len(second)


def run(path: str, built: list) -> tuple:
    """Logits in input order, and sentences per second (batches of 32 sorted by length, as the worker does)."""
    options = ort.SessionOptions()
    options.intra_op_num_threads = THREADS
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    session = ort.InferenceSession(path, options, providers=["CPUExecutionProvider"])
    names = {i.name for i in session.get_inputs()}
    order = sorted(range(len(built)), key=lambda i: len(built[i][0]))
    logits = None
    started = time.time()
    for start in range(0, len(order), 32):
        chunk = order[start : start + 32]
        width = max(len(built[i][0]) for i in chunk)
        ids = np.zeros((len(chunk), width), dtype=np.int64)
        types = np.zeros_like(ids)
        mask = np.zeros_like(ids)
        for r, i in enumerate(chunk):
            n = len(built[i][0])
            ids[r, :n], types[r, :n], mask[r, :n] = built[i][0], built[i][1], 1
        feed = {"input_ids": ids, "attention_mask": mask, "token_type_ids": types}
        result = session.run(["logits"], {k: v for k, v in feed.items() if k in names})[0]
        if logits is None:
            logits = np.zeros((len(built), result.shape[1]), dtype=np.float32)
        logits[chunk] = result
    return logits, round(len(built) / (time.time() - started), 1)


def kappa(gold: list, pred: list, k: int) -> float:
    n = len(gold)
    observed = sum(g == p for g, p in zip(gold, pred)) / n
    expected = sum((gold.count(i) / n) * (pred.count(i) / n) for i in range(k))
    return (observed - expected) / (1 - expected) if expected < 1 else 0.0


def score(rows: list, pred: list, labels: list, shown: list = None, weights: list = None) -> dict:
    """
    Plain argmax scores; with `shown`, a prediction below its label's threshold counts as not made. With `weights`
    (one per row), precision and recall are weighted shares and the Wilson bound uses the Kish effective count;
    the counts stay raw. Accuracy, kappa and F1 are not weighted.
    """
    gold = [labels.index(r["label"]) for r in rows]
    w = [1.0] * len(rows) if weights is None else weights
    per_label, f1s = {}, []
    for i, label in enumerate(labels):
        made = [j for j in range(len(rows)) if pred[j] == i and (shown is None or shown[j])]
        hit = sum(gold[j] == i for j in made)
        actual = gold.count(i)
        p, lower = train.weighted_precision(made, gold, i, weights)
        weighted_actual = sum(w[j] for j in range(len(rows)) if gold[j] == i)
        r = sum(w[j] for j in made if gold[j] == i) / weighted_actual if weighted_actual else 0.0
        f1s.append(2 * p * r / (p + r) if p + r else 0.0)
        per_label[label] = dict(
            gold=actual, predicted=len(made), hit=hit, precision=round(p, 4), precision_lower=round(lower, 4),
            recall=round(r, 4),
        )
    return dict(
        n=len(rows), accuracy=round(sum(g == p for g, p in zip(gold, pred)) / max(1, len(rows)), 4),
        kappa=round(kappa(gold, pred, len(labels)), 4), macro_f1=round(sum(f1s) / len(f1s), 4), per_label=per_label,
    )


def confusion(rows: list, pred: list, labels: list) -> dict:
    """gold label → {predicted label: count}, off-diagonal cells only."""
    out: dict = {}
    for row, p in zip(rows, pred):
        if labels[p] != row["label"]:
            cell = out.setdefault(row["label"], {})
            cell[labels[p]] = cell.get(labels[p], 0) + 1
    return {g: dict(sorted(c.items(), key=lambda kv: -kv[1])) for g, c in out.items()}


def subset(rows: list, pred: list, labels: list, pick) -> dict:
    idx = [i for i, row in enumerate(rows) if pick(row)]
    return score([rows[i] for i in idx], [pred[i] for i in idx], labels)


def brief(s: dict) -> str:
    key = " ".join(f"{k} {s['per_label'][k]['precision']:.2f}/{s['per_label'][k]['recall']:.2f}" for k in KEY)
    return f"n {s['n']} acc {s['accuracy']:.3f} kappa {s['kappa']:.3f} | {key}"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("model_dir")
    parser.add_argument("export_dir")
    parser.add_argument("--onnx", default="discourse.int8.onnx")
    parser.add_argument("--reference", default="discourse.onnx")
    parser.add_argument("--teacher")
    parser.add_argument("--papers")
    parser.add_argument("--weights", help="gold passage weights from scripts/discourse-gold-weights.ts")
    parser.add_argument("--refit", action="store_true")
    parser.add_argument("--write-manifest")
    parser.add_argument("--version", help="the version written into --write-manifest (default: the trainer's)")
    parser.add_argument("--out")
    args = parser.parse_args()

    manifest = json.load(open(os.path.join(args.model_dir, "manifest.json"), encoding="utf-8"))
    labels = manifest["labels"]
    inputs = Inputs(args.model_dir, manifest)
    report: dict = dict(model=os.path.abspath(args.model_dir), onnx=args.onnx, manifest=manifest)

    fixture = read_jsonl(os.path.join(args.model_dir, "tokenizer-fixture.jsonl"))
    wrong = sum(inputs.build(row) != (row["input_ids"], row["token_type_ids"]) for row in fixture)
    report["fixture"] = dict(rows=len(fixture), differ=wrong)
    print(f"fixture: {len(fixture)} rows, {wrong} differ")
    if wrong:
        raise SystemExit("the assembled inputs differ from the trainer's; nothing below would be meaningful")

    dev, test = (read_jsonl(os.path.join(args.export_dir, f"{s}.jsonl")) for s in ("dev", "test"))
    onnx_path = args.onnx if os.path.isabs(args.onnx) else os.path.join(args.model_dir, args.onnx)
    built = {s: [inputs.build(r) for r in rows] for s, rows in (("dev", dev), ("test", test))}
    logits = {}
    for split in ("dev", "test"):
        logits[split], speed = run(onnx_path, built[split])
        report.setdefault("speed", {})[split] = speed
    print(f"speed: {report['speed']} sentences/s on {THREADS} threads")

    if args.reference:
        ref_path = args.reference if os.path.isabs(args.reference) else os.path.join(args.model_dir, args.reference)
        report["quantization"] = {}
        for split in ("dev", "test"):
            ref, _ = run(ref_path, built[split])
            changed = float((ref.argmax(1) != logits[split].argmax(1)).mean())
            report["quantization"][split] = dict(argmax_changed=round(changed, 4))
        print(f"quantized vs reference, labels changed: {report['quantization']}")

    weights = {"dev": None, "test": None}
    if args.weights:
        by_pid = json.load(open(args.weights, encoding="utf-8"))["weights"]
        weights = {s: [float(by_pid[r["id"].split(".")[0]]) for r in rows] for s, rows in (("dev", dev), ("test", test))}
    temperature, thresholds = manifest["temperature"], manifest["thresholds"]
    if args.refit:
        dev_gold = [labels.index(r["label"]) for r in dev]
        temperature = train.fit_temperature(logits["dev"], dev_gold)
        thresholds = train.thresholds_for(softmax(logits["dev"], temperature), dev_gold, labels, weights["dev"])
        report["refit"] = dict(
            trainer=dict(temperature=manifest["temperature"], thresholds=manifest["thresholds"]),
            this_file=dict(temperature=temperature, thresholds=thresholds),
        )
        print(f"refit on dev logits of this file: temperature {temperature}, thresholds {thresholds}")
    out = {}
    for split, rows in (("dev", dev), ("test", test)):
        probs = softmax(logits[split], temperature)
        pred = probs.argmax(1).tolist()
        top = probs.max(1)
        shown = [labels[p] in thresholds and top[j] >= thresholds[labels[p]] for j, p in enumerate(pred)]
        out[split] = dict(pred=pred, shown=shown)
        report[split] = score(rows, pred, labels)
        report[f"{split}_shown"] = {
            k: v for k, v in score(rows, pred, labels, shown)["per_label"].items() if k in thresholds
        }
        if weights[split] is not None:
            report[f"{split}_weighted"] = score(rows, pred, labels, weights=weights[split])
            report[f"{split}_shown_weighted"] = {
                k: v for k, v in score(rows, pred, labels, shown, weights[split])["per_label"].items() if k in thresholds
            }
    pred, rows = out["test"]["pred"], test
    print(f"test: {brief(report['test'])}")

    # The acceptance line is about what a reader sees in the library, so the weighted estimate decides when it exists.
    shown = report["test_shown_weighted"] if args.weights else report["test_shown"]
    if args.weights:
        print("test, weighted to the library, shown predictions:")
        for k, v in shown.items():
            print(f"  {k:15s} cut {thresholds[k]:.2f} precision {v['precision']:.3f} lower {v['precision_lower']:.3f} "
                  f"recall {v['recall']:.3f} predicted {v['predicted']}")
    report["criterion1"] = {
        k: dict(precision=shown[k]["precision"], lower=shown[k]["precision_lower"], recall=shown[k]["recall"],
                passed=shown[k]["precision"] >= 0.80 and shown[k]["precision_lower"] >= 0.70)
        for k in KEY if k in shown
    }
    report["highlight_by_default"] = [
        k for k, v in shown.items() if v["precision"] >= 0.80 and v["precision_lower"] >= 0.70
    ]
    report["dev_confusion"] = confusion(dev, out["dev"]["pred"], labels)
    report["test_confusion"] = confusion(rows, pred, labels)
    print(f"criterion 1 (shown predictions): {report['criterion1']}")
    if args.write_manifest:
        shipped = dict(manifest, version=args.version or manifest["version"], temperature=temperature,
                       thresholds=thresholds, highlightByDefault=report["highlight_by_default"])
        with open(args.write_manifest, "w", encoding="utf-8") as f:
            json.dump(shipped, f, indent=2)
        print(f"manifest for this file: {args.write_manifest}")

    if args.teacher:
        by_sid = {r["sid"]: r["label"] for r in read_jsonl(args.teacher)}
        idx = [i for i, row in enumerate(rows) if row["id"] in by_sid]
        teacher_rows = [rows[i] for i in idx]
        teacher_pred = [labels.index(by_sid[r["id"]]) for r in teacher_rows]
        report["teacher"] = score(teacher_rows, teacher_pred, labels)
        report["student_on_teacher_rows"] = score(teacher_rows, [pred[i] for i in idx], labels)
        print(f"teacher: {brief(report['teacher'])}")
        if weights["test"] is not None:
            report["teacher_weighted"] = score(teacher_rows, teacher_pred, labels, weights=[weights["test"][i] for i in idx])
            print(f"teacher, weighted: {brief(report['teacher_weighted'])}")

    if args.papers:
        papers = json.load(open(args.papers, encoding="utf-8"))
        flagged = lambda row: papers.get(row["paper"], {}).get("methodsAfterDiscussion", False)
        report["methods_after_discussion"] = subset(rows, pred, labels, flagged)
        report["methods_before_or_none"] = subset(rows, pred, labels, lambda r: not flagged(r))
        print(f"methods after discussion: {brief(report['methods_after_discussion'])}")
        print(f"other papers:             {brief(report['methods_before_or_none'])}")

    no_heading, _ = run(onnx_path, [inputs.build(r, with_heading=False) for r in rows])
    report["test_no_heading"] = score(rows, softmax(no_heading, temperature).argmax(1).tolist(), labels)
    report["no_heading_precision_drop"] = {
        k: round(report["test"]["per_label"][k]["precision"] - report["test_no_heading"]["per_label"][k]["precision"], 4)
        for k in KEY
    }
    print(f"no heading: {brief(report['test_no_heading'])}; precision drop {report['no_heading_precision_drop']}")

    split_recall = {}
    for label, rule in OLD_RULES.items():
        i = labels.index(label)
        for caught in (True, False):
            idx = [j for j, row in enumerate(rows) if row["label"] == label and bool(rule.search(row["text"])) == caught]
            hit = sum(pred[j] == i for j in idx)
            split_recall.setdefault(label, {})["rule_catches" if caught else "rule_misses"] = dict(
                n=len(idx), recall=round(hit / max(1, len(idx)), 4)
            )
    report["old_rule_split"] = split_recall
    print(f"recall by old rule: {split_recall}")

    report["by_source"] = {
        "biomedical_html": subset(rows, pred, labels, lambda r: r["source"] == "html_api" and r.get("category") not in SOCIAL),
        "social": subset(rows, pred, labels, lambda r: r.get("category") in SOCIAL),
        "pdf": subset(rows, pred, labels, lambda r: r["source"] == "pdf_ocr"),
    }
    for name, s in report["by_source"].items():
        print(f"{name:16s} {brief(s)}")

    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(report, f, indent=1, ensure_ascii=False)


if __name__ == "__main__":
    sys.exit(main())
