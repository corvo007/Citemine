"""Build a synthetic Agentero vault for timing: N text papers (PAPER.md + NOTES.md with
wikilinks), M PDF-only papers (hardlinked PDF, no PAPER.md), N/10 concept notes.
Catalog rows are cloned from a template row produced by a real headless import."""
import os, random, sqlite3, subprocess, sys

vault, n_text, n_pdf, tpl_db, pdf_src = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], sys.argv[5]
rng = random.Random(20261201)
words = [w.strip().lower() for w in open("/usr/share/dict/words") if w.strip().isalpha() and 3 <= len(w.strip()) <= 12]
rng.shuffle(words)
vocab = words[:20000]
weights = [1.0 / (i + 1) for i in range(len(vocab))]  # Zipf-like
RARE = "pembrolizumab"   # injected into ~1% of papers
COMMON = vocab[200]       # naturally frequent word
print("common term:", COMMON)

def paragraph(nwords, inject=False):
    ws = rng.choices(vocab, weights=weights, k=nwords)
    if inject:
        ws.insert(rng.randrange(nwords), RARE)
    return " ".join(ws).capitalize() + "."

subprocess.run(["agentero", "vault", "create", vault, "--name", os.path.basename(vault), "--json", "--no-input"],
               check=True, stdout=subprocess.DEVNULL)
src = sqlite3.connect(tpl_db); src.row_factory = sqlite3.Row
tpl = dict(src.execute("select * from papers limit 1").fetchone()); src.close()
db = sqlite3.connect(os.path.join(vault, ".agentero", "catalog.sqlite"))
cols = list(tpl.keys())
ins = f"insert into papers ({','.join(cols)}) values ({','.join('?' * len(cols))})"

n_concepts = max(1, n_text // 10)
ids = [f"p{i:05d}" for i in range(n_text)]
rows = []
for i, pid in enumerate(ids):
    d = os.path.join(vault, "papers", pid); os.makedirs(d, exist_ok=True)
    inject = rng.random() < 0.01
    body = [f"# Synthetic paper {pid}", ""]
    for s in range(8):
        body += [f"## Section {s + 1}", ""]
        body += [paragraph(110, inject and s == 3 and p == 0) for p in range(6)]
        body.append("")
    open(os.path.join(d, "PAPER.md"), "w").write("\n".join(body))
    links = " ".join(f"[[papers/{ids[rng.randrange(n_text)]}/NOTES|ref]]" for _ in range(5))
    concept = f"[[Concept {rng.randrange(n_concepts)}]]"
    open(os.path.join(d, "NOTES.md"), "w").write(
        f"---\naliases:\n  - \"{pid}\"\n  - \"Synthetic paper {pid}\"\n---\n# Synthetic paper {pid}\n\n"
        f"## Summary\n\n{paragraph(60)}\n\nRelated: {links} {concept} [[papers/{ids[rng.randrange(n_text)]}/NOTES#Summary]]\n")
    r = dict(tpl); r.update(path=f"papers/{pid}", id=pid, title=f"Synthetic paper {pid}", body_source="pdf", body_quality="medium")
    rows.append([r[c] for c in cols])
for j in range(n_pdf):
    pid = f"q{j:05d}"; d = os.path.join(vault, "papers", pid); os.makedirs(d, exist_ok=True)
    os.link(pdf_src, os.path.join(d, f"{pid}.pdf"))
    r = dict(tpl); r.update(path=f"papers/{pid}", id=pid, title=f"PDF only {pid}")
    rows.append([r[c] for c in cols])
db.executemany(ins, rows); db.commit(); db.close()
os.makedirs(os.path.join(vault, "notes"), exist_ok=True)
for k in range(n_concepts):
    links = " ".join(f"[[Synthetic paper {ids[rng.randrange(n_text)]}]]" for _ in range(8)) if n_text else ""
    open(os.path.join(vault, "notes", f"Concept {k}.md"), "w").write(f"# Concept {k}\n\n{paragraph(80)}\n\n{links}\n")
print("built", vault, n_text, n_pdf, n_concepts)
