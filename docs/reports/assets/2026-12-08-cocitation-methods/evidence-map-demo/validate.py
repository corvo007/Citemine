import json, re, sys
sys.path.insert(0, ".")
from edges import NODES, EDGES
rep = open("report.md", encoding="utf-8").read()
refs = {r["refNum"]: r for r in json.load(open("refs.json")) if r.get("refNum")}
paras = [p for p in rep.split("\n") if p.strip()]
bad = 0
for e in EDGES:
    q = e["quote"]
    if e["s"] not in NODES or e["t"] not in NODES:
        print("NODE MISSING", e["id"]); bad += 1
    hit = [p for p in paras if q in p]
    if not hit:
        print("QUOTE NOT VERBATIM:", e["id"], "|", q[:50]); bad += 1; continue
    p = hit[0]
    for n in e["refs"]:
        if n not in refs:
            print("REF MISSING", e["id"], n); bad += 1
        elif f"[{n}]" not in p:
            print("REF NOT IN SAME PARAGRAPH:", e["id"], n); bad += 1
print("edges:", len(EDGES), "nodes:", len(NODES), "problems:", bad)
