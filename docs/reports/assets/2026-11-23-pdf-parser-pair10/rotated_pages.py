"""List pages whose text runs at 90/270 degrees (tables printed sideways), for every PDF in the given dirs.

Usage: python rotated_pages.py OUT_JSON PDF_DIR...
Per page: share of non-space characters whose angle is within 10 degrees of 90 or 270 (page /Rotate folded in).
"""
import ctypes, json, math, os, sys
import pypdfium2 as pdfium
import pypdfium2.raw as raw

out, dirs = sys.argv[1], sys.argv[2:]
res = {}
for d in dirs:
    for f in sorted(os.listdir(d)):
        if not f.endswith(".pdf"):
            continue
        pdf = pdfium.PdfDocument(os.path.join(d, f))
        pages = []
        for i in range(len(pdf)):
            page = pdf[i]
            tp = page.get_textpage()
            n = tp.count_chars()
            side = total = 0
            for k in range(n):
                if raw.FPDFText_GetUnicode(tp.raw, k) in (32, 10, 13):
                    continue
                a = math.degrees(raw.FPDFText_GetCharAngle(tp.raw, k)) + page.get_rotation()
                a %= 180
                total += 1
                if abs(a - 90) < 10:
                    side += 1
            pages.append({"page": i + 1, "chars": total, "sideways": side, "rotate": page.get_rotation()})
        res[f[:-4]] = pages
json.dump(res, open(out, "w"))
hits = [(p, x["page"], x["sideways"], x["chars"]) for p, ps in res.items() for x in ps if x["chars"] >= 200 and x["sideways"] / x["chars"] > 0.3]
print(len(res), "papers;", len(hits), "pages with >30% sideways text in", len({h[0] for h in hits}), "papers")
