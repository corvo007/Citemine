import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import methods as M
from methods import *
def run(rel,floor_fn,L,mode="plain"):
    M.floor_of=floor_fn
    gain=win=picks=empty=0
    for name in TOPICS:
        pool,cites,pool_titles,pool_ids,lms=load(name)
        def ps(oa,t):
            p=pool_ids.get(oa)
            return p if p is not None else pool_titles.get(t)
        need=[(oa,t) for oa,t in lms if not (ps(oa,t) is not None and ps(oa,t)<10)]
        base=any(ps(oa,t) is not None and ps(oa,t)<10 for oa,t in lms)
        n=len(cites)
        if n<20: sel=[]
        else:
            if mode=="plain": cnt=counts(cites)
            elif mode=="rank":
                wts=[1/(1+pos/30) for _,_,pos in cites]; tot=sum(wts); cnt=counts(cites,[w*n/tot for w in wts])
            sel=M._ranked(cnt,n,lambda w:cnt[w],rel=rel)[:L]
        st={norm(meta(w).get("title")) for w in sel}
        hit=[1 for oa,t in need if oa in sel or t in st]
        gain+=len(hit); picks+=len(sel); empty+=(len(sel)==0); win+=(base or len(hit)>0)
    return gain,win,picks/15,empty
orig=M.floor_of
fl={"max(8,5%)":lambda n:max(8,math.ceil(.05*n)),"max(5,3%)":lambda n:max(5,math.ceil(.03*n)),"max(12,8%)":lambda n:max(12,math.ceil(.08*n))}
for L in (3,5):
    print(f"\n--- L={L}: 相对门槛 × 下限（新增奠基论文 / 进前10的题 / 平均选出篇数 / 空手题）")
    for fname,f in fl.items():
        row=[]
        for rel in (0.0,0.3,0.4,0.5,0.6,0.7,0.8):
            g,w,p,e=run(rel,f,L)
            row.append(f"{rel:.1f}:{g}/{w}/{p:.1f}/{e}")
        print(f"{fname:11}"," | ".join(row))
M.floor_of=orig
