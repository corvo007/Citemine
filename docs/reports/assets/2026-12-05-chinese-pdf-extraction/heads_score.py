"""Where JATS section titles land in a local extraction: as their own Section-header region, as a line inside a
body region, or not found; and Section-header regions that match no JATS title.

Usage: python3 -I heads_score.py EVAL_DIR JATS_XML_DIR OUT_A [OUT_B]
OUT_* are extract-heads.mts outputs (regions with their lines). With two runs, lists the titles whose placement
changed and the Section-header regions only one run has.
"""
import json, os, re, sys, unicodedata, xml.etree.ElementTree as ET
from collections import Counter

EVAL, XML, RUNS = sys.argv[1], sys.argv[2], sys.argv[3:]
NUMBERING = re.compile(r"^\s*(?:\d+(?:\.\d+)*|[ivxlc]+|[a-h])[.)]?\s+", re.I)


def toks(s):
    return " ".join(re.findall(r"[a-z0-9]+", unicodedata.normalize("NFKC", s).lower()))


def strip_ns(root):
    for el in root.iter():
        if isinstance(el.tag, str) and "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]
    return root


def text(e):
    return "".join(e.itertext()) if e is not None else ""


def jats_titles(pmcid):
    root = strip_ns(ET.parse(f"{XML}/{pmcid}.xml").getroot())
    out = []
    for parent in list(root.iter("body")) + list(root.iter("abstract")) + list(root.iter("back")):
        for sec in parent.iter("sec"):
            t = toks(text(sec.find("title")))
            if len(t) >= 3:
                out.append(t)
    return out


def heading_key(s):
    return toks(NUMBERING.sub("", s.strip()))


def placement(regions, title):
    for r in regions:
        if r["type"] == "text" and r["layoutLabel"] == "Section-header" and heading_key(r["content"]) == title:
            return "heading"
    for r in regions:
        if r["type"] == "text" and r["layoutLabel"] != "Section-header":
            if any(heading_key(line) == title for line in r.get("lines", [])):
                return "inside:" + r["layoutLabel"]
    return "missing"


sample = json.load(open(f"{EVAL}/sample.json"))
results = {}
for run in RUNS:
    per = {}
    for a in sample:
        pid = a["pmcid"]
        path = f"{EVAL}/{run}/{pid}.json"
        if not os.path.exists(path):
            continue
        regions = json.load(open(path))["regions"]
        titles = jats_titles(pid)
        known = set(titles)
        heads = [r for r in regions if r["type"] == "text" and r["layoutLabel"] == "Section-header"]
        per[pid] = {
            "titles": {t: placement(regions, t) for t in titles},
            "unmatched": [r["content"][:80] for r in heads if heading_key(r["content"]) not in known],
            "heads": len(heads),
        }
    results[run] = per
    c = Counter(p.split(":")[0] for v in per.values() for p in v["titles"].values())
    inside = Counter(p for v in per.values() for p in v["titles"].values() if p.startswith("inside"))
    total = sum(c.values())
    print(f"{run}: {len(per)} papers, {total} JATS section titles")
    print(f"  own Section-header {c['heading']} ({c['heading'] / total:.1%}), inside another region {c['inside']} {dict(inside)}, not found as a line {c['missing']}")
    print(f"  Section-header regions {sum(v['heads'] for v in per.values())}, matching no JATS title {sum(len(v['unmatched']) for v in per.values())}")

if len(RUNS) == 2:
    a, b = (results[r] for r in RUNS)
    moved = Counter()
    examples = []
    for pid in sorted(set(a) & set(b)):
        for t, pa in a[pid]["titles"].items():
            pb = b[pid]["titles"].get(t)
            if pa != pb:
                moved[(pa, pb)] += 1
                if len(examples) < 40:
                    examples.append((pid, t[:60], pa, pb))
    print("\ntitle placement changes:", dict(moved))
    for e in examples:
        print("  ", e)
    new_unmatched = Counter()
    lines = []
    for pid in sorted(set(a) & set(b)):
        ca, cb = Counter(a[pid]["unmatched"]), Counter(b[pid]["unmatched"])
        for s, n in (cb - ca).items():
            new_unmatched["new"] += n
            lines.append((pid, "+", s))
        for s, n in (ca - cb).items():
            new_unmatched["gone"] += n
            lines.append((pid, "-", s))
    print("\nSection-header regions matching no JATS title, only in one run:", dict(new_unmatched))
    for l in lines[:120]:
        print("  ", l)
