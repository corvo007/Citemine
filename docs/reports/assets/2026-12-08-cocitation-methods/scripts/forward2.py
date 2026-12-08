import sys, json, math, collections
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import data_path
import forward as F
from forward import *
import methods as M
def citers_t(seed,kw,depth):
    key=f"{seed}|{kw}|{depth}|article"
    if key in F.FC: return F.FC[key]
    f=f"cites:{seed.rsplit('/',1)[1]},from_publication_date:{F.SINCE}-01-01,type:article"
    if kw: f+=f",title_and_abstract.search:{kw}"
    r=F.get("https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":f,"per-page":min(depth,200),"sort":"cited_by_count:desc","select":"id,title,publication_year,cited_by_count,referenced_works"}))
    F.FC[key]=r["results"]; time.sleep(.2); return F.FC[key]
tot=collections.defaultdict(lambda:[0,0,0])
need_total=0
for name,(angles,_) in TOPICS_R.items():
    pool,cites,pool_ids,pool_titles,lms=load_r(name)
    def ps(oa,t):
        p=pool_ids.get(oa); return p if p is not None else pool_titles.get(t)
    inbase=[(oa,t) for oa,t in lms if ps(oa,t) is not None and ps(oa,t)<10]
    need=[(oa,t) for oa,t in lms if (oa,t) not in inbase]; need_total+=len(need)
    seeds=M.m_rel60(cites,5) or [w for w,_ in sorted(counts(cites).items(),key=lambda x:-x[1])[:5]]
    seedset=set(seeds); prof=counts(cites)
    cand={}; candk={}
    for s in seeds:
        for w in citers_t(s,None,200): cand[w["id"]]=w
        for w in citers_t(s,angles[0],50): candk[w["id"]]=w
    for w in list(cand.values())+list(candk.values()):
        R["meta"].setdefault(w["id"],{"year":w.get("publication_year"),"cites":w.get("cited_by_count"),"title":w.get("title")})
    need_hits=1 if len(seeds)<3 else max(2,math.ceil(.4*len(seeds)))
    def hits(w): return len(seedset & set(w.get("referenced_works") or []))
    def pick_F(cs,L=3):
        sc=sorted([(hits(w),w["cited_by_count"] or 0,w["id"]) for w in cs.values() if w["id"] not in seedset],reverse=True)
        return [i for h,c,i in sc if h>=need_hits][:L]
    def pick_C(cs,L=3):
        sc=[]
        for w in cs.values():
            refs=set(w.get("referenced_works") or [])
            if w["id"] in seedset or len(refs)<10: continue
            sc.append((sum(prof.get(r,0) for r in refs)/math.sqrt(len(refs)),w["id"]))
        sc.sort(reverse=True)
        return [i for s,i in sc if sc and s>=0.6*sc[0][0]][:L]
    res={"B0 现行新近路径":F.cocite_recent(cites,M.m_fixed25),"F2 正向(仅原始研究)":pick_F(cand),"C2 耦合(仅原始研究)":pick_C(cand),"FK2 带关键词正向(仅原始研究)":pick_F(candk)}
    print(f"\n### {name} | 种子{len(seeds)}个 | 前10已含 {len(inbase)}/{len(lms)}")
    for m,picks in res.items():
        st={norm(meta(w).get("title")) for w in picks}
        hit=[1 for oa,t in need if oa in picks or t in st]
        tot[m][0]+=len(hit); tot[m][1]+=(len(inbase)>0 or len(hit)>0); tot[m][2]+=len(picks)
        print(f"  [{m}] {len(picks)}篇 新增命中{len(hit)}")
        if m!="B0 现行新近路径":
            for w in picks:
                t=meta(w).get("title") or "?"; star="★" if (w in {o for o,_ in lms} or norm(t) in {x for _,x in lms}) else " "
                print(f"     {star} {meta(w).get('year')} 被引{str(meta(w).get('cites')):>5} {t[:74]}")
json.dump(F.FC,open(data_path("forward_cache.json"),"w"))
print(f"\n==== {need_total} 篇关键近期研究不在相关度前10 ====")
for m,(f,t,p) in tot.items(): print(f"{m:30} 新增 {f} | 进前10的题 {t}/8 | 平均选出 {p/8:.1f}")
