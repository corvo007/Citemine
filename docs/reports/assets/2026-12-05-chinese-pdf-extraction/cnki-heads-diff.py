"""CNKI papers before/after splitting MuPDF blocks at detected headings: heading-shaped lines still inside body
regions, Section-header regions gained or lost, and whether all text survives.

  python3 cnki-heads-diff.py <before dir> <after dir>
"""
import collections
import glob
import json
import os
import re
import sys

before_dir, after_dir = sys.argv[1:3]
HEAD = re.compile(r"^\s*\d{1,2}(?:\.\d{1,2}){0,3}\s*[\u4e00-\u9fff][\u4e00-\u9fffA-Za-z0-9\-–（）()、与和及的]{1,18}\s*$")


def buried(regions):
    return [
        (r["pageNum"], l["text"].strip())
        for r in regions
        if r["type"] == "text" and r["layoutLabel"] == "Text" and len(r["lines"]) > 1
        for l in r["lines"]
        if HEAD.match(l["text"])
    ]


def heads(regions):
    return collections.Counter(r["content"].strip() for r in regions if r["type"] == "text" and r["layoutLabel"] == "Section-header")


def chars(regions):
    return collections.Counter(c for r in regions for c in r["content"] if not c.isspace())


tot = collections.Counter()
gained, lost = [], []
for after_path in sorted(glob.glob(f"{after_dir}/*.json")):
    before_path = os.path.join(before_dir, os.path.basename(after_path))
    a, b = json.load(open(before_path)), json.load(open(after_path))
    if "error" in a or "error" in b:
        print("error", a.get("error"), b.get("error"), a["path"])
        continue
    name = a["path"].rsplit("/", 1)[-1][:22]
    ra, rb = a["regions"], b["regions"]
    ba, bb = buried(ra), buried(rb)
    ha, hb = heads(ra), heads(rb)
    ca, cb = chars(ra), chars(rb)
    lost_chars = sum((ca - cb).values())
    new_chars = sum((cb - ca).values())
    tot["buried_before"] += len(ba)
    tot["buried_after"] += len(bb)
    tot["heads_before"] += sum(ha.values())
    tot["heads_after"] += sum(hb.values())
    tot["regions_before"] += len(ra)
    tot["regions_after"] += len(rb)
    tot["chars_lost"] += lost_chars
    tot["chars_new"] += new_chars
    for h, n in (hb - ha).items():
        gained.append((name, h[:40]))
    for h, n in (ha - hb).items():
        lost.append((name, h[:40]))
    if ba or bb or lost_chars or new_chars or hb != ha:
        print(f"{name:24} buried {len(ba)}->{len(bb)}  heads {sum(ha.values())}->{sum(hb.values())}  regions {len(ra)}->{len(rb)}  chars -{lost_chars} +{new_chars}")
        for p, t in bb[:3]:
            print(f"      still buried p{p}: {t}")
print("\nTOTAL", dict(tot))
print(f"\nSection-header regions only after ({len(gained)}):")
for g in gained:
    print("  +", g)
print(f"\nSection-header regions only before ({len(lost)}):")
for g in lost:
    print("  -", g)
