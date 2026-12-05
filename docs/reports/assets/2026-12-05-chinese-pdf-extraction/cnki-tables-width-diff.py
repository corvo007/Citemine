"""CNKI papers before/after the 表 N title rule and fullwidth narrowing: table titles in captions vs inside the grid,
fullwidth letters and digits left, and whether the text is otherwise unchanged (compared after NFKC on both sides).

  python3 cnki-tables-width-diff.py <before dir> <after dir>
"""
import collections
import glob
import json
import os
import re
import sys
import unicodedata

before_dir, after_dir = sys.argv[1:3]
TITLE = re.compile(r"续?表\s*S?\d")
FULLWIDTH = re.compile(r"[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]")


def tables(regions):
    out = []
    for r in regions:
        if r["type"] != "table":
            continue
        header = r["content"].split("\n", 1)[0]
        out.append(
            {
                "caption": bool(TITLE.search(r.get("caption") or "")),
                "in_grid": bool(TITLE.search(header)),
            }
        )
    return out


def folded(regions):
    return collections.Counter(
        ch for r in regions for ch in unicodedata.normalize("NFKC", r["content"]) if not ch.isspace()
    )


tot = collections.Counter()
for after_path in sorted(glob.glob(f"{after_dir}/*.json")):
    a = json.load(open(os.path.join(before_dir, os.path.basename(after_path))))
    b = json.load(open(after_path))
    name = a["path"].rsplit("/", 1)[-1][:22]
    ta, tb = tables(a["regions"]), tables(b["regions"])
    fa = sum(len(FULLWIDTH.findall(r["content"])) for r in a["regions"])
    fb = sum(len(FULLWIDTH.findall(r["content"])) for r in b["regions"])
    ca, cb = folded(a["regions"]), folded(b["regions"])
    lost, gained = sum((ca - cb).values()), sum((cb - ca).values())
    tot["tables_before"] += len(ta)
    tot["tables_after"] += len(tb)
    tot["title_in_grid_before"] += sum(t["in_grid"] for t in ta)
    tot["title_in_grid_after"] += sum(t["in_grid"] for t in tb)
    tot["title_caption_before"] += sum(t["caption"] for t in ta)
    tot["title_caption_after"] += sum(t["caption"] for t in tb)
    tot["fullwidth_before"] += fa
    tot["fullwidth_after"] += fb
    tot["nfkc_chars_lost"] += lost
    tot["nfkc_chars_gained"] += gained
    if len(ta) != len(tb) or sum(t["in_grid"] for t in ta) != sum(t["in_grid"] for t in tb) or fa != fb or lost or gained:
        print(
            f"{name:24} tables {len(ta)}->{len(tb)}  title in grid {sum(t['in_grid'] for t in ta)}->{sum(t['in_grid'] for t in tb)}"
            f"  title as caption {sum(t['caption'] for t in ta)}->{sum(t['caption'] for t in tb)}  fullwidth {fa}->{fb}  NFKC chars -{lost} +{gained}"
        )
print("\nTOTAL", dict(tot))
