#!/usr/bin/env python3
"""
Train and compare student models for the discourse sentence classifier on Kaggle
(docs/plans/2026-11-14-discourse-classifier-retrain.md §4.6, §4.7).

Input: the directory written by scripts/discourse-export.ts (train.jsonl, dev.jsonl, test.jsonl, labels.json),
mounted as a Kaggle dataset. Each arm is one (encoder, input format, loss, label source, training size) choice.
An arm is trained in its own process on one GPU; two run side by side on the two T4s.

The model sees the target sentence first and its context second:
    [CLS] target [SEP] heading [SEP] previous sentence [SEP] next sentence [SEP]
There are no position tokens. The heading is blanked for a share of the training examples so that the model
also works where a paper gives none.

Results are appended to <out>/results.jsonl as each arm ends, so a run that is cut off keeps what it finished.
The test split is read only for the arm named in DISCOURSE_FINAL, which is also the only arm whose model is
exported (ONNX, float and INT8, with a parity check).

Environment:
  DISCOURSE_ARMS   comma-separated arm names to run (default: all in ARMS)
  DISCOURSE_FINAL  arm name to evaluate on the test split and export
  DISCOURSE_SMOKE  "1" trains on 600 sentences for one epoch, to check the pipeline end to end
"""
import glob
import json
import math
import os
import random
import subprocess
import sys
import time

KEY_LABELS = ["GAP", "LIMITATION", "FUTURE", "OBJECTIVE"]
SOCIAL = {"Psychology", "Sociology", "Education", "Economics", "Political Science", "econ.GN"}
BIOMED = "microsoft/BiomedNLP-BiomedBERT-base-uncased-abstract-fulltext"
ARMS = {
    # name: encoder, input ("context" | "single"), loss ("ce" | "focal"), labels (see targets_for), size (0 = all)
    # Teacher A labelled the whole corpus; these arms train on its labels.
    "biomed-context": dict(encoder=BIOMED, input="context", loss="ce", labels="a", size=0),
    "biomed-single": dict(encoder=BIOMED, input="single", loss="ce", labels="a", size=0),
    "scibert-context": dict(encoder="allenai/scibert_scivocab_uncased", input="context", loss="ce", labels="a", size=0),
    "minilm-context": dict(encoder="microsoft/MiniLM-L12-H384-uncased", input="context", loss="ce", labels="a", size=0),
    "biomed-context-focal": dict(encoder=BIOMED, input="context", loss="focal", labels="a", size=0),
    "biomed-context-5k": dict(encoder=BIOMED, input="context", loss="ce", labels="a", size=5000),
    "biomed-context-20k": dict(encoder=BIOMED, input="context", loss="ce", labels="a", size=20000),
    # Teacher B labelled part of the corpus. On the sentences both labelled: one teacher's labels, the labels the
    # two agree on, and both labels as a soft target.
    "biomed-both-one-teacher": dict(encoder=BIOMED, input="context", loss="ce", labels="a_both", size=0),
    "biomed-both-agree": dict(encoder=BIOMED, input="context", loss="ce", labels="agree", size=0),
    "biomed-both-soft": dict(encoder=BIOMED, input="context", loss="ce", labels="soft", size=0),
    # Round 2: the corpus grew from one batch to three. "batches" limits an arm to some of them; "smoothing" is
    # label smoothing; every arm reports dev after each epoch, so the number of epochs is read off one run.
    "r2-all": dict(encoder=BIOMED, input="context", loss="ce", labels="a", size=0),
    "r2-all-smooth": dict(encoder=BIOMED, input="context", loss="ce", labels="a", size=0, smoothing=0.1),
    "r2-whole-papers": dict(encoder=BIOMED, input="context", loss="ce", labels="a", size=0, batches=["train-r1", "train-r2a"]),
    "r2-first-batch": dict(encoder=BIOMED, input="context", loss="ce", labels="a", size=0, batches=["train-r1"]),
    # The configuration round 2 settled on: all three batches, two epochs (dev was flat from the first epoch on).
    "final": dict(encoder=BIOMED, input="context", loss="ce", labels="a", size=0, epochs=2),
}
OUT = "/kaggle/working" if os.path.isdir("/kaggle") else "./discourse-train-out"
SMOKE = os.environ.get("DISCOURSE_SMOKE") == "1"
FINAL = os.environ.get("DISCOURSE_FINAL", "")
MAX_TARGET, MAX_CONTEXT_PART, MAX_HEADING = 128, 64, 24
EPOCHS, BATCH, HEADING_MASK, SEED = 3, 32, 0.4, 20261115
ARM_TIMEOUT_S = 170 * 60
FIXTURE_ROWS = 5000


