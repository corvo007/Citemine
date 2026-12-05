"""Per-paper summary of the CNKI extraction outputs: size, label mix, fragmentation and known CJK problems."""
import collections
import glob
import json
import re
import sys
import unicodedata

out_dir = sys.argv[1]
CJK = re.compile(r"[\u4e00-\u9fff]")
RADICAL = re.compile(r"[\u2e80-\u2fdf\uf900-\ufaff]")
CNKI_MARK = re.compile(r"中国知网|cnki|CNKI|万方数据|维普|https?://www\.cnki")
REF_HEAD = re.compile(r"^\s*(参考文献|References|REFERENCES)\s*[:：]?\s*$")
FIG = re.compile(r"^\s*(图|Fig)\s*\d")
TAB = re.compile(r"^\s*(表|Tab)\s*\d")

rows = []
for f in sorted(glob.glob(f"{out_dir}/*.json")):
    d = json.load(open(f))
    name = d["path"].rsplit("/", 1)[-1][:28]
    if "error" in d:
        rows.append((name, "ERROR", d["error"][:80]))
        continue
    r = d["regions"]
    pages = max((x["pageNum"] for x in r), default=0)
    text = "".join(x["content"] for x in r)
    labels = collections.Counter(x["layoutLabel"] for x in r)
    body = [x for x in r if x["type"] == "text" and x["layoutLabel"] == "Text"]
    short_body = sum(1 for x in body if len(x["content"]) < 20)
    rows.append(
        {
            "name": name,
            "ms": d["ms"],
            "pages": pages,
            "regions": len(r),
            "chars": len(text),
            "cjk%": round(100 * len(CJK.findall(text)) / max(1, len(text))),
            "body": len(body),
            "body<20": short_body,
            "radicals": len(RADICAL.findall(text)),
            "cnkiMark": sum(1 for x in r if CNKI_MARK.search(x["content"])),
            "refHead": sum(1 for x in r if REF_HEAD.match(x["content"])),
            "refLabel": labels.get("reference", 0) + labels.get("reference_content", 0),
            "figCap": sum(1 for x in r if x["layoutLabel"] == "Caption" and FIG.match(x["content"])),
            "tabs": sum(1 for x in r if x["type"] == "table"),
            "tabCap": sum(1 for x in r if x["type"] == "table" and x.get("caption") and TAB.match(x["caption"])),
            "figInBody": sum(1 for x in body if FIG.match(x["content"]) and len(x["content"]) < 80),
            "imgs": sum(1 for x in r if x["type"] == "image"),
            "labels": dict(labels.most_common(6)),
        }
    )

for row in rows:
    print(json.dumps(row, ensure_ascii=False))
