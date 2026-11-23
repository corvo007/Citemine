"""Score local PDF extraction against PMC JATS: layout (what text lands where), reading order, table structure.

Usage: python3 -I score.py EVAL_DIR JATS_XML_DIR
Reads EVAL_DIR/sample.json and EVAL_DIR/out/<pmcid>.json|.fail; writes EVAL_DIR/scores.json and prints a summary.

Ground truth stream = article title + abstracts + body in JATS order, without floats (tables, figures, display
formulas, boxed text, supplementary material), whose position in a PDF is the typesetter's choice.
"""
import bisect, collections, json, os, re, statistics, sys, unicodedata, xml.etree.ElementTree as ET

EVAL, XML = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else "out"
FLOATS = {"table-wrap", "fig", "disp-formula", "boxed-text", "supplementary-material", "table-wrap-foot", "fig-group"}


def toks(s):
    return re.findall(r"[a-z0-9]+", unicodedata.normalize("NFKC", s).lower())


def grams(t, n):
    return [tuple(t[i : i + n]) for i in range(len(t) - n + 1)]


# Inline markup continues a word ("H<sub>2</sub>O"); every other element (paragraph, title, label, table cell,
# citation field) is its own run of text, as it is on the page.
INLINE = {
    "italic", "bold", "sup", "sub", "sc", "monospace", "underline", "overline", "roman", "sans-serif", "strike",
    "xref", "ext-link", "uri", "email", "named-content", "styled-content", "abbrev", "inline-formula", "inline-graphic",
    "math", "mi", "mn", "mo", "ms", "mtext", "mrow", "msub", "msup", "msubsup", "mfrac", "msqrt", "mroot", "mover",
    "munder", "munderover", "mfenced", "mstyle", "mspace", "mpadded", "semantics", "annotation", "tex-math",
}


def text(e):
    if e is None:
        return ""
    out = [e.text or ""]
    for ch in e:
        sep = "" if isinstance(ch.tag, str) and ch.tag in INLINE else " "
        out += [sep, text(ch), sep, ch.tail or ""]
    return "".join(out)


def strip_ns(root):
    for el in root.iter():
        if isinstance(el.tag, str) and "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]
    return root


def without_floats(e):
    for parent in e.iter():
        for ch in list(parent):
            if ch.tag in FLOATS:
                parent.remove(ch)
    return e


def norm(s):
    return " ".join(toks(s))


def gt_grids(root):
    """JATS tables as span-expanded grids; header rows (thead) marked."""
    out = []
    for tw in root.iter("table-wrap"):
        grid, r = {}, 0
        for tr in tw.iter("tr"):
            c = 0
            for cell in [x for x in tr if x.tag in ("td", "th")]:
                while (r, c) in grid:
                    c += 1
                rs, cs, v = int(cell.get("rowspan") or 1), int(cell.get("colspan") or 1), norm(text(cell))
                for i in range(rs):
                    for j in range(cs):
                        grid[(r + i, c + j)] = v
                c += cs
            r += 1
        head = set(range(sum(1 for thead in tw.iter("thead") for _ in thead.iter("tr"))))
        if not grid:
            continue
        R, C = max(k[0] for k in grid) + 1, max(k[1] for k in grid) + 1
        rows = [[grid.get((i, j), "") for j in range(C)] for i in range(R)]
        out.append({"rows": rows, "head": head})
    return out


def load_gt(pmcid):
    root = strip_ns(ET.parse(f"{XML}/{pmcid}.xml").getroot())
    raw = unicodedata.normalize("NFKC", text(root)).lower()
    all_tok = toks(raw)
    grids = gt_grids(root)
    captions = [norm(text(c)) for c in root.iter("caption")]
    title = root.find(".//article-meta//article-title")
    abstracts = [a for a in root.iter("abstract")]
    body = root.find(".//body")
    front = [("title", toks(text(title)))] + [("abstract", toks(text(without_floats(a)))) for a in abstracts]
    stream, starts = [], []
    for name, t in front + [("body", toks(text(without_floats(body))) if body is not None else [])]:
        starts.append((len(stream), name))
        stream += t
    return stream, all_tok, grids, [c for c in captions if c], raw, starts


