"""Rebuild the 2026-11-15 comparison-table check materials from app.db (read-only).

Usage: python3 -I build_materials.py <path/to/app.db> <out_dir>
Takes the latest completed quick-search answer per question since 2026-10-21 (no Deep Research),
every Markdown table row that cites [ctx-…], and writes answers.json plus four batch*.md files with
each row's cited passages (text, section/caption, extraction note) and those papers' abstracts —
the same material the answer model read. Judges then fill verdicts per the report's protocol.
"""
import collections, json, re, sqlite3, sys

db, out = sys.argv[1], sys.argv[2]
c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
runs = c.execute(
    "select id, question, created_at, answer, search_mode from queries where list_only=0 and status='done' "
    "and answer is not null and answer!='' and search_mode!='deep_research' and created_at>='2026-10-21' order by created_at"
).fetchall()
latest = {}
for qid, q, ts, a, mode in runs:
    latest[q.strip()] = (qid, q, ts, a)
cite = re.compile(r"\[(ctx-[0-9a-f]+)\]")
answers, rid = [], 0
for qid, q, ts, a in latest.values():
    lines, i, rows, ids, t = a.split("\n"), 0, [], set(), 0
    while i < len(lines):
        if lines[i].strip().startswith("|") and i + 1 < len(lines) and re.match(r"^\|?\s*:?-{3,}", lines[i + 1].strip()):
            header, j = lines[i], i + 2
            while j < len(lines) and lines[j].strip().startswith("|"):
                cs = cite.findall(lines[j])
                if cs:
                    rid += 1
                    rows.append(dict(rid=f"R{rid:03d}", table=t, header=header, row=lines[j], cites=cs))
                    ids.update(cs)
                j += 1
            t += 1
            i = j
        else:
            i += 1
    if not rows:
        continue
    passages, works = {}, {}
    for cid in sorted(ids):
        wid, txt, sec, ot, issue = c.execute(
            "select work_id, source_text, section, object_type, extraction_issue from contexts where query_id=? and id=?", (qid, cid)
        ).fetchone()
        passages[cid] = dict(work=wid, section=sec, type=ot, issue=issue, text=txt)
        if wid and wid not in works:
            title, year, abstract = c.execute("select title, year, abstract from works where id=?", (wid,)).fetchone()
            works[wid] = dict(title=title, year=year, abstract=abstract)
    answers.append(dict(qid=qid, q=q, ts=ts, rows=rows, passages=passages, works=works))
json.dump(answers, open(f"{out}/answers.json", "w"), ensure_ascii=False)


def render(a, k):
    out_lines = [f"## 回答 {k}\n", f"**用户问题：** {a['q']}\n"]
    tables = collections.OrderedDict()
    for r in a["rows"]:
        tables.setdefault(r["table"], []).append(r)
    for ti, rows in tables.items():
        out_lines += [f"### 表 {ti + 1}\n", "表头：`" + rows[0]["header"].strip() + "`\n"]
        out_lines += [f"- **{r['rid']}**：`{r['row'].strip()}`" for r in rows] + [""]
    out_lines.append("### 被引段落（回答模型读到的原文）\n")
    for cid, p in a["passages"].items():
        w = a["works"].get(p["work"]) or {}
        out_lines.append(f"#### [{cid}]  论文：{w.get('title', '?')}（{w.get('year', '?')}）")
        meta = [s for s in (p["section"] and f"章节 / 题注：{p['section']}", p["type"] and f"类型：{p['type']}", p["issue"] and f"提取问题：{p['issue']}") if s]
        if meta:
            out_lines.append("；".join(meta))
        out_lines.append("```\n" + (p["text"] or "").strip() + "\n```\n")
    out_lines.append("### 这些论文的摘要（回答模型也读到了，附在每篇论文的第一段旁）\n")
    for w in a["works"].values():
        ab = (w["abstract"] or "").strip()
        out_lines.append(f"#### {w['title']}（{w['year']}）\n" + ("```\n" + ab + "\n```\n" if ab else "（无摘要）\n"))
    return "\n".join(out_lines)


batches, load = [[] for _ in range(4)], [0] * 4
for a in sorted(answers, key=lambda x: -len(x["rows"])):
    i = load.index(min(load))
    batches[i].append(a)
    load[i] += len(a["rows"])
for bi, batch in enumerate(batches):
    open(f"{out}/batch{bi + 1}.md", "w").write("\n\n---\n\n".join(render(a, k + 1) for k, a in enumerate(batch)))
print("answers", len(answers), "rows", rid, "rows per batch", load)
