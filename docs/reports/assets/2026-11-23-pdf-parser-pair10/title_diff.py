"""List every table region whose grid or caption changed between two extraction runs, with what moved.

Usage: python title_diff.py BASE_DIR FIX_DIR OUT_JSON
For each changed region: tokens that left the grid (should be the title), tokens that entered it, both captions,
and the first header line before and after.
"""
import json, os, re, sys, collections

base, fix, out = sys.argv[1:4]
toks = lambda s: re.findall(r"\w+", (s or "").lower())
changed, counts = [], collections.Counter()
for f in sorted(os.listdir(fix)):
    if not f.endswith(".json") or not os.path.exists(os.path.join(base, f)):
        continue
    a = [r for r in json.load(open(os.path.join(base, f)))["regions"] if r["type"] == "table"]
    b = [r for r in json.load(open(os.path.join(fix, f)))["regions"] if r["type"] == "table"]
    if len(a) != len(b):
        counts["region count differs"] += 1
        changed.append({"paper": f[:-5], "regionCountBase": len(a), "regionCountFix": len(b)})
        continue
    for i, (x, y) in enumerate(zip(a, b)):
        if x["content"] == y["content"] and x.get("caption") == y.get("caption"):
            continue
        counts["changed"] += 1
        left = collections.Counter(toks(x["content"])) - collections.Counter(toks(y["content"]))
        entered = collections.Counter(toks(y["content"])) - collections.Counter(toks(x["content"]))
        cap = set(toks(y.get("caption")))
        changed.append({
            "paper": f[:-5], "region": i, "page": y.get("pageNum"),
            "leftGrid": " ".join(left.elements())[:300], "enteredGrid": " ".join(entered.elements())[:300],
            "leftNotInCaption": " ".join(w for w in left.elements() if w not in cap)[:300],
            "captionBase": x.get("caption"), "captionFix": y.get("caption"),
            "headBase": x["content"].split("\n")[0][:200], "headFix": y["content"].split("\n")[0][:200],
        })
json.dump(changed, open(out, "w"), indent=1)
print(dict(counts))
