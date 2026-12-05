"""Same rule as cjk-font-scan.py, over a list of paths: which PDFs make MuPDF substitute its built-in CJK font.

Reads only the font dictionaries; prints a count and the matching paths to a result file. A PDF that takes longer
than the per-file limit (a huge scan) is skipped and counted.
"""
import signal
import sys

from pypdf import PdfReader

CJK_COLLECTIONS = {"GB1", "CNS1", "Japan1", "Korea1"}
KNOWN_CJK = ["SimFang", "SimHei", "SimKai", "SimLi", "SimSun", "Song", "MingLiU", "Gothic", "Mincho", "Batang", "Gulim", "Dotum"]


class Slow(Exception):
    pass


def on_alarm(signum, frame):
    raise Slow()


def fonts_in(resources, seen, depth=0):
    if resources is None or depth > 4:
        return
    resources = resources.get_object()
    for font in (resources.get("/Font") or {}).values():
        font = font.get_object()
        if id(font) not in seen:
            seen.add(id(font))
            yield font
    for xobject in (resources.get("/XObject") or {}).values():
        xobject = xobject.get_object()
        if xobject.get("/Subtype") == "/Form":
            yield from fonts_in(xobject.get("/Resources"), seen, depth + 1)


def substituted_cjk(font):
    if font.get("/Subtype") != "/Type0":
        return None
    descendants = font.get("/DescendantFonts")
    if not descendants:
        return None
    cid = descendants[0].get_object()
    descriptor = cid.get("/FontDescriptor")
    descriptor = descriptor.get_object() if descriptor else {}
    if any(k in descriptor for k in ("/FontFile", "/FontFile2", "/FontFile3")):
        return None
    info = cid.get("/CIDSystemInfo")
    info = info.get_object() if info else {}
    ordering = str(info.get("/Ordering", ""))
    base = str(cid.get("/BaseFont", font.get("/BaseFont", "")))
    if ordering in CJK_COLLECTIONS:
        return base or ordering
    if ordering == "Identity" and any(name in base for name in KNOWN_CJK):
        return base
    return None


paths = [line.rstrip("\n") for line in open(sys.argv[1], encoding="utf-8", errors="surrogateescape") if line.strip()]
signal.signal(signal.SIGALRM, on_alarm)
hits, unreadable, slow = [], 0, 0
for i, path in enumerate(paths):
    signal.alarm(20)
    try:
        reader = PdfReader(path, strict=False)
        seen, names = set(), set()
        for page in reader.pages:
            for font in fonts_in(page.get("/Resources"), seen):
                name = substituted_cjk(font)
                if name:
                    names.add(name)
        if names:
            hits.append((path, len(reader.pages), sorted(names)))
    except Slow:
        slow += 1
    except Exception:
        unreadable += 1
    finally:
        signal.alarm(0)
    if (i + 1) % 2000 == 0:
        print(f"  {i + 1}/{len(paths)} scanned, {len(hits)} hits", flush=True)
with open(sys.argv[2], "w", encoding="utf-8", errors="surrogateescape") as out:
    for path, pages, fonts in hits:
        out.write(f"{path}\t{pages}\t{'|'.join(fonts[:6])}\n")
print(f"PDFs scanned: {len(paths)} (unreadable {unreadable}, over 20 s {slow})")
print(f"PDFs that need MuPDF's built-in CJK font: {len(hits)}")
