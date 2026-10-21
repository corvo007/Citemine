"""Content-matched per-table comparison. Usage: python3 score_tables.py AB_DIR BASE_SIDE NEW_SIDE"""
import json,sys,os,collections
AB,BASE,NEW=sys.argv[1:4]
exec(open(AB+"/score.py").read().split("ids=sorted")[0])
def gt_tables(pid):
    root=strip_ns(ET.parse(f"{AB}/gt/{pid}.xml").getroot()); out=[]
    for tw in root.iter("table-wrap"):
        rows=[[c for c in (" ".join(toks(text(x))) for x in tr if x.tag in("td","th")) if c] for tr in tw.iter("tr")]
        rows=[r for r in rows if r]
        if rows: out.append(rows)
    return out
def best(rows,regs):
    cells=[c for r in rows for c in r]
    picked=[r for r in regs if sum(f" {c} " in " "+" ".join(toks(r["content"]))+" " for c in cells)/max(1,len(cells))>=0.2]
    s=" "+" ".join(" ".join(toks(r["content"])) for r in picked)+" "
    md=[" "+" ".join(toks(l))+" " for r in picked for l in r["content"].split("\n") if l.strip().startswith("|")]
    lines=[l for r in picked for l in r["content"].split("\n") if l.strip().startswith("|") and "---" not in l]
    multi=[r for r in rows if len(r)>=2]
    return (sum(f" {c} " in s for c in cells)/max(1,len(cells)),
            sum(any(all(f" {c} " in m for c in r) for m in md) for r in multi)/max(1,len(multi)),
            len(lines)-len(rows))
def load(side,pid):
    p=f"{AB}/out-{side}/{pid}.json"
    return [r for r in json.load(open(p))["regions"] if r["type"]=="table"] if os.path.exists(p) else None
ids=sorted(f[:-4] for f in os.listdir(f"{AB}/gt"))
ok={s:sum(1 for p in ids if os.path.exists(f"{AB}/out-{s}/{p}.json")) for s in (BASE,NEW)}
print(f"papers extracted: {BASE} {ok[BASE]}/50, {NEW} {ok[NEW]}/50")
v=collections.Counter(); out=[]; agg=collections.defaultdict(list)
for pid in ids:
    rb,rn=load(BASE,pid),load(NEW,pid)
    if rb is None or rn is None: continue
    for i,rows in enumerate(gt_tables(pid)):
        cb,wb,xb=best(rows,rb); cn,wn,xn=best(rows,rn)
        d=(cn-cb)+(wn-wb)
        k="better" if d>0.05 and cn>=cb-0.02 and wn>=wb-0.02 else "worse" if d<-0.05 else "flat"
        v[k]+=1; out.append((k,pid,i+1,len(rows),cb,cn,wb,wn,xb,xn))
        for name,val in (("cell_"+BASE,cb),("cell_"+NEW,cn),("row_"+BASE,wb),("row_"+NEW,wn),("extra_"+BASE,xb),("extra_"+NEW,xn)): agg[name].append(val)
n=len(out)
print(f"{n} GT tables on papers both extracted: {dict(v)}")
print("  mean cell %s %.3f -> %s %.3f | row %.3f -> %.3f | extra rows %.1f -> %.1f"%(BASE,sum(agg['cell_'+BASE])/n,NEW,sum(agg['cell_'+NEW])/n,sum(agg['row_'+BASE])/n,sum(agg['row_'+NEW])/n,sum(agg['extra_'+BASE])/n,sum(agg['extra_'+NEW])/n))
for k in("worse","better"):
    sel=sorted([o for o in out if o[0]==k],key=lambda o:(o[5]-o[4])+(o[7]-o[6]),reverse=(k=="better"))
    print(f"{k} ({len(sel)})")
    for o in sel[:12]: print(f"   {o[1]} T{o[2]} ({o[3]} rows): cell {o[4]:.2f}->{o[5]:.2f} row {o[6]:.2f}->{o[7]:.2f} extra {o[8]:+d}->{o[9]:+d}")
