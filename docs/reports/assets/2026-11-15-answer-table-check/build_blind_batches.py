"""Blind judging batches for the 2026-11-15 table-rule comparison.

Usage: python3 -I build_blind_batches.py <path/to/app.db> <answers_dir> <out_dir> [batches=6]
<answers_dir> holds one JSON per question from scripts/experiment-table-rows.ts. Every cited table row
of every answer gets an id T###; each answer gets a random letter within its question; the letter → arm
map goes to arms.json, kept apart until review is done. Writes rows.json (id → question, letter, row,
cites), arms.json and batch*.md with each question's rows under their letters, then the union of their
cited passages and those papers' abstracts once per question (the material the answer model read).
"""
import glob, json, random, re, sqlite3, sys

db, answers_dir, out = sys.argv[1], sys.argv[2], sys.argv[3]
n_batches = int(sys.argv[4]) if len(sys.argv) > 4 else 6
rng = random.Random(20261115)
c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
cite = re.compile(r"\[(ctx-[0-9a-f]+)\]")
questions, rows_out, arms, tid = [], {}, {}, 0
for path in sorted(glob.glob(f"{answers_dir}/*.json")):
    gens = json.load(open(path))
    letters = rng.sample("ABCDEFGH", len(gens))
    q = dict(qid=gens[0]["queryId"], question=gens[0]["question"], gens=[], ids=set())
    for g, letter in sorted(zip(gens, letters), key=lambda x: x[1]):
        arms[f"{q['qid']}:{letter}"] = dict(arm=g["arm"], rep=g["rep"])
        lines, i, rows, t = g["answer"].split("\n"), 0, [], 0
        while i < len(lines):
            if lines[i].strip().startswith("|") and i + 1 < len(lines) and re.match(r"^\|?\s*:?-{3,}", lines[i + 1].strip()):
                header, j = lines[i], i + 2
                while j < len(lines) and lines[j].strip().startswith("|"):
                    cs = cite.findall(lines[j])
                    if cs:
                        tid += 1
                        rid = f"T{tid:03d}"
                        rows.append(dict(rid=rid, table=t, header=header, row=lines[j], cites=cs))
                        rows_out[rid] = dict(qid=q["qid"], letter=letter, row=lines[j], cites=cs, header=header)
                        q["ids"].update(cs)
                    j += 1
                t += 1
                i = j
            else:
                i += 1
        q["gens"].append(dict(letter=letter, rows=rows))
    questions.append(q)

def render(q):
    out_lines = [f"## 问题：{q['question']}\n", "同一问题有几份独立生成的回答（字母只是编号），逐份逐行判，互不参照。\n"]
    for g in q["gens"]:
        out_lines.append(f"### 回答 {g['letter']}\n")
        if not g["rows"]:
            out_lines.append("（这份回答没有带引用的表格行）\n")
            continue
        current = None
        for r in g["rows"]:
            if r["table"] != current:
                current = r["table"]
                out_lines.append(f"表 {current + 1} 表头：`{r['header'].strip()}`")
            out_lines.append(f"- **{r['rid']}**：`{r['row'].strip()}`")
        out_lines.append("")
    out_lines.append("### 被引段落（回答模型读到的原文）\n")
    works = {}
    for cid in sorted(q["ids"]):
        row = c.execute(
            "select work_id, source_text, section, object_type, extraction_issue from contexts where query_id=? and id=?", (q["qid"], cid)
        ).fetchone()
        if row is None:
            out_lines.append(f"#### [{cid}]  （库里找不到这一段）\n")
            continue
        wid, txt, sec, ot, issue = row
        if wid and wid not in works:
            works[wid] = c.execute("select title, year, abstract from works where id=?", (wid,)).fetchone()
        title, year = (works[wid][0], works[wid][1]) if wid else ("?", "?")
        out_lines.append(f"#### [{cid}]  论文：{title}（{year}）")
        meta = [s for s in (sec and f"章节 / 题注：{sec}", ot and f"类型：{ot}", issue and f"提取问题：{issue}") if s]
        if meta:
            out_lines.append("；".join(meta))
        out_lines.append("```\n" + (txt or "").strip() + "\n```\n")
    out_lines.append("### 这些论文的摘要（回答模型也读到了，附在每篇论文的第一段旁）\n")
    for title, year, abstract in works.values():
        ab = (abstract or "").strip()
        out_lines.append(f"#### {title}（{year}）\n" + ("```\n" + ab + "\n```\n" if ab else "（无摘要）\n"))
    return "\n".join(out_lines)

batches, load = [[] for _ in range(n_batches)], [0] * n_batches
for q in sorted(questions, key=lambda x: -sum(len(g["rows"]) for g in x["gens"])):
    i = load.index(min(load))
    batches[i].append(q)
    load[i] += sum(len(g["rows"]) for g in q["gens"])
for bi, batch in enumerate(batches):
    open(f"{out}/batch{bi + 1}.md", "w").write("\n\n---\n\n".join(render(q) for q in batch))
json.dump(rows_out, open(f"{out}/rows.json", "w"), ensure_ascii=False)
json.dump(arms, open(f"{out}/arms.json", "w"), ensure_ascii=False)
print("questions", len(questions), "rows", tid, "rows per batch", load)
