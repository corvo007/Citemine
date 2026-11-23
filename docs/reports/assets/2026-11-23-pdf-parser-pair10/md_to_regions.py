"""Turn a tool's Markdown output into score.py regions, in output order.

Usage: python md_to_regions.py MD_DIR OUT_DIR [TIMES_JSON]
Blocks are separated by blank lines. `#` lines are headings, HTML <table> blocks and pipe-table blocks are tables
(HTML is flattened to a Markdown grid, a spanned cell's text in its top-left cell), images are dropped.
"""
import html.parser, json, os, re, sys

md_dir, out_dir = sys.argv[1], sys.argv[2]
times = json.load(open(sys.argv[3])) if len(sys.argv) > 3 else {}
os.makedirs(out_dir, exist_ok=True)


class Grid(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows, self.cell, self.span, self.head_rows = [], None, (1, 1), 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "tr":
            self.rows.append([])
        elif tag in ("td", "th"):
            self.cell, self.span = [], (int(a.get("rowspan") or 1), int(a.get("colspan") or 1))
            if tag == "th" and len(self.rows) > self.head_rows:
                self.head_rows = len(self.rows)

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None and self.rows:
            self.rows[-1].append((" ".join("".join(self.cell).split()), self.span))
            self.cell = None

    def handle_data(self, d):
        if self.cell is not None:
            self.cell.append(d)


def html_table(src):
    g = Grid()
    g.feed(src)
    grid, pending = [], {}  # pending[(r, c)] = text carried down by rowspan
    for r, row in enumerate(g.rows):
        out, c = [], 0
        cells = iter(row)
        while True:
            while (r, c) in pending:
                out.append(pending.pop((r, c)))
                c += 1
            nxt = next(cells, None)
            if nxt is None:
                break
            t, (rs, cs) = nxt
            # The text sits in the span's top-left cell only: repeating it would multiply the token counts
            # of a block a tool wrongly spans over many cells.
            for k in range(cs):
                out.append(t if k == 0 else "")
                for d in range(1, rs):
                    pending[(r + d, c + k)] = ""
            c += cs
        grid.append(out)
    head = max(g.head_rows, 1) if grid else 0
    line = lambda cells: "| " + " | ".join(x.replace("|", "/") for x in cells) + " |"
    lines = [line(x) for x in grid[:head]] + ["| " + " | ".join("---" for _ in grid[0]) + " |"] if grid else []
    return "\n".join(lines + [line(x) for x in grid[head:]])


for f in sorted(os.listdir(md_dir)):
    if not f.endswith(".md"):
        continue
    md = open(os.path.join(md_dir, f)).read()
    regions = []
    for block in re.split(r"\n\s*\n", md):
        b = block.strip()
        if not b or re.fullmatch(r"!\[[^\]]*\]\([^)]*\)", b):
            continue
        if "<table" in b.lower():
            pre, _, rest = b.partition("<table")
            if pre.strip():
                regions.append({"type": "text", "layoutLabel": "text", "content": pre.strip()})
            regions.append({"type": "table", "layoutLabel": "table", "content": html_table("<table" + rest)})
        elif b.startswith("|"):
            regions.append({"type": "table", "layoutLabel": "table", "content": b})
        elif b.startswith("#"):
            regions.append({"type": "text", "layoutLabel": "section_header", "content": b.lstrip("#").strip()})
        else:
            regions.append({"type": "text", "layoutLabel": "text", "content": b})
    pid = f[:-3]
    json.dump({"seconds": times.get(pid), "regions": regions}, open(os.path.join(out_dir, pid + ".json"), "w"))
    print(pid, len(regions), "regions", sum(r["type"] == "table" for r in regions), "tables")
