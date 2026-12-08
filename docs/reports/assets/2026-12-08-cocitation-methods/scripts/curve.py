import json, math, collections, urllib.request, urllib.parse, sqlite3, time
DB="/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/data/app.db"
db=sqlite3.connect(f"file:{DB}?mode=ro",uri=True)
KEY=[x for x in json.loads(db.execute("select payload from settings").fetchone()[0])["onlineSearch"]["searchProviders"] if x["provider"]=="openalex"][0]["apiKey"]
def get(u):
    for a in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except Exception: time.sleep(3*(a+1))
cache=json.load(open("multi_cache.json")); runs=json.load(open("multi_runs.json"))
def analyse(name):
    r=runs[name]; dois=r["dois"]
    lists=[]; poolOA=set()
    for i in r["pool"]:
        c=cache.get(dois.get(i,""))
        if c: poolOA.add(c[0]); 
        if c and c[1]: lists.append(c[1])
    cnt=collections.Counter(w for l in lists for w in set(l))
    outside=[(w,k) for w,k in cnt.most_common() if w not in poolOA]
    return len(lists),poolOA,cnt,outside
allmeta={}
for name in runs:
    n,poolOA,cnt,outside=analyse(name)
    top=[w for w,_ in outside[:15]]
    for b in range(0,len(top),25):
        ch=top
        res=get("https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"openalex_id:"+"|".join(w.rsplit('/',1)[1] for w in ch),"per-page":50,"select":"id,title,publication_year,cited_by_count"}))
        for w in res["results"]: allmeta[w["id"]]=w
json.dump(allmeta,open("meta.json","w"))
for name in runs:
    n,poolOA,cnt,outside=analyse(name)
    print(f"\n=== {name}: citing={n}, 25%线={math.ceil(n*.25)}, 池内最高共引={max(cnt[w] for w in poolOA if w in cnt)}")
    print("池外前15: k(占%)  年  全球被引  标题")
    for w,k in outside[:15]:
        m=allmeta.get(w,{})
        print(f"  {k:>3} ({100*k/n:4.1f}%) {m.get('publication_year')} {str(m.get('cited_by_count')):>6}  {(m.get('title') or '?')[:62]}")
