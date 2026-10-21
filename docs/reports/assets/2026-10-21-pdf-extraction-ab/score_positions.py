"""Span-aware cell position accuracy. Usage: python3 score_positions.py AB_DIR SIDE [SIDE...]
JATS row/col spans are expanded to a full grid; each grid row is compared position by position with
the best-matching extracted Markdown row of the same width (Markdown repeats spanned text per cell)."""
import json,sys,os,collections
AB=sys.argv[1]; SIDES=sys.argv[2:]
exec(open(AB+"/score.py").read().split("ids=sorted")[0])
norm=lambda s:" ".join(toks(s))
def gt_grids(pid):
    root=strip_ns(ET.parse(f"{AB}/gt/{pid}.xml").getroot()); out=[]
    for tw in root.iter("table-wrap"):
        grid={}; r=0
        for tr in tw.iter("tr"):
            c=0
            for cell in [x for x in tr if x.tag in("td","th")]:
                while (r,c) in grid: c+=1
                rs=int(cell.get("rowspan") or 1); cs=int(cell.get("colspan") or 1); v=norm(text(cell))
                for i in range(rs):
                    for j in range(cs): grid[(r+i,c+j)]=v
                c+=cs
            r+=1
        if not grid: continue
        R=max(k[0] for k in grid)+1; C=max(k[1] for k in grid)+1
        rows=[[grid.get((i,j),"") for j in range(C)] for i in range(R)]
        out.append([row for row in rows if sum(1 for v in row if v)>=2])
    return out
def md_rows(regs, cells):
    picked=[r for r in regs if sum(f" {c} " in " "+norm(r["content"])+" " for c in cells)/max(1,len(cells))>=0.2]
    rows=[]
    for r in picked:
        for l in r["content"].split("\n"):
            l=l.strip()
            if l.startswith("|") and "---" not in l: rows.append([norm(x) for x in l.strip("|").split("|")])
    return rows
def table_score(grid, regs):
    cells=list({v for row in grid for v in row if v})
    rows=md_rows(regs,cells); hit=tot=0; width_miss=0
    for g in grid:
        same=[m for m in rows if len(m)==len(g)]
        tot+=len(g)
        if not same: width_miss+=1; continue
        hit+=max(sum(1 for a,b in zip(g,m) if a==b) for m in same)
    return hit/max(1,tot), width_miss/max(1,len(grid))
ids=sorted(f[:-4] for f in os.listdir(f"{AB}/gt"))
avail={s:{p for p in ids if os.path.exists(f"{AB}/out-{s}/{p}.json")} for s in SIDES}
common=sorted(set.intersection(*avail.values()))
res=collections.defaultdict(list); per=[]
for pid in common:
    regs={s:[r for r in json.load(open(f"{AB}/out-{s}/{pid}.json"))["regions"] if r["type"]=="table"] for s in SIDES}
    for i,grid in enumerate(gt_grids(pid)):
        if not grid: continue
        sc={s:table_score(grid,regs[s]) for s in SIDES}
        for s in SIDES: res[s].append(sc[s])
        per.append((pid,i+1,len(grid),sc))
print(f"{len(per)} tables on {len(common)} papers extracted by all of {SIDES}")
for s in SIDES:
    print(f"  {s:8} position accuracy {sum(a for a,_ in res[s])/len(res[s]):.3f}   rows with no same-width match {sum(b for _,b in res[s])/len(res[s]):.3f}")
if len(SIDES)>=2:
    a,b=SIDES[0],SIDES[-1]
    d=sorted(per,key=lambda x:x[3][b][0]-x[3][a][0])
    print(f"largest drops {a}->{b}:"); [print(f"   {p} T{t} ({n} rows): {sc[a][0]:.2f} -> {sc[b][0]:.2f}") for p,t,n,sc in d[:6]]
    print(f"largest gains {a}->{b}:"); [print(f"   {p} T{t} ({n} rows): {sc[a][0]:.2f} -> {sc[b][0]:.2f}") for p,t,n,sc in d[::-1][:4]]
