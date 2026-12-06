"""Build the data folder a writing replay needs on a rented GPU (Colab / Kaggle).

Plan: docs/plans/2026-12-06-small-model-writing-and-inference-test.md. The writer calls search_library,
read_paper and the domain tools, so it needs the library (app.db) and the vectors (lancedb/), plus the
embedding and reranker credentials. Every other credential is blanked; the model connections are
replaced by one local OpenAI-compatible server that the container driver points at each candidate.

Usage: python3 scripts/experiment-writer-data.py <sourceDataDir> <outDir> <queryId> [<queryId> ...]
"""

import json
import secrets
import shutil
import sqlite3
import sys
from pathlib import Path

SECRET_WORDS = ("key", "token", "secret", "password")
KEEP_CREDENTIALS = ("embedding", "reranker")
LOCAL_MODEL_ID = "local_model"


def blank_secrets(node):
    if isinstance(node, dict):
        return {
            k: ("" if isinstance(v, str) and any(w in k.lower() for w in SECRET_WORDS) else blank_secrets(v))
            for k, v in node.items()
        }
    if isinstance(node, list):
        return [blank_secrets(v) for v in node]
    return node


def main() -> None:
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    query_ids = sys.argv[3:]
    data = out / "data"
    if out.exists():
        shutil.rmtree(out)
    data.mkdir(parents=True)

    src = sqlite3.connect(f"file:{source / 'app.db'}?mode=ro", uri=True)
    src.execute("VACUUM INTO ?", (str(data / "app.db"),))
    src.close()

    db = sqlite3.connect(data / "app.db")
    payload = json.loads(db.execute("select payload from settings where id = 1").fetchone()[0])
    kept = {k: payload[k] for k in KEEP_CREDENTIALS if k in payload}
    payload = {**blank_secrets(payload), **kept}
    # Only reachable inside the container (the server binds 127.0.0.1); the key satisfies the required field.
    local_key = secrets.token_urlsafe(24)
    payload["llmProviders"] = [
        {
            "id": "local",
            "name": "local",
            "type": "openai",
            "apiHost": "http://127.0.0.1:8000/v1",
            "apiKey": local_key,
            "enabled": True,
            "models": [{"id": LOCAL_MODEL_ID, "name": "local", "model": "placeholder"}],
        }
    ]
    payload["llmRoleAssignments"] = {
        "planner": LOCAL_MODEL_ID,
        "answer": LOCAL_MODEL_ID,
        "judge": LOCAL_MODEL_ID,
        "summarizer": LOCAL_MODEL_ID,
        "deepResearch": {r: LOCAL_MODEL_ID for r in ("coordinator", "researcher", "evaluator", "writer")},
    }
    db.execute("update settings set payload = ? where id = 1", (json.dumps(payload, ensure_ascii=False),))

    # A writing-stage checkpoint carries the state; the events file only names the run.
    for query_id in query_ids:
        row = db.execute(
            "select q.question, c.data, c.stage from queries q join dr_checkpoints c on c.query_id = q.id where q.id = ?",
            (query_id,),
        ).fetchone()
        if row is None:
            sys.exit(f"No checkpoint for {query_id}")
        question, checkpoint, stage = row
        if stage != "writing":
            sys.exit(f"{query_id} checkpoint stage is {stage}, expected writing")
        library_id = json.loads(checkpoint)["libraryId"]
        events = {"events": [], "queryId": query_id, "libraryId": library_id, "question": question}
        (out / f"events-{query_id}.json").write_text(json.dumps(events, ensure_ascii=False, indent=2))
    db.commit()
    db.close()

    shutil.copytree(source / "lancedb", data / "lancedb")
    shutil.copy2(source / "model_capabilities.json", data / "model_capabilities.json")
    (out / "local-api-key.txt").write_text(local_key)
    print(f"Wrote {out}: data/app.db, data/lancedb, events for {', '.join(query_ids)}")


main()