def find_data() -> str:
    hits = glob.glob("/kaggle/input/**/train.jsonl", recursive=True) + glob.glob("./discourse-export/train.jsonl")
    if not hits:
        raise FileNotFoundError("train.jsonl not found under /kaggle/input")
    return os.path.dirname(hits[0])


def read_jsonl(path: str) -> list:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def targets_for(rows: list, source: str, labels: list) -> tuple:
    """
    The training rows and one probability vector per row, for the given label source:
    "a" teacher A's label wherever it gave one; "a_both" teacher A's label on the rows both teachers labelled;
    "agree" the rows where the two teachers gave the same label; "soft" the rows both labelled, each label half.
    """
    index = {name: i for i, name in enumerate(labels)}
    kept, vectors = [], []
    for row in rows:
        a, b = row.get("a"), row.get("b")
        vector = [0.0] * len(labels)
        if source == "a":
            if a is None:
                continue
            vector[index[a]] = 1.0
        elif source in ("a_both", "agree", "soft"):
            if a is None or b is None or (source == "agree" and a != b):
                continue
            if source == "soft":
                vector[index[a]] += 0.5
                vector[index[b]] += 0.5
            else:
                vector[index[a]] = 1.0
        else:
            raise ValueError(source)
        kept.append(row)
        vectors.append(vector)
    return kept, vectors


def softmax(logits, temperature: float = 1.0):
    import numpy as np

    scaled = logits / temperature
    scaled = scaled - scaled.max(axis=1, keepdims=True)
    exp = np.exp(scaled)
    return exp / exp.sum(axis=1, keepdims=True)


def fit_temperature(logits, gold: list) -> float:
    """The temperature that minimises the negative log-likelihood of the gold labels."""
    import numpy as np

    rows = np.arange(len(gold))
    candidates = [round(0.5 + 0.05 * i, 2) for i in range(51)]
    return min(candidates, key=lambda t: float(-np.log(softmax(logits, t)[rows, gold] + 1e-12).mean()))


def wilson_lower(hit: int, n: int) -> float:
    if n == 0:
        return 0.0
    z, p = 1.96, hit / n
    return (p + z * z / (2 * n) - z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n)


def weighted_precision(idx: list, gold: list, label: int, weights) -> tuple:
    """Precision of the predictions `idx` and its Wilson lower bound; with weights, on the Kish effective count."""
    w = [1.0 if weights is None else float(weights[j]) for j in idx]
    total = sum(w)
    if total == 0:
        return 0.0, 0.0
    precision = sum(wj for wj, j in zip(w, idx) if gold[j] == label) / total
    effective = total * total / sum(wj * wj for wj in w)
    return precision, wilson_lower(precision * effective, effective)


def thresholds_for(probs, gold: list, labels: list, weights=None) -> dict:
    """
    Per label, the lowest cut on the calibrated top probability at which the label meets the acceptance rule on
    dev: precision at least 0.80 with a Wilson lower bound of at least 0.70, on at least 15 predictions. A higher
    bar was tried first (precision 0.85) and cost the gap label a third of its recall for a few points of precision.
    A label with no such cut gets no threshold and is not offered at all. With `weights` (one per row, from
    scripts/discourse-gold-weights.ts) the rule holds on the library rather than on the oversampled gold set.
    """
    pred, top = probs.argmax(axis=1), probs.max(axis=1)
    out = {}
    for i, label in enumerate(labels):
        for cut in [round(0.05 * k, 2) for k in range(20)]:
            idx = [j for j in range(len(gold)) if pred[j] == i and top[j] >= cut]
            if len(idx) < 15:
                continue
            precision, lower = weighted_precision(idx, gold, i, weights)
            if precision >= 0.80 and lower >= 0.70:
                out[label] = cut
                break
    return out


