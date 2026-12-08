import sys, json, math, collections, sqlite3, statistics
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import data_path, open_db
import methods as M
from methods import *
import forward as F
db=open_db()
cache=json.load(open(data_path("multi_cache.json"))); runs=json.load(open(data_path("multi_runs.json")))
QID={"protac":"replay-fenceless-protac-zh","kv":"dr-test-1795070243873","battery":"dr-test-1795062345879","cuproptosis":"dr-test-1796218457345","bnct":"q-1793967777626-ka6voz","semaglutide":"q-1793461179384-9otlae"}
def cites_dr(name):
    r=runs[name]; best={}
    for (d,) in db.execute("select data from dr_run_evidence where query_id=? and kind='paper_chunk'",(QID[name],)):
        x=json.loads(d)["result"]; best[x["paperId"]]=max(best.get(x["paperId"],0),x["score"])
    order=sorted(r["pool"],key=lambda i:-best.get(i,0)); out=[]; known=0
    for pos,i in enumerate(order):
        c=cache.get(r["dois"].get(i,""))
        if c and c[1]: out.append((c[0],c[1],pos))
    return out,len(order)
sets={}
for n in TOPICS: 
    pool,c,*_=load(n); sets["快搜15/"+n]=(c,len(pool))
for n in F.TOPICS_R:
    pool,c,*_=F.load_r(n); sets["新近8/"+n]=(c,len(pool))
for n in QID: sets["DR6/"+n]=cites_dr(n)
print("=== A. 最高共引占比与固定25%线 ===")
print(f"{'候选池':26}{'池大小':>6}{'有参考文献':>10}{'占比最高':>8}{'第3名':>7}{'≥25%的作品数':>12}{'相对门槛选出(≤5)':>16}")
rows=[]
for k,(cites,npool) in sets.items():
    n=len(cites); cnt=counts(cites); top=sorted(cnt.values(),reverse=True)
    t1=top[0]/n; t3=top[2]/n; over=sum(1 for v in top if v>=math.ceil(.25*n))
    sel=len(M.m_rel60(cites,5)); rows.append((k,npool,n,t1,t3,over,sel))
    print(f"{k:26}{npool:>6}{n:>10}{100*t1:>7.0f}%{100*t3:>6.0f}%{over:>12}{sel:>16}")
grp=collections.defaultdict(list)
for r in rows: grp[r[0].split('/')[0]].append(r)
print("\n分组汇总（≥25%线下选不出任何作品的池子数 / 池子数；最高占比中位数）")
for g,v in grp.items(): print(f"  {g:8} 空手 {sum(1 for r in v if r[5]==0)}/{len(v)} | 最高占比中位数 {100*statistics.median(r[3] for r in v):.0f}% | 有参考文献的候选中位数 {statistics.median(r[2] for r in v):.0f}")
print("\n=== B. 31篇奠基论文：共引的上限在哪 ===")
print(f"{'题':12}{'奠基论文':44}{'相关度名次':>8}{'共引次数':>8}{'占比':>6}{'共引名次':>8}  M0 M2  (L=3/5)")
unfound=[]
for name in TOPICS:
    pool,cites,pool_titles,pool_ids,lms=load(name); n=len(cites); cnt=counts(cites)
    order=[w for w,_ in sorted(cnt.items(),key=lambda x:-x[1])]
    pos={w:i+1 for i,w in enumerate(order)}
    for oa,t in lms:
        p=pool_ids.get(oa); p=p if p is not None else pool_titles.get(t)
        k=cnt.get(oa,0)
        flags=[]
        for fn in (M.m_fixed25,M.m_rel60):
            for L in (3,5):
                pk=fn(cites,L); flags.append("●" if (oa in pk or t in {norm(meta(w).get("title")) for w in pk}) else "·")
        top10 = p is not None and p<10
        print(f"{name:12}{(meta(oa).get('title') or t)[:42]:44}{('#'+str(p+1)) if p is not None else '池外':>8}{k:>8}{100*k/n:>5.0f}%{('#'+str(pos[oa])) if oa in pos else '-':>8}  {''.join(flags[:2])} {''.join(flags[2:])}{'  (已在前10)' if top10 else ''}")
        if not top10 and "●" not in flags and not (norm(meta(oa).get('title')) in ()): unfound.append((name,t,k,n,pos.get(oa)))
print("\nM0、M2 在 L=5 下都没找回、且原来也不在前10的:")
for name,t,k,n,p in unfound: print(f"  {name:12} {t[:50]:50} 共引{k}/{n}={100*k/n:.0f}% 共引名次 {p}")
print("\n=== C. 逐题配对：新增奠基论文数的差（方法 − 现行M0） ===")
def per_topic_gain(fn,L):
    out=[]
    for name in TOPICS:
        pool,cites,pool_titles,pool_ids,lms=load(name)
        def ps(oa,t):
            p=pool_ids.get(oa); return p if p is not None else pool_titles.get(t)
        need=[(oa,t) for oa,t in lms if not(ps(oa,t) is not None and ps(oa,t)<10)]
        pk=fn(cites,L); st={norm(meta(w).get("title")) for w in pk}
        out.append(sum(1 for oa,t in need if oa in pk or t in st))
    return out
from math import comb
def sign_p(w,l):
    n=w+l
    if n==0: return 1.0
    k=max(w,l); return min(1.0,2*sum(comb(n,i) for i in range(k,n+1))/2**n)
for L in (3,5):
    base=per_topic_gain(M.m_fixed25,L)
    print(f"L={L}: M0 各题新增 {base} 合计 {sum(base)}")
    for mname,fn in METHODS.items():
        if mname.startswith("M0"): continue
        g=per_topic_gain(fn,L); d=[a-b for a,b in zip(g,base)]
        w=sum(1 for x in d if x>0); l=sum(1 for x in d if x<0)
        print(f"   {mname:16} 合计{sum(g):>3} | 胜{w} 负{l} 平{15-w-l} | 符号检验 p={sign_p(w,l):.2f}")
print("\n=== D. 参考文献覆盖率 ===")
for g,v in grp.items():
    cov=[r[2]/r[1] for r in v]
    print(f"  {g:8} 有参考文献的候选占池 {100*min(cov):.0f}%–{100*max(cov):.0f}%（中位 {100*statistics.median(cov):.0f}%）；有参考文献的候选数最少 {min(r[2] for r in v)}（启用下限 20）")
