"""Bounded mechanism experiment; not a CiteMine or ASReview product benchmark."""
import hashlib
import json
import platform
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.svm import LinearSVC

ROOT = Path(__file__).resolve().parent
data_path = ROOT / "Bannach-Brown_2019.csv"
manifest = json.loads((ROOT / "datasets.json").read_text())
entry = next(r for r in manifest if r["dataset_id"] == "Bannach-Brown_2019")
if not data_path.exists():
    data_path.write_bytes(urllib.request.urlopen(entry["url"], timeout=60).read())
assert hashlib.sha256(data_path.read_bytes()).hexdigest() == entry["sha256"], "Dataset changed"
df = pd.read_csv(data_path)
text = df[["title", "abstract"]].fillna("").agg(" ".join, axis=1)
assert not text.duplicated().any()
y = df.label_included.to_numpy(dtype=int)
assert set(y) == {0, 1}
started = time.perf_counter()
vectorizer = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True,
                             min_df=1, max_df=1.0)
X = vectorizer.fit_transform(text)
feature_seconds = time.perf_counter() - started
out = []
for seed in [17, 42, 103]:
    rng = np.random.RandomState(seed)
    priors = list(rng.choice(np.flatnonzero(y == 1), 3, replace=False))
    priors += list(rng.choice(np.flatnonzero(y == 0), 3, replace=False))
    for mode in ["random", "frozen", "active_batch1", "active_batch10"]:
        selected = priors.copy()
        timings = []
        static_order = None
        start = time.perf_counter()
        while len(selected) < 200:
            pool = np.setdiff1d(np.arange(len(y)), selected)
            if mode == "random":
                if static_order is None:
                    static_order = np.random.RandomState(seed).permutation(pool)
                chosen = [int(i) for i in static_order if i not in selected]
            else:
                if mode != "frozen" or static_order is None:
                    tick = time.perf_counter()
                    labels = y[selected]
                    w0 = sum(labels == 1) / (9.242 * sum(labels == 0))
                    weights = np.where(labels == 1, 1.0, w0)
                    weights *= len(weights) / weights.sum()
                    model = LinearSVC(C=0.0240, loss="squared_hinge",
                                      max_iter=5000, random_state=seed)
                    model.fit(X[selected], labels, sample_weight=weights)
                    scores = model.decision_function(X[pool])
                    chosen = pool[np.argsort(-scores, kind="stable")].tolist()
                    timings.append(time.perf_counter() - tick)
                    if mode == "frozen":
                        static_order = chosen
                else:
                    chosen = [i for i in static_order if i not in selected]
            batch = 10 if mode == "active_batch10" else 1
            selected.extend(chosen[:min(batch, 200 - len(selected))])
        out.append({
            "seed": seed, "mode": mode,
            "priors_record_ids": df.iloc[priors].record_id.astype(int).tolist(),
            "found_at_100": int(y[selected[:100]].sum()),
            "found_at_200": int(y[selected].sum()),
            "recall_at_100": float(y[selected[:100]].sum() / y.sum()),
            "recall_at_200": float(y[selected].sum() / y.sum()),
            "updates": len(timings),
            "fit_and_rank_median_ms": float(np.median(timings) * 1000) if timings else None,
            "fit_and_rank_p95_ms": float(np.percentile(timings, 95) * 1000) if timings else None,
            "elapsed_seconds": time.perf_counter() - start,
            "screened_record_ids": df.iloc[selected].record_id.astype(int).tolist(),
        })
        print(seed, mode, out[-1]["found_at_100"], out[-1]["found_at_200"], flush=True)
result = {
    "dataset_sha256": hashlib.sha256(data_path.read_bytes()).hexdigest(),
    "n_records": len(df), "n_positive": int(y.sum()),
    "missing_abstract": int(df.abstract.isna().sum()),
    "features": X.shape[1], "nonzero": X.nnz,
    "feature_seconds": feature_seconds,
    "python": platform.python_version(), "sklearn": sklearn.__version__,
    "numpy": np.__version__, "pandas": pd.__version__,
    "platform": platform.platform(), "runs": out,
    "protocol": "Fixed full unlabeled pool for TF-IDF; oracle labels revealed only for selected records. Three positive and three negative seeds are supplied prior knowledge. All budgets include six priors. Four methods share priors. No automatic stopping or hyperparameter search.",
}
(ROOT / "results.json").write_text(json.dumps(result, indent=2))
summary = pd.DataFrame(out).groupby("mode").agg(
    found100_mean=("found_at_100", "mean"), found200_mean=("found_at_200", "mean"),
    recall200_min=("recall_at_200", "min"), recall200_max=("recall_at_200", "max"),
    median_update_ms=("fit_and_rank_median_ms", "mean"))
summary.to_csv(ROOT / "summary.csv")
print(summary.to_string())
