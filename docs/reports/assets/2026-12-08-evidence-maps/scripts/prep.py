# -*- coding: utf-8 -*-
"""导出报告正文与参考文献，并用 OpenAlex 取这些论文之间的引用边。用法：python3 -I prep.py"""
import sqlite3, json, os, re, sys, time, urllib.request, urllib.parse
sys.path.insert(0, ".")
DB = "/private/tmp/claude-501/s/189576029245/scratchpad/iso/data/app.db"
RUNS = {
    "cuproptosis": "dr-cuproptosis-v2-1796269951775",
    "kvcache": "dr-test-1795070243873",
    "ssb": "dr-readme-ssb",
    "semaglutide": "dr-resume-semaglutide-20261020",
}
db = sqlite3.connect(f"file:{DB}?mode=ro&immutable=1", uri=True)
settings = json.loads(db.execute("select payload from settings").fetchone()[0])
KEY = [x for x in settings["onlineSearch"]["searchProviders"] if x["provider"] == "openalex"][0]["apiKey"]

def get(url):
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "research-client/1.0", "Authorization": "Bearer " + KEY})
            return json.load(urllib.request.urlopen(req, timeout=60))
        except Exception as e:
            time.sleep(2 * (i + 1))
    raise RuntimeError("OpenAlex failed: " + url[:80])

for slug, qid in RUNS.items():
    os.makedirs(slug, exist_ok=True)
    a, refs, title = db.execute('select answer,"references",coalesce(title,question) from queries where id=?', (qid,)).fetchone()
    open(f"{slug}/report.md", "w", encoding="utf-8").write(a)
    R = json.loads(refs)
    json.dump(R, open(f"{slug}/refs.json", "w", encoding="utf-8"), ensure_ascii=False)
    json.dump({"id": qid, "title": title}, open(f"{slug}/meta.json", "w", encoding="utf-8"), ensure_ascii=False)
    papers = [r for r in R if r.get("kind") == "paper" and r.get("doi")]
    oa = {}   # openalex id -> (refNum, referenced_works)
    for i in range(0, len(papers), 40):
        ch = papers[i:i + 40]
        u = "https://api.openalex.org/works?" + urllib.parse.urlencode({
            "filter": "doi:" + "|".join("https://doi.org/" + p["doi"] for p in ch),
            "per-page": 50, "select": "id,doi,referenced_works"})
        byd = {p["doi"].lower(): p["refNum"] for p in ch}
        for w in get(u)["results"]:
            d = (w.get("doi") or "").replace("https://doi.org/", "").lower()
            if d in byd: oa[w["id"]] = (byd[d], set(w.get("referenced_works") or []))
    n2 = {k: v[0] for k, v in oa.items()}
    edges = sorted({(v[0], n2[t]) for k, v in oa.items() for t in v[1] if t in n2 and n2[t] != v[0]})
    json.dump(edges, open(f"{slug}/cite_edges.json", "w"))
    print(slug, qid, "report", len(a), "papers", len(papers), "matched", len(oa), "cite edges", len(edges))
