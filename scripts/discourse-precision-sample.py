"""
A precision sample of the model's predictions on library papers (docs/plans/2026-11-14-discourse-classifier-retrain.md
§8.7). The gold set oversamples the sections rare functions sit in, so precision measured on it overstates what a
reader sees; this samples the predictions themselves, uniformly within each label, for blind labelling.

Usage:
  python3 -I scripts/discourse-precision-sample.py <corpus.json> <preds.jsonl> <out dir>
      [--labels GAP,LIMITATION,FUTURE] [--per-label 120] [--distractors 0.25] [--per-paper 4] [--seed 20261116]
      [--above <manifest.json>]
<corpus.json> is a scripts/discourse-corpus.ts manifest, <preds.jsonl> scripts/discourse-predict.py output on it.
Without --above every prediction of a label can be drawn (to choose thresholds); with it only those at or above the
manifest's threshold (to accept them). Distractors are predictions of other labels mixed in so that the sheets do
not show which labels are under test.

Writes key.json (item → sentence, prediction, confidence, what it was drawn for), sheet-<n>.json for the blind
annotators (no predictions), and passages.json with each drawn sentence's passage for scripts/discourse-label.ts.
"""
import argparse
import json
import os
import random

SHEET_ITEMS = 160


def read_jsonl(path: str) -> list:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("corpus")
    parser.add_argument("preds")
    parser.add_argument("out_dir")
    parser.add_argument("--labels", default="GAP,LIMITATION,FUTURE")
    parser.add_argument("--per-label", type=int, default=120)
    parser.add_argument("--distractors", type=float, default=0.25)
    parser.add_argument("--per-paper", type=int, default=4, help="at most this many drawn sentences per paper and label")
    parser.add_argument("--seed", type=int, default=20261116)
    parser.add_argument("--above")
    args = parser.parse_args()

    corpus = json.load(open(args.corpus, encoding="utf-8"))
    passage_of, position = {}, {}
    for passage in corpus["passages"]:
        for i, sentence in enumerate(passage["sentences"]):
            passage_of[sentence["sid"]] = passage
            position[sentence["sid"]] = i
    preds = read_jsonl(args.preds)
    labels = args.labels.split(",")
    cut = {label: 0.0 for label in labels}
    if args.above:
        thresholds = json.load(open(args.above, encoding="utf-8"))["thresholds"]
        missing = [label for label in labels if label not in thresholds]
        if missing:
            raise SystemExit(f"the manifest gives no threshold for {missing}; those labels are not offered")
        cut = {label: thresholds[label] for label in labels}

    rng = random.Random(args.seed)
    drawn = []
    for label in labels:
        pool = [p for p in preds if p["label"] == label and p["confidence"] >= cut[label]]
        rng.shuffle(pool)
        per_paper: dict = {}
        taken = 0
        for p in pool:
            if taken >= args.per_label:
                break
            if per_paper.get(p["paper"], 0) >= args.per_paper:
                continue
            per_paper[p["paper"]] = per_paper.get(p["paper"], 0) + 1
            drawn.append(dict(p, drawnFor=label))
            taken += 1
        print(f"{label}: {taken} drawn from {len(pool)} predictions at or above {cut[label]}")
    others = [p for p in preds if p["label"] not in labels]
    extra = rng.sample(others, round(len(drawn) * args.distractors))
    drawn += [dict(p, drawnFor="distractor") for p in extra]
    rng.shuffle(drawn)

    os.makedirs(args.out_dir, exist_ok=True)
    key, items = [], []
    for n, p in enumerate(drawn, start=1):
        passage = passage_of[p["id"]]
        i = position[p["id"]]
        sentences = [s["text"] for s in passage["sentences"]]
        marked = " ".join(sentences[:i] + [f"⟦{sentences[i]}⟧"] + sentences[i + 1 :])
        key.append(dict(item=n, sid=p["id"], paper=p["paper"], predicted=p["label"], confidence=p["confidence"],
                        drawnFor=p["drawnFor"]))
        items.append(dict(item=n, title=passage["title"], heading=" > ".join(passage["headingPath"]) or None,
                          before=(passage["before"] or "")[-300:] or None, passage=marked,
                          after=(passage["after"] or "")[:200] or None, target=sentences[i]))
    json.dump(dict(corpus=os.path.abspath(args.corpus), seed=args.seed, cut=cut, items=key),
              open(os.path.join(args.out_dir, "key.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    for s in range(0, len(items), SHEET_ITEMS):
        json.dump(items[s : s + SHEET_ITEMS], open(os.path.join(args.out_dir, f"sheet-{s // SHEET_ITEMS + 1}.json"), "w",
                                                   encoding="utf-8"), ensure_ascii=False, indent=1)
    pids = []
    for p in drawn:
        pid = passage_of[p["id"]]["pid"]
        if pid not in pids:
            pids.append(pid)
    by_pid = {passage["pid"]: passage for passage in corpus["passages"]}
    json.dump(dict(batch=f"{corpus['batch']}-precision", passages=[by_pid[pid] for pid in sorted(pids)]),
              open(os.path.join(args.out_dir, "passages.json"), "w", encoding="utf-8"), ensure_ascii=False)
    sheets = (len(items) + SHEET_ITEMS - 1) // SHEET_ITEMS
    print(f"{len(key)} items ({len(extra)} distractors) on {sheets} sheets; {len(pids)} passages for the second annotator")


if __name__ == "__main__":
    main()
