from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
ASSET_DIR = SCRIPTS_DIR.parent
DATA_DIR = ASSET_DIR / "data"
RESULTS_DIR = ASSET_DIR / "results"
REPO_DIR = ASSET_DIR.parents[3]
DB_PATH = Path(os.environ.get("CITEMINE_DB", str(REPO_DIR / "data" / "app.db")))


def data_path(*parts: str) -> str:
    return str(DATA_DIR.joinpath(*parts))


def results_path(*parts: str) -> str:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    return str(RESULTS_DIR.joinpath(*parts))


def open_db(db_path: Path | str | None = None) -> sqlite3.Connection:
    target = Path(db_path) if db_path is not None else DB_PATH
    return sqlite3.connect(f"file:{target}?mode=ro&immutable=1", uri=True)


def openalex_key(db: sqlite3.Connection | None = None) -> str:
    conn = db if db is not None else open_db()
    row = conn.execute("SELECT payload FROM settings LIMIT 1").fetchone()
    if row is None:
        raise RuntimeError(f"No settings row found in {DB_PATH}")
    providers = json.loads(row[0])["onlineSearch"]["searchProviders"]
    return [x for x in providers if x["provider"] == "openalex"][0]["apiKey"]
