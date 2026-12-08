# -*- coding: utf-8 -*-
"""由 graph.json 生成证据关系图页面。用法：python3 -I build.py <slug>"""
import json, re, sys, math, unicodedata

slug = sys.argv[1]
TEMPLATE = "/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/docs/reports/assets/2026-12-08-cocitation-methods/evidence-map-demo/template.html"
g = json.load(open(f"{slug}/graph.json", encoding="utf-8"))
meta = json.load(open(f"{slug}/meta.json", encoding="utf-8"))
rep = open(f"{slug}/report.md", encoding="utf-8").read()
refs_all = json.load(open(f"{slug}/refs.json"))
cite = json.load(open(f"{slug}/cite_edges.json"))

# ---------- 节点标签换行 ----------
def width(s): return sum(1.0 if unicodedata.east_asian_width(c) in "WF" else 0.56 for c in s)
def wrap(label, limit=11.0):
    if width(label) <= limit: return label
    best, lines, cur = None, [], ""
    for ch in label:
        if width(cur + ch) > limit and cur: lines.append(cur); cur = ch
        else: cur += ch
    lines.append(cur)
    if len(lines) > 2:
        lines = [lines[0], lines[1][:-1] + "…"]
    return "\n".join(lines)

# ---------- 分区网格布局（自动优化）----------
sys.path.insert(0, ".")
from layout import arrange
zones = g["zones"]; zid = {z["id"]: i for i, z in enumerate(zones)}
for n in g["nodes"]:
    if n["zone"] not in zid: n["zone"] = zones[-1]["id"]   # 模型给了不存在的分区：并入最后一个
by_zone = {z["id"]: [n["id"] for n in g["nodes"] if n["zone"] == z["id"]] for z in zones}
pos, boxes, W, H, lay_cost = arrange(zones, by_zone, [(e["s"], e["t"]) for e in g["edges"]])
node_by = {n["id"]: n for n in g["nodes"]}
out_nodes = [dict(id=i, label=wrap(node_by[i]["label"]), x=p[0], y=p[1], zone=zid[node_by[i]["zone"]] + 1) for i, p in pos.items()]
out_zones = [dict(x=boxes[z["id"]][0], y=boxes[z["id"]][1], w=boxes[z["id"]][2], h=boxes[z["id"]][3], t=z["title"]) for z in zones]

# ---------- 文献与章节 ----------
heads = [(m.start(), m.group(0).strip()) for m in re.finditer(r"^## .*$", rep, re.M)]
body_end = next((p for p, h in heads if re.search(r"数据与证据可用性|References", h)), len(rep))
chap_names = {0: "摘要"}
for p, h in heads:
    m = re.match(r"## (\d+)\.\s*(.*)", h)
    if m and p < body_end: chap_names[int(m.group(1))] = f"{m.group(1)} {m.group(2)[:7]}"
maxc = max(chap_names)
CAP = 8
def chap_idx(n): return min(n, CAP)
CHAP = [chap_names.get(i, str(i)) for i in range(min(maxc, CAP) + 1)]
if maxc > CAP: CHAP[CAP] = f"{CAP}+ 其余章节"
def chapter_of(pos):
    idx = 0
    for i, (p, h) in enumerate(heads):
        if p <= pos: idx = i
    m = re.match(r"## (\d+)\.", heads[idx][1]); return int(m.group(1)) if m else 0
papers = [r for r in refs_all if r.get("kind") == "paper"]
refs = {}
for r in refs_all:
    n = r["refNum"]; m = re.search(r"\[%d\]" % n, rep[:body_end])
    refs[n] = dict(n=n, title=(r.get("paperTitle") or r.get("title") or r.get("name") or "").strip(), year=r.get("year"),
                   doi=r.get("doi") or "", journal=r.get("journal") or "", first=(r.get("authors") or [""])[0],
                   ch=chap_idx(chapter_of(m.start())) if m else 0, kind=r.get("kind"))
pref = {n: v for n, v in refs.items() if v["kind"] == "paper"}
indeg = {n: 0 for n in pref}; outdeg = {n: 0 for n in pref}
for a, b in cite:
    if a in indeg and b in indeg: outdeg[a] += 1; indeg[b] += 1
used = {}
for e in g["edges"]:
    for n in e["refs"]: used.setdefault(n, []).append(e["id"])
kc = {k: sum(1 for e in g["edges"] if e["kind"] == k) for k in ("support", "refute", "contested", "gap", "order")}
st = g["stats"]
first_fail = sum(r.get("asked", 0) for r in st["rounds"])
n_doi = sum(1 for r in papers if r.get("doi"))
matched = sum(1 for n in pref if indeg[n] or outdeg[n]) 
# 亮点：每类各取第一条，优先多文献
def pick(kind, k=1):
    es = [e for e in g["edges"] if e["kind"] == kind]
    es.sort(key=lambda e: -len(e["refs"])); return es[:k]
