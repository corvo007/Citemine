# -*- coding: utf-8 -*-
"""检查深度研究是否漏掉被池内论文共同引用的老论文。
对每份成稿：证据池 = 该次运行读到过证据的论文；成稿 = refs.json 里的论文。
用 OpenAlex 取证据池论文的 referenced_works，统计被池内多少篇引用，
取发表满 8 年且被引足够多的作品，按「成稿里 / 读过但没引 / 池里根本没有」分类。
用法：python3 -I classics.py"""
import sqlite3, json, os, re, sys, time, urllib.request, urllib.parse
from collections import Counter

from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_DIR = HERE.parents[2]
DB = os.environ.get("CITEMINE_DB", str(REPO_DIR / "data" / "app.db"))
ASSETS = str(REPO_DIR / "docs" / "reports" / "assets" / "2026-12-08-evidence-maps")
OUT = str(HERE / "results")
RUNS = {
    "cuproptosis": "dr-cuproptosis-v2-1796269951775",
    "kvcache": "dr-test-1795070243873",
    "ssb": "dr-readme-ssb",
    "semaglutide": "dr-resume-semaglutide-20261020",
}
NOW = 2026
OLD_AGE = 8
db = sqlite3.connect(f"file:{DB}?mode=ro&immutable=1", uri=True)
settings = json.loads(db.execute("select payload from settings").fetchone()[0])
KEY = [x for x in settings["onlineSearch"]["searchProviders"] if x["provider"] == "openalex"][0]["apiKey"]
os.makedirs(OUT, exist_ok=True)


def get(url):
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "research-client/1.0", "Authorization": "Bearer " + KEY})
            return json.load(urllib.request.urlopen(req, timeout=60))
        except Exception:
            time.sleep(2 * (i + 1))
    raise RuntimeError("OpenAlex failed: " + url[:90])


def norm_doi(d):
    return (d or "").lower().replace("https://doi.org/", "").strip()


def fetch_by_dois(dois):
    """doi -> {id, year, title, refs}"""
    out = {}
    dois = sorted(dois)
    for i in range(0, len(dois), 40):
        ch = dois[i:i + 40]
        u = "https://api.openalex.org/works?" + urllib.parse.urlencode({
            "filter": "doi:" + "|".join("https://doi.org/" + d for d in ch),
            "per-page": 50, "select": "id,doi,publication_year,display_name,referenced_works"})
        for w in get(u)["results"]:
            out[norm_doi(w.get("doi"))] = {"id": w["id"], "year": w.get("publication_year"), "title": w.get("display_name"), "refs": w.get("referenced_works") or []}
    return out


def fetch_by_ids(ids):
    out = {}
    ids = sorted(ids)
    for i in range(0, len(ids), 50):
        ch = ids[i:i + 50]
        u = "https://api.openalex.org/works?" + urllib.parse.urlencode({
            "filter": "openalex_id:" + "|".join(x.rsplit("/", 1)[-1] for x in ch),
            "per-page": 50, "select": "id,doi,publication_year,display_name,cited_by_count"})
        for w in get(u)["results"]:
            out[w["id"]] = {"year": w.get("publication_year"), "title": w.get("display_name"), "doi": norm_doi(w.get("doi")), "cited": w.get("cited_by_count")}
    return out


summary = {}
for slug, qid in RUNS.items():
    refs = json.load(open(f"{ASSETS}/{slug}/refs.json"))
    report_dois = {norm_doi(r["doi"]) for r in refs if r.get("kind") == "paper" and r.get("doi")}
    pool = {}
    for (data,) in db.execute("select data from dr_run_evidence where query_id=? and kind in ('paper_chunk','paper_passage')", (qid,)):
        d = json.loads(data)
        o = d.get("result") or d.get("passage") or {}
        doi = norm_doi(o.get("doi"))
        if doi:
            pool[doi] = {"year": o.get("year"), "title": o.get("paperTitle")}
    pool_dois = set(pool) | report_dois
    meta = fetch_by_dois(pool_dois)
    # 池内引用计数
    cnt = Counter()
    for doi, m in meta.items():
        for r in set(m["refs"]):
            cnt[r] += 1
    id2doi = {m["id"]: d for d, m in meta.items()}
    n = len(meta)
    thresh = max(3, -(-n * 5 // 100))  # 与快搜共引门槛同口径：max(3, ceil(5%·n))
    cand = [(i, c) for i, c in cnt.items() if c >= thresh]
    info = fetch_by_ids({i for i, _ in cand})
    rows = []
    for i, c in sorted(cand, key=lambda x: -x[1]):
        inf = info.get(i, {})
        y = inf.get("year")
        doi = inf.get("doi") or ""
        if i in id2doi:
            status = "成稿" if id2doi[i] in report_dois else "读过未引"
        else:
            status = "池里没有"
        rows.append({"id": i, "citedByPool": c, "year": y, "age": (NOW - y) if y else None, "title": inf.get("title"), "doi": doi, "status": status})
    old = [r for r in rows if r["age"] is not None and r["age"] >= OLD_AGE]
    allc = Counter(r["status"] for r in rows)
    oldc = Counter(r["status"] for r in old)
    summary[slug] = {"pool": n, "report": len(report_dois), "thresh": thresh, "cand": len(rows), "cand_status": allc, "old": len(old), "old_status": oldc}
    json.dump(rows, open(f"{OUT}/{slug}.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(slug, "pool", n, "report", len(report_dois), "thresh", thresh, "candidates", len(rows), dict(allc), "| old>=8y", len(old), dict(oldc), flush=True)
json.dump({k: {**v, "cand_status": dict(v["cand_status"]), "old_status": dict(v["old_status"])} for k, v in summary.items()}, open(f"{OUT}/summary.json", "w"), ensure_ascii=False, indent=1)
