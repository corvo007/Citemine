import json, math, collections, urllib.request, urllib.parse, sqlite3, time
DB="/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/data/app.db"
db=sqlite3.connect(f"file:{DB}?mode=ro",uri=True)
KEY=[x for x in json.loads(db.execute("select payload from settings").fetchone()[0])["onlineSearch"]["searchProviders"] if x["provider"]=="openalex"][0]["apiKey"]
def get(u):
    for a in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except Exception: time.sleep(3*(a+1))
cache=json.load(open("multi_cache.json")); runs=json.load(open("multi_runs.json"))
try: meta=json.load(open("meta2.json"))
except Exception: meta={}
def analyse(name):
    r=runs[name]; lists=[]; poolOA=set()
    for i in r["pool"]:
        c=cache.get(r["dois"].get(i,""))
        if c: poolOA.add(c[0])
        if c and c[1]: lists.append(c[1])
    cnt=collections.Counter(w for l in lists for w in set(l))
    return len(lists),poolOA,[(w,k) for w,k in cnt.most_common() if w not in poolOA]
need=[]
for name in runs:
    n,_,out=analyse(name)
    floor=max(8,math.ceil(.05*n))
    need+= [w for w,k in out if k>=floor and w not in meta]
need=list(dict.fromkeys(need)); print("fetch meta for",len(need))
for b in range(0,len(need),25):
    ch=need[b:b+25]
    for w in get("https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"openalex_id:"+"|".join(x.rsplit('/',1)[1] for x in ch),"per-page":50,"select":"id,title,publication_year,cited_by_count"}))["results"]:
        meta[w["id"]]=w
    time.sleep(.3)
json.dump(meta,open("meta2.json","w"))
def show(name,sel,tag):
    print(f"  [{tag}] {len(sel)}篇")
    for w,k,c in sel[:6]:
        m=meta.get(w,{}); print(f"     k={k:<3} 集中度={100*c:5.2f}% {m.get('publication_year')} {(m.get('title') or '?')[:58]}")
for name in runs:
    n,poolOA,out=analyse(name)
    floor=max(8,math.ceil(.05*n))
    cand=[(w,k,k/max(1,(meta.get(w,{}).get('cited_by_count') or 1))) for w,k in out if k>=floor]
    print(f"\n=== {name}: n={n}, 候选(k≥{floor})={len(cand)}")
    fixed=[x for x in cand if x[1]>=math.ceil(.25*n)]
    show(name,fixed,"现行 固定25%")
    ktop=cand[0][1] if cand else 0
    rel=[x for x in cand if x[1]>=0.6*ktop]
    show(name,rel,"V1 相对最高共引≥60%")
    conc=sorted([x for x in cand if x[2]>=0.01],key=lambda x:-x[1])
    show(name,conc,"V2 共引≥下限且集中度≥1%")