def lis_indices(seq):
    """Indices of one longest strictly increasing subsequence."""
    tails, tails_idx, prev = [], [], [-1] * len(seq)
    for i, v in enumerate(seq):
        k = bisect.bisect_left(tails, v)
        if k == len(tails):
            tails.append(v)
            tails_idx.append(i)
        else:
            tails[k], tails_idx[k] = v, i
        prev[i] = tails_idx[k - 1] if k > 0 else -1
    out, i = [], tails_idx[-1] if tails_idx else -1
    while i >= 0:
        out.append(i)
        i = prev[i]
    return set(out)


def md_rows(region):
    return md_table(region)[0] + md_table(region)[1]


def md_table(region):
    """(header rows, data rows) of a Markdown table region; a table without a separator line is all data."""
    head, data, seen_sep = [], [], False
    for l in region["content"].split("\n"):
        l = l.strip()
        if not l.startswith("|"):
            continue
        if re.fullmatch(r"\|[\s\-:|]+\|", l):
            seen_sep = True
            continue
        (data if seen_sep else head).append([norm(x) for x in l.strip("|").split("|")])
    return (head, data) if seen_sep else ([], head)


def dedupe(seq):
    return [v for i, v in enumerate(seq) if i == 0 or v != seq[i - 1]]


def relations(rows):
    """ICDAR 2013 adjacency relations: each non-empty cell with its next non-empty neighbour to the right and below.
    Span repeats collapse, so a cell spanning columns relates once, as on the page."""
    rel = set()
    for row in rows:
        seq = dedupe([v for v in row if v])
        rel |= {(a, b, "h") for a, b in zip(seq, seq[1:])}
    for j in range(max((len(r) for r in rows), default=0)):
        col = dedupe([r[j] for r in rows if j < len(r) and r[j]])
        rel |= {(a, b, "v") for a, b in zip(col, col[1:])}
    return rel


