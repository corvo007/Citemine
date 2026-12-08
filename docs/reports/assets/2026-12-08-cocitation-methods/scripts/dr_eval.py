import sys, json, re, sqlite3, collections, math, urllib.request, urllib.parse, time
sys.path.insert(0,".")
import methods as M
from methods import *
db=sqlite3.connect("file:/private/tmp/claude-501/s/189576029245/scratchpad/iso/data/app.db?mode=ro&immutable=1",uri=True)
KEY=[x for x in json.loads(db.execute("select payload from settings").fetchone()[0])["onlineSearch"]["searchProviders"] if x["provider"]=="openalex"][0]["apiKey"]
def get(u):
    for a in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except Exception: time.sleep(3*(a+1))
cache=json.load(open("multi_cache.json")); runs=json.load(open("multi_runs.json")); meta2=json.load(open("meta2.json"))
for w,m in meta2.items(): R["meta"].setdefault(w,{"year":m.get("publication_year"),"cites":m.get("cited_by_count"),"title":m.get("title")})
QID={"protac":"replay-fenceless-protac-zh","kv":"dr-test-1795070243873","battery":"dr-test-1795062345879","cuproptosis":"dr-test-1796218457345","bnct":"q-1793967777626-ka6voz","semaglutide":"q-1793461179384-9otlae"}
def load_dr(name):
    r=runs[name]; best={}
    for (d,) in db.execute("select data from dr_run_evidence where query_id=? and kind='paper_chunk'",(QID[name],)):
        x=json.loads(d)["result"]; best[x["paperId"]]=max(best.get(x["paperId"],0),x["score"])
    order=sorted(r["pool"],key=lambda i:-best.get(i,0))
    cites=[]
    for pos,i in enumerate(order):
        c=cache.get(r["dois"].get(i,""))
        if c and c[1]: cites.append((c[0],c[1],pos))
    pool_ids={c[0]:pos for c,pos in [(cache.get(r["dois"].get(i,"")),p) for p,i in enumerate(order)] if c}
    return cites,pool_ids,set(r["rep"]),order
fns={"M0 现行25%":M.m_fixed25,"M2 相对60%":M.m_rel60,"M6 按相关度加权":M.m_rankweight,"M7 一致性加权":M.m_coherence}
# collect picks, fetch missing metadata
allp={}
for name in QID:
    cites,pool_ids,rep,order=load_dr(name)
    allp[name]={m:fn(cites,5) for m,fn in fns.items()}
for name in TOPICS:
    pool,cites,*_=M.load(name)
    for m in ["M0 现行25%","M2 相对60%","M6 按相关度加权","M7 一致性加权"]:
        for w in METHODS[m](cites,5): allp.setdefault("_bench",{}).setdefault(name,set()).add(w)
need=set()
for name,d in allp.items():
    if name=="_bench": 
        for t,s in d.items(): need|=s
    else:
        for m,ws in d.items(): need|=set(ws)
need=[w for w in need if w not in R["meta"]]
for b in range(0,len(need),25):
    ch=need[b:b+25]
    for w in get("https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"openalex_id:"+"|".join(x.rsplit('/',1)[1] for x in ch),"per-page":50,"select":"id,title,publication_year,cited_by_count"}))["results"]:
        R["meta"][w["id"]]={"year":w.get("publication_year"),"cites":w.get("cited_by_count"),"title":w.get("title")}
json.dump(R,open("bench_refs.json","w"))
for name in QID:
    cites,pool_ids,rep,order=load_dr(name)
    print(f"\n### DR:{name} 引用方 {len(cites)}")
    for m,ws in allp[name].items():
        print(f"  [{m}] {len(ws)}篇")
        for w in ws:
            t=R["meta"].get(w,{}).get("title") or "?"
            flag="  <<串题(BNCT)" if name=="cuproptosis" and re.search(r"boron|neutron",t,re.I) else ""
            print(f"     {R['meta'].get(w,{}).get('year')} {t[:66]}{flag}")
