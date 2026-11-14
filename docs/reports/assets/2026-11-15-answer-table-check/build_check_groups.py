"""Inputs for the row-check measurement (scripts/experiment-row-check.ts), 2026-11-15.

Usage: python3 -I build_check_groups.py <path/to/app.db> <out/groups.json>
One group per answer: the baseline's 24 stored answers (rows.json, R###) and the comparison's 92
generated answers (experiment/rows.json, T###, grouped by question and letter). Each group carries
the question, the answer's cited table rows under their headers, the cited passages (with section or
caption and extraction note) and those papers' abstracts: the material the answer model read.
"""
import collections, json, os, sqlite3, sys

db, out = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
baseline = json.load(open(f"{here}/rows.json"))
experiment = json.load(open(f"{here}/experiment/rows.json"))
groups = collections.OrderedDict()
for r in baseline:
    groups.setdefault(("B", r["query_id"]), []).append(dict(id=r["rid"], row=r["row"], cites=r["cites"], header=None))
for r in experiment:
    groups.setdefault(("E", f"{r['query_id']}:{r['letter']}"), []).append(dict(id=r["rid"], row=r["row"], cites=r["cites"], header=None))

# Headers: the baseline kept them in its materials, the comparison in blind rows; both are rebuilt from the answers.
def table_headers(answer):
    lines, found = answer.split("\n"), {}
    for i, line in enumerate(lines):
        if line.strip().startswith("|") and i + 1 < len(lines) and lines[i + 1].strip().startswith("|") and set(lines[i + 1].replace("|", "").strip()) <= set("-: "):
            j = i + 2
            while j < len(lines) and lines[j].strip().startswith("|"):
                found[lines[j]] = line
                j += 1
    return found

answers = {}
for qid in {k[1] for k in groups if k[0] == "B"}:
    answers[("B", qid)] = c.execute("select answer from queries where id=?", (qid,)).fetchone()[0]
letters = {(r["query_id"], r["arm"], r["rep"]): r["letter"] for r in experiment}
for a in json.load(open(f"{here}/experiment/answers.json")):
    letter = letters.get((a["queryId"], a["arm"], a["rep"]))
    if letter is not None:
        answers[("E", f"{a['queryId']}:{letter}")] = a["answer"]

result = []
for key, rows in groups.items():
    qid = key[1].split(":")[0]
    question = c.execute("select question from queries where id=?", (qid,)).fetchone()[0]
    hdr = table_headers(answers[key])
    parts = [f"## Question\n{question}\n", "## Table rows to check"]
    last = None
    for r in rows:
        h = hdr.get(r["row"], "(header not found)").strip()
        if h != last:
            parts.append(f"\nTable header: {h}")
            last = h
        parts.append(f"- {r['id']}: {r['row'].strip()}")
    parts.append("\n## Cited passages (what the answer was written from)")
    works, ids = {}, sorted({cid for r in rows for cid in r["cites"]})
    for cid in ids:
        row = c.execute(
            "select work_id, source_text, section, object_type, extraction_issue from contexts where query_id=? and id=?", (qid, cid)
        ).fetchone()
        if row is None:
            parts.append(f"\n### [{cid}] (passage not found)")
            continue
        wid, txt, sec, ot, issue = row
        if wid and wid not in works:
            works[wid] = c.execute("select title, year, abstract from works where id=?", (wid,)).fetchone()
        title, year = (works[wid][0], works[wid][1]) if wid else ("?", "?")
        meta = "; ".join(s for s in (sec and f"Section/caption: {sec}", ot and f"Type: {ot}", issue and f"Extraction note: {issue}") if s)
        parts.append(f"\n### [{cid}] Paper: {title} ({year})" + (f"\n{meta}" if meta else "") + f"\n{(txt or '').strip()}")
    parts.append("\n## Abstracts of these papers (the answer model also read them)")
    for title, year, abstract in works.values():
        parts.append(f"\n### {title} ({year})\n{(abstract or '(no abstract)').strip()}")
    result.append(dict(gid=f"{key[0]}:{key[1]}", rows=[r["id"] for r in rows], user="\n".join(parts)))
json.dump(result, open(out, "w"), ensure_ascii=False)
print("groups", len(result), "rows", sum(len(g["rows"]) for g in result), "max chars", max(len(g["user"]) for g in result))