def score_paper(pmcid, regions):
    stream, all_tok, grids, captions, raw, starts = load_gt(pmcid)
    block_of = lambda p: [i for i, (s, _) in enumerate(starts) if s <= p][-1]
    # Line-break hyphens left inside words: "abla-tion" where JATS has "ablation" and never "abla-tion".
    vocab = set(all_tok)
    split_words = compounds = wrong_joins = 0
    for r in regions:
        if r["type"] == "table":
            continue
        for m in re.finditer(r"([^\W\d_]+)[-\u00ad\u2010]([^\W\d_]+)", unicodedata.normalize("NFKC", r["content"])):
            a, b = m.group(1).lower(), m.group(2).lower()
            if f"{a}-{b}" in raw or f"{a}\u2010{b}" in raw:
                compounds += 1
            elif a + b in vocab:
                split_words += 1
        # The opposite error: a compound joined into one word ("nonsmall") where JATS writes "non-small".
        for m in re.finditer(r"[^\W\d_]{5,}", unicodedata.normalize("NFKC", r["content"])):
            w = m.group(0).lower()
            if w not in vocab and any(f"{w[:i]}-{w[i:]}" in raw for i in range(2, len(w) - 1)):
                wrong_joins += 1
    # Extracted stream in output order, each token tagged with its region.
    ext, owner = [], []
    for i, r in enumerate(regions):
        t = toks(r["content"])
        ext += t
        owner += [i] * len(t)
    kind = lambda i: "table" if regions[i]["type"] == "table" else regions[i]["layoutLabel"]

    # ── Layout: body recall and where body text lands ──
    ext5 = collections.defaultdict(list)
    for p, g in enumerate(grams(ext, 5)):
        ext5[g].append(p)
    body5 = set(grams(stream, 5))
    found = [g for g in body5 if g in ext5]
    landed = collections.Counter(kind(owner[ext5[g][0]]) for g in found)
    # ── Layout: extracted tokens with no counterpart anywhere in the article (JATS incl. front/back/floats) ──
    jats_grams = {n: set(grams(all_tok, n)) for n in range(1, 6)}
    foreign = collections.Counter()
    foreign_examples = []
    for i, r in enumerate(regions):
        t = toks(r["content"])
        if not t:
            continue
        n = min(5, len(t))
        covered = [False] * len(t)
        for p, g in enumerate(grams(t, n)):
            if g in jats_grams[n]:
                covered[p : p + n] = [True] * n
        miss = covered.count(False)
        foreign[kind(i)] += miss
        foreign[("all", kind(i))] += len(t)
        if miss >= 0.8 * len(t) and len(t) >= 3:
            foreign_examples.append((kind(i), r["pageNum"], r["content"][:120].replace("\n", " ")))
    # A table region carries its title in `caption`, outside its grid.
    cap_tok = [x for r in regions if r["type"] == "table" for x in toks(r.get("caption") or "") + ["|"]]
    cap5 = set(ext5.keys()) | set(grams(cap_tok, 5))
    cap_text = f" {' '.join(ext)} {' '.join(cap_tok)} "
    cap_found = sum(1 for c in captions if cap5 & set(grams(c.split(), 5)) or (len(c.split()) < 5 and f" {c} " in cap_text))

    # ── Reading order: unique 8-gram anchors of the GT stream, located in the extracted stream ──
    gt8, ex8 = collections.Counter(grams(stream, 8)), collections.Counter(grams(ext, 8))
    ex_pos = {g: p for p, g in enumerate(grams(ext, 8)) if ex8[g] == 1}
    anchors = [(p, ex_pos[g]) for p, g in enumerate(grams(stream, 8)) if gt8[g] == 1 and g in ex_pos]
    # Non-overlapping anchors: one per 8 GT tokens, so every stretch of text weighs by its length.
    spaced = []
    for a in anchors:
        if not spaced or a[0] >= spaced[-1][0] + 8:
            spaced.append(a)
    anchors = spaced
    seq = [e for _, e in anchors]
    keep = lis_indices(seq)
    backward = [(seq[k - 1], seq[k]) for k in range(1, len(seq)) if seq[k] < seq[k - 1]]
    displaced = [k for k in range(len(seq)) if k not in keep]
    displaced_pages = collections.Counter("page 1" if regions[owner[seq[k]]]["pageNum"] == 1 else "later pages" for k in displaced)
    displaced_kinds = collections.Counter(kind(owner[seq[k]]) for k in displaced)
    # Body order (columns, pages) apart from where the front matter lands: a publisher may print an abstract
    # after the body or put highlights in a box, but body text read out of column order is always wrong.
    body_block = len(starts) - 1
    body_seq = [e for p, e in anchors if block_of(p) == body_block]
    body_keep = lis_indices(body_seq)
    body_displaced = [k for k in range(len(body_seq)) if k not in body_keep]
    body_start = sorted(body_seq)[len(body_seq) // 20] if body_seq else None
    front_after = []
    for b, (_, name) in enumerate(starts[:-1]):
        es = sorted(e for p, e in anchors if block_of(p) == b)
        if es and body_start is not None and es[len(es) // 2] > body_start:
            front_after.append((name, regions[owner[es[len(es) // 2]]]["pageNum"]))
    order_examples = []
    for k in displaced[:3]:
        e = seq[k]
        order_examples.append((regions[owner[e]]["pageNum"], kind(owner[e]), " ".join(ext[e : e + 12])))

    # ── Tables ──
    tregs = [r for r in regions if r["type"] == "table"]
    any_str = f" {' '.join(ext)} "
    # A region counts for every JATS table whose cells it holds: the PDF may print several JATS tables as
    # one, and short numeric cells recur across tables, so exclusive ownership credits the wrong table.
    # Cells of one or two characters ("1", "p", "-") say nothing about which table a region holds.
    gt_cells = [{v for row in g["rows"] for v in row if v} for g in grids]
    flats = [f" {norm(r['content'])} " for r in tregs]
    def held(cs, flat):
        telling = [c for c in cs if len(c) >= 3] or list(cs)
        return sum(f" {c} " in flat for c in telling) / len(telling) if telling else 0
    # A region goes to the table it matches best, and also to any table it holds most of (several JATS
    # tables printed as one); two similar tables do not claim each other's region.
    holds = [[held(cs, flat) for flat in flats] for cs in gt_cells]
    best_table = [max(range(len(gt_cells)), key=lambda k: holds[k][j]) if gt_cells and max(holds[k][j] for k in range(len(gt_cells))) >= 0.2 else None for j in range(len(tregs))]
    tables, claimed = [], set()
    for k, g in enumerate(grids):
        rows = [row for row in g["rows"] if sum(1 for v in row if v) >= 1]
        cells = list(gt_cells[k])
        if not cells:
            continue
        picked = [j for j in range(len(tregs)) if best_table[j] == k or holds[k][j] >= 0.6]
        claimed.update(picked)
        tstr = " " + " ".join(norm(tregs[j]["content"]) for j in picked) + " "
        mstr = [f" {' '.join(m)} " for j in picked for m in md_rows(tregs[j])]
        multi = [row for row in rows if sum(1 for v in row if v) >= 2]
        gt_rel = relations([row for i, row in enumerate(g["rows"]) if i not in g["head"]])
        ext_rel = set()
        for j in picked:
            ext_rel |= relations(md_table(tregs[j])[1])
        head_cells = {v for i in g["head"] for v in g["rows"][i] if v}
        gt_data = [row for i, row in enumerate(g["rows"]) if i not in g["head"] and any(row)]
        ext_data = [row for j in picked for row in md_table(tregs[j])[1] if any(row)]
        ext_head = [row for j in picked for row in md_table(tregs[j])[0]]
        head_str = " " + " ".join(" ".join(x for row in md_table(tregs[j])[0] for x in row) for j in picked) + " "
        cell_in = sum(f" {c} " in tstr for c in cells) / len(cells)
        tables.append(
            {
                "detected": bool(picked) and cell_in >= 0.5,
                "pickedRegions": picked,
                "regions": len(picked),
                "cellInTable": cell_in,
                "cellAnywhere": sum(f" {c} " in any_str for c in cells) / len(cells),
                "rowIntegrity": sum(any(all(f" {c} " in m for c in row if c) for m in mstr) for row in multi) / max(1, len(multi)),
                "adjRecall": len(gt_rel & ext_rel) / len(gt_rel) if gt_rel else None,
                "adjPrecision": len(gt_rel & ext_rel) / len(ext_rel) if ext_rel else 0.0,
                "gtDataRows": len(gt_data),
                "extDataRows": len(ext_data),
                "gtCols": max((len(dedupe([v for v in row if v])) for row in gt_data), default=0),
                "extCols": max((len(row) for row in ext_head + ext_data), default=0),
                "gtCellsPerRow": statistics.median([len(dedupe([v for v in row if v])) for row in gt_data]) if gt_data else 0,
                "extCellsPerRow": statistics.median([len(dedupe([v for v in row if v])) for row in ext_data]) if ext_data else 0,
                "captionInHeader": any(re.match(r"table\s*[0-9ivx]+\b", v) for row in ext_head for v in row),
                "repeatedHeader": any(len(row) >= 2 and len(set(v for v in row if v)) < len([v for v in row if v]) for row in ext_head),
                "flag": next((tregs[j].get("issue") or {}).get("kind") for j in picked) if picked else None,
                "headerRecall": sum(f" {c} " in head_str for c in head_cells) / len(head_cells) if head_cells else None,
                "rows": len(rows),
                "cols": len(rows[0]) if rows else 0,
            }
        )
    spurious = []
    for j, r in enumerate(tregs):
        if j in claimed:
            continue
        t = toks(r["content"])
        body_share = sum(1 for g in grams(t, 5) if g in body5) / max(1, len(t) - 4)
        spurious.append({"page": r["pageNum"], "bodyShare": body_share, "issue": (r.get("issue") or {}).get("kind"), "text": r["content"][:100]})
    return {
        "gtTokens": len(stream),
        "splitWords": split_words,
        "compounds": compounds,
        "wrongJoins": wrong_joins,
        "extTokens": len(ext),
        "bodyRecall": len(found) / max(1, len(body5)),
        "bodyLanded": dict(landed),
        "foreign": {k: v for k, v in foreign.items() if isinstance(k, str)},
        "tokensByKind": {k[1]: v for k, v in foreign.items() if isinstance(k, tuple)},
        "foreignExamples": foreign_examples[:8],
        "captions": len(captions),
        "captionsFound": cap_found,
        "anchors": len(seq),
        "inOrder": len(keep) / max(1, len(seq)),
        "backwardJumps": len(backward),
        "displacedPages": dict(displaced_pages),
        "bodyAnchors": len(body_seq),
        "bodyInOrder": len(body_keep) / max(1, len(body_seq)),
        "bodyDisplacedPages": dict(collections.Counter("page 1" if regions[owner[body_seq[k]]]["pageNum"] == 1 else "later pages" for k in body_displaced)),
        "frontAfterBody": front_after,
        "displacedKinds": dict(displaced_kinds),
        "orderExamples": order_examples,
        "tables": tables,
        "extTables": len(tregs),
        "spuriousTables": spurious,
        "tableIssues": collections.Counter((r.get("issue") or {}).get("kind") for r in tregs if r.get("issue")),
    }


sample = json.load(open(f"{EVAL}/sample.json"))
res, fails, secs = {}, {}, []
for a in sample:
    pid = a["pmcid"]
    if os.path.exists(f"{EVAL}/{OUT}/{pid}.fail"):
        fails[pid] = open(f"{EVAL}/{OUT}/{pid}.fail").read()[:160]
        continue
    if not os.path.exists(f"{EVAL}/{OUT}/{pid}.json"):
        continue
    d = json.load(open(f"{EVAL}/{OUT}/{pid}.json"))
    secs.append(d["seconds"])
    res[pid] = {"prefix": a["prefix"], "seconds": d["seconds"], **score_paper(pid, d["regions"])}
json.dump({"papers": res, "fails": fails}, open(f"{EVAL}/scores-{OUT}.json" if OUT != "out" else f"{EVAL}/scores.json", "w"), indent=1, default=list)

P = list(res.values())
pct = lambda xs, q: sorted(xs)[min(len(xs) - 1, int(q * len(xs)))]
print(f"papers scored {len(P)}, failed {len(fails)}, median {statistics.median(secs):.1f}s/paper")
for pid, why in fails.items():
    print(f"   FAIL {pid}: {why}")
rec = [p["bodyRecall"] for p in P]
print(f"\nLAYOUT  body recall: mean {statistics.mean(rec):.3f}, median {statistics.median(rec):.3f}, p10 {pct(rec, 0.1):.3f}; papers < 0.80: {sum(r < 0.8 for r in rec)}")
landed = collections.Counter()
for p in P:
    landed.update(p["bodyLanded"])
tot = sum(landed.values())
print("  body text lands in: " + ", ".join(f"{k} {v / tot:.1%}" for k, v in landed.most_common(8)))
fk, tk = collections.Counter(), collections.Counter()
for p in P:
    fk.update(p["foreign"])
    tk.update(p["tokensByKind"])
print(f"  extracted tokens with no JATS counterpart: {sum(fk.values()) / sum(tk.values()):.1%} overall; by region kind:")
for k, v in tk.most_common(10):
    print(f"     {k:16} {v:8} tokens, {fk[k] / v:.1%} foreign")
sw = sum(p["splitWords"] for p in P)
print(f"  compounds joined into one word (JATS keeps the hyphen): {sum(p['wrongJoins'] for p in P)}")
print(f"  words left split by a line-break hyphen: {sw} ({1000 * sw / sum(p['extTokens'] for p in P):.2f} per 1000 tokens; papers with any {sum(p['splitWords'] > 0 for p in P)}); hyphenated compounds kept: {sum(p['compounds'] for p in P)}")
print(f"  captions found: {sum(p['captionsFound'] for p in P)}/{sum(p['captions'] for p in P)}")
io = [p["inOrder"] for p in P if p["anchors"] >= 20]
bj = [p["backwardJumps"] for p in P if p["anchors"] >= 20]
print(f"\nREADING ORDER ({len(io)} papers with >= 20 anchors)")
print(f"  anchors in order: mean {statistics.mean(io):.3f}, median {statistics.median(io):.3f}, p10 {pct(io, 0.1):.3f}")
print(f"  papers with no backward jump {sum(b == 0 for b in bj)}, 1-2 jumps {sum(1 <= b <= 2 for b in bj)}, 3+ jumps {sum(b >= 3 for b in bj)}; papers < 0.95 in order: {sum(x < 0.95 for x in io)}")
bo = [p["bodyInOrder"] for p in P if p["bodyAnchors"] >= 20]
print(f"  body text alone ({len(bo)} papers): in order mean {statistics.mean(bo):.3f}, median {statistics.median(bo):.3f}; papers fully in order {sum(x == 1 for x in bo)}, >= 0.98 {sum(x >= 0.98 for x in bo)}, < 0.95 {sum(x < 0.95 for x in bo)}")
fa = collections.Counter()
for p in P:
    fa.update({name for name, _ in p["frontAfterBody"]})
print(f"  front matter placed after the start of the body: title in {fa['title']} papers, an abstract in {sum(1 for p in P if any(n == 'abstract' for n, _ in p['frontAfterBody']))} papers (of {len(P)}); on page 1: {sum(1 for p in P if any(pg == 1 for _, pg in p['frontAfterBody']))}")
dp, dk = collections.Counter(), collections.Counter()
for p in P:
    dp.update(p["displacedPages"])
    dk.update(p["displacedKinds"])
print(f"  displaced anchors: {sum(dp.values())} of {sum(p['anchors'] for p in P)}; " + ", ".join(f"{k} {v}" for k, v in dp.most_common()) + "; by region kind " + ", ".join(f"{k} {v}" for k, v in dk.most_common(6)))
T = [t for p in P for t in p["tables"]]
print(f"\nTABLES  {len(T)} JATS tables in {sum(1 for p in P if p['tables'])} papers; extracted table regions {sum(p['extTables'] for p in P)}")
print(f"  detected as a table: {sum(t['detected'] for t in T) / len(T):.1%}; cells anywhere {statistics.mean(t['cellAnywhere'] for t in T):.3f}, in table regions {statistics.mean(t['cellInTable'] for t in T):.3f}")
D = [t for t in T if t["detected"]]
A = [t for t in D if t["adjRecall"] is not None]
print(f"  of detected tables ({len(D)}): row integrity {statistics.mean(t['rowIntegrity'] for t in D):.3f}; data-cell adjacency recall {statistics.mean(t['adjRecall'] for t in A):.3f}, precision {statistics.mean(t['adjPrecision'] for t in A):.3f}; header cells in header {statistics.mean(t['headerRecall'] for t in D if t['headerRecall'] is not None):.3f}")
f1 = [2 * t["adjRecall"] * t["adjPrecision"] / (t["adjRecall"] + t["adjPrecision"]) if t["adjRecall"] + t["adjPrecision"] else 0 for t in A]
print(f"  adjacency F1 per table: median {statistics.median(f1):.3f}; >= 0.9 {sum(f >= 0.9 for f in f1)}, 0.5-0.9 {sum(0.5 <= f < 0.9 for f in f1)}, < 0.5 {sum(f < 0.5 for f in f1)} of {len(f1)}")
W = [t for t in A if 2 * t["adjRecall"] * t["adjPrecision"] / max(1e-9, t["adjRecall"] + t["adjPrecision"]) < 0.9]
cause = collections.Counter()
for t in W:
    if t["extDataRows"] > 1.3 * t["gtDataRows"]: cause["rows split (multi-line cells become rows)"] += 1
    if t["extDataRows"] < 0.7 * t["gtDataRows"]: cause["rows merged"] += 1
    if t["extCellsPerRow"] < 0.7 * t["gtCellsPerRow"]: cause["cells merged within rows"] += 1
    if t["captionInHeader"]: cause["caption read as header"] += 1
    if t["repeatedHeader"]: cause["header text repeated across columns"] += 1
    if t["flag"]: cause[f"flagged {t['flag']}"] += 1
print(f"  {len(W)} detected tables below F1 0.9; signs: " + "; ".join(f"{k} {v}" for k, v in cause.most_common()))
S = [s for p in P for s in p["spuriousTables"]]
print(f"  table regions matching no JATS table: {len(S)} (mostly body text: {sum(s['bodyShare'] >= 0.5 for s in S)})")
iss = collections.Counter()
for p in P:
    iss.update(p["tableIssues"])
print(f"  flagged table regions: {dict(iss)}")
