import json,re,sys,os,unicodedata,xml.etree.ElementTree as ET
AB=sys.argv[1]
def toks(s):
    s=unicodedata.normalize("NFKC",s).lower()
    return re.findall(r"[a-z0-9]+",s)
def grams(t,n=5): return {tuple(t[i:i+n]) for i in range(len(t)-n+1)}
def text(e): return "".join(e.itertext()) if e is not None else ""
def strip_ns(root):
    for el in root.iter():
        if isinstance(el.tag,str) and "}" in el.tag: el.tag=el.tag.split("}",1)[1]
    return root
def gt(pmcid):
    root=strip_ns(ET.parse(f"{AB}/gt/{pmcid}.xml").getroot())
    body=root.find(".//body"); abstract=root.find(".//abstract")
    tables=[]
    for tw in root.iter("table-wrap"):
        rows=[]
        for tr in tw.iter("tr"):
            cells=[" ".join(toks(text(c))) for c in tr if c.tag in("td","th")]
            rows.append([c for c in cells if c])
        tables.append([r for r in rows if r])
    # body without tables/figures/formulas
    if body is not None:
        for parent in body.iter():
            for ch in list(parent):
                if ch.tag in("table-wrap","fig","disp-formula","table-wrap-foot"): parent.remove(ch)
    bodyTok=toks(text(abstract)+" "+text(body))
    allTok=toks(text(root))
    return bodyTok,tables,allTok
def score(pmcid,side):
    p=f"{AB}/out-{side}/{pmcid}.json"
    if not os.path.exists(p): return None
    d=json.load(open(p)); regs=d["regions"]
    bodyTok,tables,allTok=gt(pmcid)
    ext=" ".join((r.get("caption") or "")+" "+r["content"] for r in regs)
    extTok=toks(ext); extG=grams(extTok)
    bg=grams(bodyTok); bodyRecall=len(bg & extG)/max(1,len(bg))
    allG=grams(allTok); noise=len(extG-allG)/max(1,len(extG))
    tregs=[r for r in regs if r["type"]=="table"]
    tableStr=" "+" ".join(" ".join(toks(r["content"])) for r in tregs)+" "
    anyStr=" "+" ".join(extTok)+" "
    mdRows=[]
    for r in tregs:
        for line in r["content"].split("\n"):
            if line.strip().startswith("|"): mdRows.append(" "+" ".join(toks(line))+" ")
    cells=[c for t in tables for row in t for c in row]
    inTable=sum(1 for c in cells if f" {c} " in tableStr)/max(1,len(cells))
    anywhere=sum(1 for c in cells if f" {c} " in anyStr)/max(1,len(cells))
    multi=[row for t in tables for row in t if len(row)>=2]
    rowOk=sum(1 for row in multi if any(all(f" {c} " in m for c in row) for m in mdRows))/max(1,len(multi))
    return dict(seconds=d["seconds"],bodyRecall=bodyRecall,noise=noise,gtTables=len(tables),extTables=len(tregs),cellInTable=inTable,cellAnywhere=anywhere,rowIntegrity=rowOk,cells=len(cells),rows=len(multi))
ids=sorted(f[:-4] for f in os.listdir(f"{AB}/gt"))
res={pid:{s:score(pid,s) for s in("old","new")} for pid in ids}
json.dump(res,open(f"{AB}/scores.json","w"),indent=1)
cols=["bodyRecall","noise","cellInTable","cellAnywhere","rowIntegrity"]
print(f"{'paper':12} side  {'sec':>5} tbl(gt/ext) "+" ".join(f"{c:>12}" for c in cols))
for pid in ids:
    for s in("old","new"):
        r=res[pid][s]
        if r is None: print(f"{pid:12} {s:4}  FAILED"); continue
        print(f"{pid:12} {s:4} {r['seconds']:5.1f}   {r['gtTables']:2}/{r['extTables']:<2}     "+" ".join(f"{r[c]:12.3f}" for c in cols))
both=[p for p in ids if res[p]["old"] and res[p]["new"]]
print(f"\nmean over {len(both)} papers both versions extracted:")
for s in("old","new"):
    print(f"  {s}: sec {sum(res[p][s]['seconds'] for p in both)/len(both):.1f} "+" ".join(f"{c}={sum(res[p][s][c] for p in both)/len(both):.3f}" for c in cols))
oldAll=[p for p in ids if res[p]["old"]]
print(f"  old over all {len(oldAll)}: "+" ".join(f"{c}={sum(res[p]['old'][c] for p in oldAll)/len(oldAll):.3f}" for c in cols))
