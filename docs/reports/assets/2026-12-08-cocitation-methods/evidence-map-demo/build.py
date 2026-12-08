# -*- coding: utf-8 -*-
import json, re, sys
sys.path.insert(0, ".")
from edges import NODES, EDGES, ZONES

rep = open("report.md", encoding="utf-8").read()
refs_raw = [r for r in json.load(open("refs.json")) if r.get("kind") == "paper"]
cite = json.load(open("cite_edges_union.json"))  # [citing, cited]

# chapter of first citation in the body (headings "## n.")
heads = [(m.start(), m.group(0).strip()) for m in re.finditer(r"^## .*$", rep, re.M)]
body_end = next((pos for pos, h in heads if "数据与证据可用性" in h), len(rep))
def chapter_of(pos):
    idx = 0
    for i, (p, h) in enumerate(heads):
        if p <= pos: idx = i
    m = re.match(r"## (\d)\.", heads[idx][1])
    return int(m.group(1)) if m else 0

refs = {}
for r in refs_raw:
    n = r["refNum"]
    m = re.search(r"\[%d\]" % n, rep[:body_end])
    ch = chapter_of(m.start()) if m else 0
    refs[n] = dict(n=n, title=(r.get("paperTitle") or "").strip(), year=r.get("year"),
                   doi=r.get("doi") or "", journal=r.get("journal") or "",
                   first=(r.get("authors") or [""])[0], ch=ch)

# claim-edge usage per ref
used = {}
for e in EDGES:
    for n in e["refs"]:
        used.setdefault(n, []).append(e["id"])

indeg = {n: 0 for n in refs}; outdeg = {n: 0 for n in refs}
for a, b in cite:
    outdeg[a] += 1; indeg[b] += 1

data = dict(nodes=[dict(id=k, label=v[0], x=v[1], y=v[2], zone=v[3]) for k, v in NODES.items()],
            zones=[dict(x=z[0], y=z[1], w=z[2], h=z[3], t=z[4]) for z in ZONES],
            edges=EDGES, refs=list(refs.values()), cite=cite, used=used,
            indeg=indeg, outdeg=outdeg)

html = open("template.html", encoding="utf-8").read()
html = html.replace("/*__DATA__*/null", json.dumps(data, ensure_ascii=False))
open("index.html", "w", encoding="utf-8").write(html)
print("ok", len(html) // 1024, "KB")
top = sorted(indeg.items(), key=lambda x: -x[1])[:8]
print("top in-degree:", [(n, c, refs[n]["title"][:40]) for n, c in top])
iso = [n for n in refs if indeg[n] == 0 and outdeg[n] == 0]
print("isolated:", len(iso))
