import sqlite3, json, urllib.request, urllib.parse, collections, time, urllib.error, os, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import data_path, open_db, openalex_key
refs=[r for r in json.load(open(data_path("refs.json"))) if r.get("kind")=="paper"]
doi2n={(r.get("doi") or "").lower().strip():r["refNum"] for r in refs if r.get("doi")}
_db=open_db()
KEY=openalex_key(_db)
def get(u):
    for a in range(12):
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except urllib.error.HTTPError as e:
            if e.code==429: time.sleep(15); continue
            raise
    raise SystemExit("rate limited")
oa_cache=data_path("oa_cache.json")
if os.path.exists(oa_cache):
    c=json.load(open(oa_cache)); refs_of={int(k):v for k,v in c["refs_of"].items()}; inset=c["inset"]
else:
    dois=list(doi2n); inset={}; refs_of={}
    for i in range(0,len(dois),25):
        f="|".join("https://doi.org/"+d for d in dois[i:i+25])
        u="https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"doi:"+f,"select":"id,doi,referenced_works","per-page":50})
        for w in get(u)["results"]:
            d=(w["doi"] or "").replace("https://doi.org/","").lower(); n=doi2n.get(d)
            if n: inset[w["id"]]=n; refs_of[n]=w["referenced_works"]
        time.sleep(2)
    json.dump(dict(refs_of=refs_of,inset=inset),open(oa_cache,"w"))
cnt=collections.Counter()
for n,rw in refs_of.items():
    for x in set(rw):
        if x not in inset: cnt[x]+=1
top=cnt.most_common(40); ids=[x.split("/")[-1] for x,_ in top]
info={}
for i in range(0,len(ids),20):
    u="https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"openalex_id:"+"|".join(ids[i:i+20]),"select":"id,doi,title,publication_year,cited_by_count","per-page":50})
    for w in get(u)["results"]: info[w["id"]]=w
    time.sleep(2)
out=[]
for x,c in top:
    w=info.get(x,{}); out.append(dict(oa=x,k=c,title=w.get("title"),year=w.get("publication_year"),doi=(w.get("doi") or "").replace("https://doi.org/","").lower(),cby=w.get("cited_by_count")))
json.dump(out,open(data_path("missing.json"),"w"),ensure_ascii=False)
sizes=sorted(len(v) for v in refs_of.values())
print("n with lists:",len(refs_of),"| sizes min/median/max:",sizes[0],sizes[len(sizes)//2],sizes[-1],"| empty lists:",sum(1 for v in refs_of.values() if not v))
for o in out[:32]: print(o["k"],o["year"],o["cby"],(o["title"] or "")[:78],"|",o["doi"])
