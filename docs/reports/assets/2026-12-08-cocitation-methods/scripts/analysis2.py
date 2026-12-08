import sys, json, math, collections, statistics
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import SCRIPTS_DIR
exec(open(SCRIPTS_DIR / "analysis.py").read().split('print("=== A.')[0])   # reuse loaders and the 29 pools
def pool_ids_of(name,kind):
    if kind=="快搜15": return load(name)[3]
    if kind=="新近8": return F.load_r(name)[2]
    r=runs[name]; ids={}
    for i in r["pool"]:
        c=cache.get(r["dois"].get(i,"")); 
        if c: ids[c[0]]=1
    return ids
print("=== A2. 只算池外作品（DR 的口径：池里的论文已经看到过，补进来才有意义） ===")
print(f"{'候选池':26}{'占比最高':>8}{'≥25%的池外作品':>14}{'相对门槛选出(≤5)':>16}")
grp2=collections.defaultdict(list)
for k,(cites,npool) in sets.items():
    kind,name=k.split("/"); inpool=set(pool_ids_of(name,kind)); n=len(cites); cnt=counts(cites)
    out=sorted([(w,v) for w,v in cnt.items() if w not in inpool],key=lambda x:-x[1])
    top=out[0][1]/n if out else 0; over=sum(1 for w,v in out if v>=math.ceil(.25*n))
    fl=M.floor_of(n); cand=[(w,v) for w,v in out if v>=fl]; sel=[w for w,v in cand if v>=0.6*cand[0][1]][:5] if cand else []
    grp2[kind].append((top,over,len(sel)))
    print(f"{k:26}{100*top:>7.0f}%{over:>14}{len(sel):>16}")
print("\n分组汇总（池外口径）")
for g,v in grp2.items(): print(f"  {g:8} ≥25%线选不出的池子 {sum(1 for t,o,s in v if o==0)}/{len(v)} | 相对门槛选不出的 {sum(1 for t,o,s in v if s==0)}/{len(v)} | 池外最高占比中位数 {100*statistics.median(t for t,o,s in v):.0f}%")
print("\n=== E. 名额放宽的取舍（M1 只取最高N，15领域；新增奠基论文 / 未命中的选出篇数） ===")
need_all=0
for L in (3,5,8,10,15):
    gain=picks=0
    for name in TOPICS:
        pool,cites,pool_titles,pool_ids,lms=load(name)
        def ps(oa,t):
            p=pool_ids.get(oa); return p if p is not None else pool_titles.get(t)
        need=[(oa,t) for oa,t in lms if not(ps(oa,t) is not None and ps(oa,t)<10)]
        pk=M.m_topk(cites,L); st={norm(meta(w).get("title")) for w in pk}
        h=sum(1 for oa,t in need if oa in pk or t in st); gain+=h; picks+=len(pk)
        if L==3: need_all+=len(need)
    print(f"  L={L:>2}: 新增 {gain}/{need_all} 篇 | 共选 {picks} 篇，其中未命中标准答案的 {picks-gain} 篇（未必不切题，只是标准答案里没有）")
