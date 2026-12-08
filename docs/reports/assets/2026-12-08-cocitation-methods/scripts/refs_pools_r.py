import json, sqlite3, urllib.request, urllib.parse, time, glob, os, collections, sys, math
sys.path.insert(0,".")
from topics_r import TOPICS_R as TOPICS
db=sqlite3.connect("file:/private/tmp/claude-501/s/189576029245/scratchpad/iso/data/app.db?mode=ro&immutable=1",uri=True)
KEY=[x for x in json.loads(db.execute("select payload from settings").fetchone()[0])["onlineSearch"]["searchProviders"] if x["provider"]=="openalex"][0]["apiKey"]
def get(u):
    for a in range(8):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except Exception: time.sleep(3*(a+1))
    raise SystemExit("fetch failed "+u[:80])
try: R=json.load(open("bench_refs.json"))
except Exception: R={"refs":{}, "meta":{}}   # refs: doi -> [oa id, [refs]] ; meta: oa id -> {year,cites,title}
def fetch_refs(dois):
    todo=[d for d in dois if d not in R["refs"]]
    for b in range(0,len(todo),25):
        ch=todo[b:b+25]
        u="https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"doi:"+"|".join("https://doi.org/"+d for d in ch),"per-page":50,"select":"id,doi,referenced_works,title,publication_year,cited_by_count"})
        got={}
        for w in get(u)["results"]:
            d=(w.get("doi") or "").replace("https://doi.org/","").lower()
            got[d]=w
        for d in ch:
            w=got.get(d)
            R["refs"][d]=[w["id"],w.get("referenced_works") or []] if w else None
            if w: R["meta"][w["id"]]={"year":w.get("publication_year"),"cites":w.get("cited_by_count"),"title":w.get("title")}
        time.sleep(.25)
def fetch_meta(ids):
    todo=[i for i in ids if i not in R["meta"]]
    for b in range(0,len(todo),25):
        ch=todo[b:b+25]
        for w in get("https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"openalex_id:"+"|".join(x.rsplit('/',1)[1] for x in ch),"per-page":50,"select":"id,title,publication_year,cited_by_count"}))["results"]:
            R["meta"][w["id"]]={"year":w.get("publication_year"),"cites":w.get("cited_by_count"),"title":w.get("title")}
        time.sleep(.25)
for f in sorted(glob.glob("pools_r/*.json")):
    name=os.path.basename(f)[:-5]
    pool=json.load(open(f))
    dois=[c["doi"].lower() for c in pool if c.get("doi")]
    fetch_refs(dois)
    lists=[R["refs"][d][1] for d in dois if R["refs"].get(d)]
    cnt=collections.Counter(w for l in lists for w in set(l))
    n=len([l for l in lists if l])
    floor=max(8,math.ceil(.05*n))
    fetch_meta([w for w,k in cnt.items() if k>=floor])
    # landmarks' own metadata too
    lm=json.load(open("landmarks_r.json")).get(name,[])
    fetch_meta([x["hit"]["id"] for x in lm if x["hit"]])
    json.dump(R,open("bench_refs.json","w"))
    print(name,"pool",len(pool),"refs known",n,"candidates>=floor",sum(1 for k in cnt.values() if k>=floor),flush=True)
