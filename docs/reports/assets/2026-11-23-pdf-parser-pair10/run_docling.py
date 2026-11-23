"""Run Docling (default pipeline) on every PDF in PDF_DIR; write regions in reading order for score.py.

Usage: python run_docling.py PDF_DIR OUT_DIR
Region = {type: "table"|"text", layoutLabel, content}; tables as Markdown (header row + separator + data rows).
"""
import json, os, sys, time

from docling.document_converter import DocumentConverter
from docling_core.types.doc import TableItem, TextItem, PictureItem

pdf_dir, out_dir = sys.argv[1], sys.argv[2]
os.makedirs(out_dir, exist_ok=True)
conv = DocumentConverter()
files = sorted(f for f in os.listdir(pdf_dir) if f.endswith(".pdf"))
for i, f in enumerate(files):
    out = os.path.join(out_dir, f.replace(".pdf", ".json"))
    if os.path.exists(out):
        continue
    t0 = time.perf_counter()
    try:
        doc = conv.convert(os.path.join(pdf_dir, f)).document
    except Exception as e:  # one paper failing must not stop the run; recorded as a .fail like extract.mts
        open(out.replace(".json", ".fail"), "w").write(repr(e))
        print("FAIL", f, repr(e)[:200], flush=True)
        continue
    secs = time.perf_counter() - t0
    regions = []
    for item, _ in doc.iterate_items():
        if isinstance(item, TableItem):
            regions.append({"type": "table", "layoutLabel": "table", "caption": item.caption_text(doc),
                            "content": item.export_to_markdown(doc)})
        elif isinstance(item, PictureItem):
            continue
        elif isinstance(item, TextItem):
            regions.append({"type": "text", "layoutLabel": str(item.label), "content": item.text})
    json.dump({"seconds": secs, "pages": doc.num_pages(), "regions": regions}, open(out, "w"))
    print("DONE", f, f"{secs:.1f}s", doc.num_pages(), "pages", len(regions), "regions", flush=True)
