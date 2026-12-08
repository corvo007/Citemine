import sys, json, math
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import data_path
import forward as F
from forward import *
import methods as M
F.FC.update(json.load(open(data_path("forward_cache.json"))))
for name,(angles,_) in TOPICS_R.items():
    pool,cites,pool_ids,pool_titles,lms=load_r(name)
    def ps(oa,t):
        p=pool_ids.get(oa); return p if p is not None else pool_titles.get(t)
    need=[(oa,t) for oa,t in lms if not(ps(oa,t) is not None and ps(oa,t)<10)]
    if not need: continue
    seeds=M.m_rel60(cites,5) or [w for w,_ in sorted(counts(cites).items(),key=lambda x:-x[1])[:5]]
    seedset=set(seeds); prof=counts(cites)
    cand={}
    for s in seeds:
        for w in F.FC.get(f"{s}|None|200|article",[]): cand[w["id"]]=w
    ranked_F=sorted([(len(seedset&set(w.get("referenced_works") or [])),w["cited_by_count"] or 0,w["id"]) for w in cand.values() if w["id"] not in seedset],reverse=True)
    posF={i:r for r,(_,_,i) in enumerate(ranked_F)}
    sc=[]
    for w in cand.values():
        refs=set(w.get("referenced_works") or [])
        if w["id"] in seedset or len(refs)<10: continue
        sc.append((sum(prof.get(r,0) for r in refs)/math.sqrt(len(refs)),w["id"]))
    sc.sort(reverse=True); posC={i:r for r,(_,i) in enumerate(sc)}
    for oa,t in need:
        t0=meta(oa).get("title") or t
        print(f"{name:16} {t0[:52]:52} 池内#{ps(oa,t)} | 候选{len(cand)}篇中: {'F第%d'%(posF[oa]+1) if oa in posF else 'F未抓到'}，{'C第%d'%(posC[oa]+1) if oa in posC else 'C未抓到'} | 种子命中{len(seedset&set(cand[oa].get('referenced_works') or [])) if oa in cand else '-'}/{len(seeds)} 年{meta(oa).get('year')}")
