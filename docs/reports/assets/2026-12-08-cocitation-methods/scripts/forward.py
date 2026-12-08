import json, math, re, sys, time, collections, sqlite3, urllib.request, urllib.parse
sys.path.insert(0,".")
import methods as M
from methods import R, counts, meta, norm
from topics_r import TOPICS_R
LMR=json.load(open("landmarks_r.json"))
db=sqlite3.connect("file:/private/tmp/claude-501/s/189576029245/scratchpad/iso/data/app.db?mode=ro&immutable=1",uri=True)
KEY=[x for x in json.loads(db.execute("select payload from settings").fetchone()[0])["onlineSearch"]["searchProviders"] if x["provider"]=="openalex"][0]["apiKey"]
def get(u):
    for a in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except Exception: time.sleep(3*(a+1))
    return {"results":[]}
SINCE=2023
try: FC=json.load(open("forward_cache.json"))
except Exception: FC={}
def citers(seed,kw=None,depth=200):
    key=f"{seed}|{kw}|{depth}"
    if key in FC: return FC[key]
    f=f"cites:{seed.rsplit('/',1)[1]},from_publication_date:{SINCE}-01-01"
    if kw: f+=f",title_and_abstract.search:{kw}"
    r=get("https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":f,"per-page":min(depth,200),"sort":"cited_by_count:desc","select":"id,title,publication_year,cited_by_count,referenced_works"}))
    FC[key]=r["results"]; time.sleep(.2); return FC[key]
def load_r(name):
    pool=json.load(open(f"pools_r/{name}.json")); pool.sort(key=lambda c:c["rank"])
    cites=[]; pool_ids={}
    for pos,c in enumerate(pool):
        e=R["refs"].get((c.get("doi") or "").lower())
        if e: pool_ids[e[0]]=pos
        if e and e[1]: cites.append((e[0],e[1],pos))
    pool_titles={norm(c["title"]):pos for pos,c in enumerate(pool)}
    lms=[(x["hit"]["id"],norm(x["hit"]["title"])) for x in LMR[name] if x["hit"]]
    return pool,cites,pool_ids,pool_titles,lms
def recent(w): 
    y=meta(w).get("year"); return y is not None and y>=SINCE
def cocite_recent(cites,fn):
    # the current 'recent first' path: the 15 most co-cited, those from the last three years, at most 3
    return [w for w in fn(cites,15) if recent(w)][:3]
def run_forward(cites,pool_ids,kw):
    seeds=M.m_rel60(cites,5) or [w for w,_ in sorted(counts(cites).items(),key=lambda x:-x[1])[:5]]
    prof=counts(cites); seedset=set(seeds)
    cand={}
    for s in seeds:
        for w in citers(s,None,200): cand[w["id"]]=w
    candk={}
    for s in seeds:
        for w in citers(s,kw,50): candk[w["id"]]=w
    def hits(w): return len(seedset & set(w.get("referenced_works") or []))
    def pick_F(cs,L=3):
        sc=[(hits(w),w["cited_by_count"] or 0,w["id"]) for w in cs.values() if w["id"] not in seedset]
        sc.sort(reverse=True)
        need=max(2,math.ceil(.4*len(seeds)))
        return [i for h,c,i in sc if h>=need][:L]
    def pick_C(cs,L=3):
        sc=[]
        for w in cs.values():
            if w["id"] in seedset: continue
            refs=set(w.get("referenced_works") or [])
            if len(refs)<10: continue
            s=sum(prof.get(r,0) for r in refs)/math.sqrt(len(refs))
            sc.append((s,w["id"]))
        sc.sort(reverse=True)
        if not sc: return []
        top=sc[0][0]
        return [i for s,i in sc if s>=0.6*top][:L]
    for w in list(cand.values())+list(candk.values()):
        R["meta"].setdefault(w["id"],{"year":w.get("publication_year"),"cites":w.get("cited_by_count"),"title":w.get("title")})
    return seeds,{"F 正向追踪":pick_F(cand),"C 参考文献耦合":pick_C(cand),"FK 带关键词的正向追踪":pick_F(candk)}
if __name__=="__main__":
    tot=collections.defaultdict(lambda:[0,0,0,0])   # found, topics, picks, noise-unknown
    allrows=[]
    need_total=0; base_topics=0
    for name,(angles,_) in TOPICS_R.items():
        pool,cites,pool_ids,pool_titles,lms=load_r(name)
        def ps(oa,t):
            p=pool_ids.get(oa); return p if p is not None else pool_titles.get(t)
        inbase=[(oa,t) for oa,t in lms if ps(oa,t) is not None and ps(oa,t)<10]
        need=[(oa,t) for oa,t in lms if (oa,t) not in inbase]
        need_total+=len(need); base_topics+=(len(inbase)>0)
        res={"B0 现行新近路径":cocite_recent(cites,M.m_fixed25),"B1 相对门槛+新近":cocite_recent(cites,M.m_rel60)}
        seeds,fw=run_forward(cites,pool_ids,angles[0])
        res.update(fw)
        print(f"\n### {name} | 候选 {len(cites)} 有参考文献 | 相关度前10已含 {len(inbase)}/{len(lms)} 篇关键近期研究 | 种子: {[(meta(s).get('title') or '?')[:28] for s in seeds]}")
        for m,picks in res.items():
            st={norm(meta(w).get("title")) for w in picks}
            hit=[1 for oa,t in need if oa in picks or t in st]
            tot[m][0]+=len(hit); tot[m][1]+=(len(inbase)>0 or len(hit)>0); tot[m][2]+=len(picks)
            print(f"  [{m}] {len(picks)}篇 命中{len(hit)}")
            for w in picks:
                t=meta(w).get("title") or "?"; star="★" if (any(w==oa for oa,_ in lms) or norm(t) in {x for _,x in lms}) else " "
                print(f"     {star} {meta(w).get('year')} 被引{str(meta(w).get('cites')):>5} {t[:72]}")
    json.dump(FC,open("forward_cache.json","w"))
    print(f"\n==== 汇总：8 题共 {sum(len(v) for v in LMR.values())} 篇关键近期研究，其中 {need_total} 篇不在相关度前10；不用路径时有关键研究进前10的题 {base_topics}/8 ====")
    for m,(f,t,p,_) in tot.items(): print(f"{m:22} 新增关键近期研究 {f:>2} | 有关键研究进前10的题 {t}/8 | 平均选出 {p/8:.1f}")