hl = pick("contested", 2) + pick("gap", 1) + pick("refute", 1)
highlights = [dict(id=e["id"], text=f"{next(n['label'] for n in g['nodes'] if n['id']==e['s'])} → {next(n['label'] for n in g['nodes'] if n['id']==e['t'])}", note=e["claim"]) for e in hl]
title = meta["title"]
if len(title) > 70: title = title[:70] + "…"
data = dict(nodes=out_nodes, zones=out_zones, edges=g["edges"], refs=list(refs.values()), cite=cite, used=used,
            indeg=indeg, outdeg=outdeg, chap=CHAP, canvas=dict(w=W, h=H),
            meta=dict(title=title, nrep=len(rep), nrefs=len(refs), npapers=len(papers), ndoi=n_doi, model=st["model"],
                      proposed=st["proposed"], kept=st["kept"], firstfail=first_fail, dropped=len(st["dropped"]),
                      ncite=len(cite)), highlights=highlights)

html = open(TEMPLATE, encoding="utf-8").read()
def sub(pat, rep_, flags=re.S, count=1):
    global html
    new, n = re.subn(pat, lambda m: rep_, html, count=count, flags=flags)
    assert n == 1, pat[:50]; html = new
# 标题与说明
sub(r'<h1>证据关系图 · 演示</h1>', '<h1 id="h1">证据关系图</h1>')
sub(r'<div class="sub">.*?</div>', '<div class="sub" id="sub"></div>')
sub(r"const CHAP = \[.*?\];\nconst CCOL = \[.*?\];", "const CHAP = D.chap;\nconst CCOL = ['#9aa0a6','#2f7d5b','#3b8ea5','#2f6fb5','#7a9a2f','#c98a12','#c4452d','#8a5a3c','#5b6770'];")
html = html.replace("CCOL[n.r.ch]", "CCOL[n.r.ch % CCOL.length]").replace("CCOL[i]", "CCOL[i % CCOL.length]")
html = html.replace("el('svg',{width:1500,height:980,viewBox:'0 0 1500 980'})", "el('svg',{width:D.canvas.w,height:D.canvas.h,viewBox:`0 0 ${D.canvas.w} ${D.canvas.h}`})")
# 总览：重写 showOverview
ov = r'''function showOverview(){
  const c=k=>D.edges.filter(e=>e.kind===k).length, M=D.meta;
  const multi=D.edges.filter(e=>e.refs.length>1&&citeAmong(e.refs).length===0).length;
  $('#side').innerHTML=`<h2>怎么读这张图</h2>
   <ul>
    <li><b>节点</b>是报告里反复出现的变量或结论，<b>边</b>是它们之间的关系，颜色表示这条关系目前站不站得住。</li>
    <li>点任意一条边，右侧显示：结论、<b>适用条件</b>、证据层级、报告原文、对应文献，以及这些文献之间是否互相引用。</li>
    <li>共 ${D.edges.length} 条边：支持 ${c('support')}，反驳 ${c('refute')}，有争议 ${c('contested')}，证据缺口 ${c('gap')}，论证次序 ${c('order')}。</li>
   </ul>
   <h3>先看这几条（争议、缺口与被推翻的）</h3>
   <ul>${D.highlights.map(h=>`<li><span class="link" onclick="selectEdge('${h.id}')">${esc(h.text)}</span>：${esc(h.note)}</li>`).join('')}</ul>
   <h3>这张图做不到的</h3>
   <ul>
    <li>“为什么”和细节：人群、剂量、模型的差别都压在“条件”一栏里，要读全文才完整。</li>
    <li>${multi} 条多文献的边，其文献之间在 OpenAlex 里没有相互引用，说明这些结论是各自独立得出的。</li>
   </ul>
   <h3>这份演示的来历与边界</h3>
   <ul class="note">
    <li>关系由模型（${esc(M.model)}，与写这份报告的是同一个）读报告后<b>自动抽取</b>，没有人工编辑，也<b>未经逐条复核</b>。</li>
    <li>代码只校验三件事：引文逐字存在于报告、文献号存在、文献号与引文在同一段。<b>它不校验“关系方向对不对”</b>。</li>
    <li>模型第一次共给出 ${M.proposed} 条关系，其中 ${M.firstfail} 条没通过校验，经一到两轮修正后保留 ${M.kept} 条，丢弃 ${M.dropped} 条。</li>
    <li>引用边来自 OpenAlex：${M.ndoi}/${M.npapers} 篇论文有 DOI，其中 ${Object.keys(D.indeg).filter(n=>D.indeg[n]||D.outdeg[n]).length} 篇在集合内至少有一条引用边；预印本等没被收录的论文会缺边。</li>
   </ul>`;
}

'''
sub(r"function showOverview\(\)\{.*?\n\}\n\n(?=/\* ---------- citation network)", ov)
sub(r"</script>\n</body>", "document.getElementById('h1').textContent='证据关系图 · '+D.meta.title;\ndocument.getElementById('sub').textContent='数据来源：一份已完成的深度研究报告（'+D.meta.nrep.toLocaleString()+' 字，'+D.meta.nrefs+' 条参考文献）。下面的关系、证据层级与条件均出自这份报告的正文，不含报告以外的知识。';\n</script>\n</body>")
html = html.replace("/*__DATA__*/null", json.dumps(data, ensure_ascii=False))
open(f"{slug}/index.html", "w", encoding="utf-8").write(html)
print(slug, "ok", len(html) // 1024, "KB", "canvas", W, H, "zones", [(z["t"], ) for z in out_zones][:6])
