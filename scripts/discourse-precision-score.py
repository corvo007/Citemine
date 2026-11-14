"""
Score a precision sample (scripts/discourse-precision-sample.py) once it is labelled: the blind annotator's labels per
item, the second annotator's per sentence (scripts/discourse-label.ts), and, where they differ, an adjudicator's.

Usage:
  python3 -I scripts/discourse-precision-score.py <sample dir> <first.jsonl[,more]> <second.jsonl> [--adjudicated a.jsonl[,more]]
Without --adjudicated it writes adjudicate.json (the items the two disagree on, both labels in random order, no
sources) and stops. With it, a sample drawn to choose thresholds (no cut) gives precision at every cut and the
lowest cut that meets the acceptance rule; a sample drawn above the manifest's thresholds gives precision there and
whether it passes. Writes result.json.
"""
import argparse
import importlib.util
import json
import os
import random

_spec = importlib.util.spec_from_file_location(
    "discourse_train", os.path.join(os.path.dirname(os.path.abspath(__file__)), "discourse-train-kaggle.py")
)
train = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(train)
CUTS = [round(0.05 * k, 2) for k in range(20)]


def read_jsonl(paths: str) -> list:
    out = []
    for path in paths.split(","):
        with open(path, encoding="utf-8") as f:
            out += [json.loads(line) for line in f if line.strip()]
    return out


def precision(items: list, final: dict, label: str) -> dict:
    hit = sum(final[i["item"]]["label"] == label for i in items)
    lenient = sum(final[i["item"]]["label"] == label or final[i["item"]].get("secondary") == label for i in items)
    n = len(items)
    return dict(n=n, precision=round(hit / n, 4) if n else 0.0, lower=round(train.wilson_lower(hit, n), 4),
                lenient=round(lenient / n, 4) if n else 0.0)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("sample_dir")
    parser.add_argument("first")
    parser.add_argument("second")
    parser.add_argument("--adjudicated")
    args = parser.parse_args()

    key = json.load(open(os.path.join(args.sample_dir, "key.json"), encoding="utf-8"))
    items = key["items"]
    first = {r["item"]: r for r in read_jsonl(args.first)}
    second = {r["sid"]: r for r in read_jsonl(args.second)}
    missing = [i["item"] for i in items if i["item"] not in first or i["sid"] not in second]
    if missing:
        raise SystemExit(f"{len(missing)} items lack a label from one annotator, e.g. {missing[:5]}")
    agree = [i for i in items if first[i["item"]]["label"] == second[i["sid"]]["label"]]
    split = [i for i in items if i not in agree]
    print(f"annotators agree on {len(agree)} of {len(items)} items ({len(agree) / len(items):.3f})")

    if not args.adjudicated:
        rng = random.Random(key["seed"])
        sheet_items = {}
        for name in sorted(f for f in os.listdir(args.sample_dir) if f.startswith("sheet-")):
            for it in json.load(open(os.path.join(args.sample_dir, name), encoding="utf-8")):
                sheet_items[it["item"]] = it
        out = []
        for i in split:
            options = [first[i["item"]]["label"], second[i["sid"]]["label"]]
            rng.shuffle(options)
            out.append(dict(sheet_items[i["item"]], options=options))
        json.dump(out, open(os.path.join(args.sample_dir, "adjudicate.json"), "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
        print(f"{len(out)} items to adjudicate in adjudicate.json")
        return

    adjudicated = {r["item"]: r for r in read_jsonl(args.adjudicated)}
    unresolved = [i["item"] for i in split if i["item"] not in adjudicated]
    if unresolved:
        raise SystemExit(f"{len(unresolved)} disagreements have no adjudicated label, e.g. {unresolved[:5]}")
    final = {}
    for i in items:
        if i in agree:
            a, b = first[i["item"]], second[i["sid"]]
            final[i["item"]] = dict(label=a["label"], secondary=a.get("secondary") or b.get("secondary"))
        else:
            final[i["item"]] = dict(label=adjudicated[i["item"]]["label"], secondary=adjudicated[i["item"]].get("secondary"))

    labels = sorted({i["drawnFor"] for i in items} - {"distractor"})
    result = dict(sample=os.path.abspath(args.sample_dir), cut=key["cut"], agreement=round(len(agree) / len(items), 4),
                  labels={})
    choosing = all(v == 0 for v in key["cut"].values())
    for label in labels:
        drawn = [i for i in items if i["drawnFor"] == label]
        if choosing:
            curve = {str(c): precision([i for i in drawn if i["confidence"] >= c], final, label) for c in CUTS}
            chosen = next((c for c in CUTS if curve[str(c)]["n"] >= 15 and curve[str(c)]["precision"] >= 0.80
                           and curve[str(c)]["lower"] >= 0.70), None)
            result["labels"][label] = dict(curve=curve, threshold=chosen)
            print(f"{label}: threshold {chosen}")
            for c in CUTS:
                row = curve[str(c)]
                print(f"  ≥{c:.2f}  n {row['n']:3d}  precision {row['precision']:.3f}  lower {row['lower']:.3f}  "
                      f"with secondary {row['lenient']:.3f}")
        else:
            row = precision(drawn, final, label)
            row["passed"] = row["precision"] >= 0.80 and row["lower"] >= 0.70
            result["labels"][label] = row
            print(f"{label} at ≥{key['cut'][label]}: {row}")
        wrong: dict = {}
        for i in drawn:
            if final[i["item"]]["label"] != label:
                wrong[final[i["item"]]["label"]] = wrong.get(final[i["item"]]["label"], 0) + 1
        result["labels"][label]["judged_instead"] = dict(sorted(wrong.items(), key=lambda kv: -kv[1]))
    distractors = [i for i in items if i["drawnFor"] == "distractor"]
    result["distractors_agree_with_model"] = round(
        sum(final[i["item"]]["label"] == i["predicted"] for i in distractors) / max(1, len(distractors)), 4
    )
    json.dump(result, open(os.path.join(args.sample_dir, "result.json"), "w", encoding="utf-8"), indent=1)
    print(f"distractors: model agrees with the final label on {result['distractors_agree_with_model']}")


if __name__ == "__main__":
    main()