def thresholded(probs, gold: list, labels: list, thresholds: dict) -> dict:
    """Precision and recall of each label that has a threshold, counting only predictions at or above it."""
    pred, top = probs.argmax(axis=1), probs.max(axis=1)
    out = {}
    for label, cut in thresholds.items():
        i = labels.index(label)
        idx = [j for j in range(len(gold)) if pred[j] == i and top[j] >= cut]
        hit = sum(gold[j] == i for j in idx)
        actual = sum(1 for g in gold if g == i)
        out[label] = dict(
            threshold=cut, predicted=len(idx), hit=hit, gold=actual,
            precision=round(hit / max(1, len(idx)), 4), precision_lower=round(wilson_lower(hit, len(idx)), 4),
            recall=round(hit / max(1, actual), 4),
        )
    return out


def run_arm(name: str) -> None:
    import numpy as np
    import torch
    from sklearn.metrics import cohen_kappa_score, precision_recall_fscore_support
    from transformers import AutoModelForSequenceClassification, AutoTokenizer, get_linear_schedule_with_warmup

    arm = ARMS[name]
    random.seed(SEED)
    torch.manual_seed(SEED)
    data = find_data()
    labels = json.load(open(os.path.join(data, "labels.json"), encoding="utf-8"))
    rows = read_jsonl(os.path.join(data, "train.jsonl"))
    if arm.get("batches"):
        rows = [row for row in rows if row.get("batch") in arm["batches"]]
    train_rows, train_targets = targets_for(rows, arm["labels"], labels)
    order = list(range(len(train_rows)))
    random.shuffle(order)
    size = 600 if SMOKE else arm["size"]
    if size:
        order = order[:size]
    train_rows = [train_rows[i] for i in order]
    train_targets = [train_targets[i] for i in order]
    dev_rows = read_jsonl(os.path.join(data, "dev.jsonl"))

    tokenizer = AutoTokenizer.from_pretrained(arm["encoder"])
    cls_id, sep_id = tokenizer.cls_token_id, tokenizer.sep_token_id
    token_cache = {}

    def ids(text: str, limit: int) -> list:
        key = (text, limit)
        if key not in token_cache:
            token_cache[key] = tokenizer.encode(text or "", add_special_tokens=False)[:limit]
        return token_cache[key]

    def encode(rows: list, heading_mask: float, with_heading: bool = True) -> dict:
        """
        [CLS] target [SEP] heading [SEP] previous [SEP] next [SEP], token type 0 up to the first [SEP] and 1 after it.
        Each part is cut at its own token limit and the ids are joined as they are: the serving code builds its
        input the same way, so nothing depends on how a tokenizer re-reads decoded text.
        """
        out = dict(input_ids=[], token_type_ids=[], attention_mask=[])
        for row in rows:
            first = [cls_id] + ids(row["text"], MAX_TARGET) + [sep_id]
            second = []
            if arm["input"] == "context":
                heading = row["heading"] if with_heading and random.random() >= heading_mask else ""
                second = (
                    ids(heading, MAX_HEADING) + [sep_id] + ids(row["prev"], MAX_CONTEXT_PART) + [sep_id]
                    + ids(row["next"], MAX_CONTEXT_PART) + [sep_id]
                )
            out["input_ids"].append(first + second)
            out["token_type_ids"].append([0] * len(first) + [1] * len(second))
            out["attention_mask"].append([1] * (len(first) + len(second)))
        return out

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = AutoModelForSequenceClassification.from_pretrained(
        arm["encoder"], num_labels=len(labels), id2label=dict(enumerate(labels)), label2id={l: i for i, l in enumerate(labels)}
    ).to(device)
    use_amp = device.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)
    lr = 5e-5 if "MiniLM" in arm["encoder"] else 3e-5
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.01)
    epochs = 1 if SMOKE else arm.get("epochs", EPOCHS)
    smoothing = arm.get("smoothing", 0.0)
    steps = epochs * math.ceil(len(train_rows) / BATCH)
    scheduler = get_linear_schedule_with_warmup(optimizer, int(0.06 * steps), steps)

    def batches(encoded: dict, indices: list):
        for start in range(0, len(indices), BATCH):
            chunk = indices[start : start + BATCH]
            padded = tokenizer.pad({k: [v[i] for i in chunk] for k, v in encoded.items()}, return_tensors="pt")
            yield chunk, {k: v.to(device) for k, v in padded.items()}

    def loss_of(logits, target):
        log_probs = torch.log_softmax(logits.float(), dim=-1)
        per_item = -(target * log_probs).sum(dim=-1)
        if arm["loss"] == "focal":
            p_true = (target * log_probs.exp()).sum(dim=-1)
            per_item = per_item * (1 - p_true) ** 2
        return per_item.mean()

    def predict(rows: list, with_heading: bool = True):
        model.eval()
        encoded = encode(rows, 0.0, with_heading)
        logits = np.zeros((len(rows), len(labels)), dtype=np.float32)
        with torch.no_grad():
            for chunk, batch in batches(encoded, list(range(len(rows)))):
                with torch.autocast("cuda", enabled=use_amp):
                    out = model(**batch).logits
                logits[chunk] = out.float().cpu().numpy()
        return logits

    def score(rows: list, probs) -> dict:
        gold = [labels.index(r["label"]) for r in rows]
        pred = probs.argmax(axis=1).tolist()
        p, r, f, support = precision_recall_fscore_support(gold, pred, labels=list(range(len(labels))), zero_division=0)
        per_label = {
            labels[i]: dict(precision=round(float(p[i]), 4), recall=round(float(r[i]), 4), f1=round(float(f[i]), 4),
                            gold=int(support[i]), predicted=int(sum(1 for x in pred if x == i)),
                            hit=int(sum(1 for x, y in zip(pred, gold) if x == i and y == i)))
            for i in range(len(labels))
        }

        def accuracy(pick) -> float:
            idx = [i for i, row in enumerate(rows) if pick(row)]
            return round(sum(pred[i] == gold[i] for i in idx) / max(1, len(idx)), 4)

        return dict(
            n=len(rows), accuracy=accuracy(lambda row: True), kappa=round(float(cohen_kappa_score(gold, pred)), 4),
            macro_f1=round(float(f.mean()), 4), per_label=per_label,
            accuracy_html=accuracy(lambda row: row["source"] == "html_api"),
            accuracy_pdf=accuracy(lambda row: row["source"] == "pdf_ocr"),
            accuracy_social=accuracy(lambda row: row.get("category") in SOCIAL),
        )

    by_epoch = []
    started = time.time()
    for epoch in range(epochs):
        model.train()
        # Assembled again every epoch so that a different share of headings is blanked each time.
        encoded = encode(train_rows, HEADING_MASK)
        indices = list(range(len(train_rows)))
        random.shuffle(indices)
        running, seen = 0.0, 0
        for chunk, batch in batches(encoded, indices):
            target = torch.tensor([train_targets[i] for i in chunk], dtype=torch.float, device=device)
            if smoothing:
                target = target * (1 - smoothing) + smoothing / len(labels)
            with torch.autocast("cuda", enabled=use_amp):
                logits = model(**batch).logits
            loss = loss_of(logits, target)
            optimizer.zero_grad()
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(optimizer)
            scaler.update()
            scheduler.step()
            running += loss.item() * len(chunk)
            seen += len(chunk)
        after = score(dev_rows, softmax(predict(dev_rows)))
        by_epoch.append(dict(epoch=epoch + 1, loss=round(running / max(1, seen), 4), accuracy=after["accuracy"],
                             kappa=after["kappa"], macro_f1=after["macro_f1"],
                             per_label={k: after["per_label"][k] for k in KEY_LABELS}))
        print(f"[{name}] epoch {epoch + 1}/{epochs} loss {running / max(1, seen):.4f} dev kappa {after['kappa']:.3f} "
              f"({time.time() - started:.0f}s)", flush=True)

    dev_logits = predict(dev_rows)
    dev_probs = softmax(dev_logits)
    result = dict(arm=name, **arm, train_sentences=len(train_rows), train_seconds=round(time.time() - started),
                  smoke=SMOKE, dev=score(dev_rows, dev_probs), dev_by_epoch=by_epoch)
    if arm["input"] == "context":
        # Acceptance test (b): the same model with every heading removed.
        result["dev_no_heading"] = score(dev_rows, softmax(predict(dev_rows, with_heading=False)))
    np.save(os.path.join(OUT, f"dev-logits.{name}.npy"), dev_logits)

    if name == FINAL:
        dev_gold = [labels.index(r["label"]) for r in dev_rows]
        temperature = fit_temperature(dev_logits, dev_gold)
        thresholds = thresholds_for(softmax(dev_logits, temperature), dev_gold, labels)
        # A smoke run must not read the locked test split; it exercises this path on dev.
        test_rows = read_jsonl(os.path.join(data, "dev.jsonl" if SMOKE else "test.jsonl"))
        test_gold = [labels.index(r["label"]) for r in test_rows]
        test_logits = predict(test_rows)
        result["test"] = score(test_rows, softmax(test_logits))
        result["test_no_heading"] = score(test_rows, softmax(predict(test_rows, with_heading=False)))
        result["temperature"] = temperature
        result["dev_thresholded"] = thresholded(softmax(dev_logits, temperature), dev_gold, labels, thresholds)
        result["test_thresholded"] = thresholded(softmax(test_logits, temperature), test_gold, labels, thresholds)
        np.save(os.path.join(OUT, f"test-logits.{name}.npy"), test_logits)
        manifest = dict(
            version=os.environ.get("DISCOURSE_VERSION", "r1"), encoder=arm["encoder"], labels=labels, input=arm["input"],
            maxTarget=MAX_TARGET, maxHeading=MAX_HEADING, maxContextPart=MAX_CONTEXT_PART, temperature=temperature,
            thresholds=thresholds,
            # Shown without the reader asking: precision at the threshold holds on the locked test split.
            highlightByDefault=[
                label for label, row in result["test_thresholded"].items()
                if row["precision"] >= 0.80 and row["precision_lower"] >= 0.70
            ],
            trainedOn=dict(sentences=len(train_rows), labels=arm["labels"], loss=arm["loss"]),
        )
        result["manifest"] = manifest
        # The fixture leads with the cases where joining the parts is easiest to get wrong: a part that is empty and
        # a part longer than its limit. The counts go into the result so that the coverage can be checked.
        def tokens(text: str) -> int:
            return len(tokenizer.encode(text or "", add_special_tokens=False))

        cases = {
            "emptyHeading": lambda r: not r["heading"],
            "emptyPrev": lambda r: not r["prev"],
            "emptyNext": lambda r: not r["next"],
            "longText": lambda r: tokens(r["text"]) > MAX_TARGET,
            "longHeading": lambda r: tokens(r["heading"]) > MAX_HEADING,
            "longPrev": lambda r: tokens(r["prev"]) > MAX_CONTEXT_PART,
            "longNext": lambda r: tokens(r["next"]) > MAX_CONTEXT_PART,
        }
        fixture_rows, taken, coverage = [], set(), {}
        for case, test in cases.items():
            hits = [r for r in train_rows + dev_rows if test(r)][:40]
            coverage[case] = len(hits)
            for row in hits:
                if id(row) not in taken:
                    taken.add(id(row))
                    fixture_rows.append(row)
        for row in dev_rows + train_rows:
            if len(fixture_rows) >= FIXTURE_ROWS:
                break
            if id(row) not in taken:
                taken.add(id(row))
                fixture_rows.append(row)
        result["export"] = export(model, tokenizer, name, dev_rows, encode, dev_logits, labels, manifest, fixture_rows)
        result["export"]["fixture"] = dict(rows=len(fixture_rows), **coverage)

    with open(os.path.join(OUT, "results.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps(result) + "\n")
    key = " ".join(f"{k} {result['dev']['per_label'][k]['precision']:.2f}/{result['dev']['per_label'][k]['recall']:.2f}" for k in KEY_LABELS)
    print(f"[{name}] dev kappa {result['dev']['kappa']:.3f} macro-F1 {result['dev']['macro_f1']:.3f} | {key}", flush=True)


def export(
    model, tokenizer, name: str, dev_rows: list, encode, dev_logits, labels: list, manifest: dict, fixture_rows: list
) -> dict:
    """ONNX float and INT8 next to the tokenizer and the manifest; the INT8 model must give the float model's labels on dev."""
    import numpy as np
    import onnxruntime as ort
    import torch
    from onnxruntime.quantization import QuantType, quantize_dynamic

    target = os.path.join(OUT, f"model-{name}")
    os.makedirs(target, exist_ok=True)
    tokenizer.save_pretrained(target)
    json.dump(labels, open(os.path.join(target, "labels.json"), "w", encoding="utf-8"))
    json.dump(manifest, open(os.path.join(target, "manifest.json"), "w", encoding="utf-8"), indent=2)
    # The reference a serving-side tokenizer is checked against: the full model input, row by row.
    fixture = encode(fixture_rows, 0.0)
    with open(os.path.join(target, "tokenizer-fixture.jsonl"), "w", encoding="utf-8") as f:
        for row, input_ids, token_type_ids in zip(fixture_rows, fixture["input_ids"], fixture["token_type_ids"]):
            f.write(json.dumps(dict(heading=row["heading"], prev=row["prev"], text=row["text"], next=row["next"],
                                    input_ids=input_ids, token_type_ids=token_type_ids), ensure_ascii=False) + "\n")
    cpu = model.float().cpu().eval()
    sample = tokenizer.pad(encode(dev_rows[:2], 0.0), return_tensors="pt")
    names = [k for k in ("input_ids", "attention_mask", "token_type_ids") if k in sample]
    float_path = os.path.join(target, "discourse.onnx")
    torch.onnx.export(
        cpu, tuple(sample[k] for k in names), float_path, input_names=names, output_names=["logits"],
        dynamic_axes={**{k: {0: "batch", 1: "tokens"} for k in names}, "logits": {0: "batch"}}, opset_version=17, dynamo=False,
    )
    int8_path = os.path.join(target, "discourse.int8.onnx")
    # Per channel: on the final model's dev split per-tensor weights changed 1.7% of the float model's labels and
    # per channel 0.9%, at the same size (design doc §8.6). The manifest written above is calibrated on these
    # weights in float; scripts/discourse-accept.py --refit calibrates it again on the INT8 file the server runs.
    quantize_dynamic(float_path, int8_path, weight_type=QuantType.QInt8, per_channel=True)

    def run(path: str):
        session = ort.InferenceSession(path, providers=["CPUExecutionProvider"])
        encoded = encode(dev_rows, 0.0)
        out = []
        for start in range(0, len(dev_rows), 32):
            batch = tokenizer.pad({k: v[start : start + 32] for k, v in encoded.items()}, return_tensors="np")
            out.append(session.run(["logits"], {k: batch[k].astype(np.int64) for k in names})[0])
        return np.concatenate(out).argmax(axis=1)

    torch_labels = dev_logits.argmax(axis=1)
    float_labels, int8_labels = run(float_path), run(int8_path)
    return dict(
        float_mb=round(os.path.getsize(float_path) / 1e6, 1), int8_mb=round(os.path.getsize(int8_path) / 1e6, 1),
        float_vs_torch_changed=round(float((float_labels != torch_labels).mean()), 4),
        int8_vs_float_changed=round(float((int8_labels != float_labels).mean()), 4),
    )


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    if len(sys.argv) > 2 and sys.argv[1] == "--arm":
        run_arm(sys.argv[2])
        return
    os.system("pip install -q onnx onnxruntime scikit-learn > /dev/null 2>&1")
    import torch

    wanted = [a for a in os.environ.get("DISCOURSE_ARMS", ",".join(ARMS)).split(",") if a]
    unknown = [a for a in wanted if a not in ARMS]
    if unknown:
        raise ValueError(f"unknown arms: {unknown}")
    gpus = max(1, torch.cuda.device_count())
    print(f"{len(wanted)} arms on {gpus} GPU(s); smoke={SMOKE}; final={FINAL or '-'}", flush=True)
    queue, running = list(wanted), []
    while queue or running:
        free = [g for g in range(gpus) if g not in [r[1] for r in running]]
        while queue and free:
            name, gpu = queue.pop(0), free.pop(0)
            env = dict(os.environ, CUDA_VISIBLE_DEVICES=str(gpu))
            running.append((name, gpu, subprocess.Popen([sys.executable, __file__, "--arm", name], env=env), time.time()))
        time.sleep(5)
        for entry in list(running):
            name, _, process, since = entry
            code = process.poll()
            if code is None and time.time() - since > ARM_TIMEOUT_S:
                process.kill()
                code = -9
            if code is not None:
                running.remove(entry)
                print(f"arm {name} ended with code {code} after {time.time() - since:.0f}s", flush=True)
    path = os.path.join(OUT, "results.jsonl")
    done = [json.loads(line)["arm"] for line in open(path, encoding="utf-8")] if os.path.exists(path) else []
    print(f"finished: {len(done)}/{len(wanted)} arms have results; missing: {[a for a in wanted if a not in done]}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # the kernel must end as COMPLETE so that its output can be read; the failure is printed
        import traceback

        traceback.print_exc()
        print(f"FAILED: {error}", flush=True)
        if len(sys.argv) > 2 and sys.argv[1] == "--arm":
            sys.exit(1)
