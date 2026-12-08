import json, math, collections, statistics, urllib.request, urllib.parse, sqlite3, time
DB="/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/data/app.db"
db=sqlite3.connect(f"file:{DB}?mode=ro",uri=True)
KEY=[x for x in json.loads(db.execute("select payload from settings").fetchone()[0])["onlineSearch"]["searchProviders"] if x["provider"]=="openalex"][0]["apiKey"]
def get(u):
    for a in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except Exception: time.sleep(3*(a+1))
cache=json.load(open("multi_cache.json")); runs=json.load(open("multi_runs.json")); meta=json.load(open("meta2.json"))
def citing_sets(name):
    r=runs[name]; res={"pool":[], "report":[]}; poolOA=set(); repOA=set()
    for i in r["pool"]:
        c=cache.get(r["dois"].get(i,""))
        if not c: continue
        poolOA.add(c[0])
        if c[1]:
            res["pool"].append(c[1])
            if i in set(r["rep"]): res["report"].append(c[1]); 
        if i in set(r["rep"]): repOA.add(c[0])
    return res,poolOA
def counts(lists):
    cnt=collections.Counter(w for l in lists for w in set(l)); return cnt
def adaptive(lists,exclude,limit):
    n=len(lists)
    if n<20: return None
    cnt=counts(lists)
    out=[(w,k) for w,k in cnt.most_common() if w not in exclude]
    floor=max(8,math.ceil(.05*n))
    cand=[(w,k) for w,k in out if k>=floor]
    if not cand: return []
    ktop=cand[0][1]
    cand=[(w,k) for w,k in cand if k>=0.6*ktop]
    # specificity relative to the candidates' own median (missing global counts are not judged)
    conc={w:k/meta[w]["cited_by_count"] for w,k in cand if meta.get(w,{}).get("cited_by_count")}
    if len(conc)>=3:
        med=statistics.median(conc.values())
        cand=[(w,k) for w,k in cand if w not in conc or conc[w]>=0.15*med]
    return cand[:limit]
def fixed(lists,exclude,limit):
    n=len(lists)
    if n<20: return None
    cnt=counts(lists); need=math.ceil(n*.25)
    return [(w,k) for w,k in cnt.most_common() if k>=need and w not in exclude][:limit]
for name in runs:
    sets,poolOA=citing_sets(name)
    print(f"\n=== {name}  (引用方: 全池{len(sets['pool'])}篇 / 仅报告引用的{len(sets['report'])}篇)")
    for src in ("pool","report"):
        for lab,fn in (("现行",fixed),("自适应",adaptive)):
            sel=fn(sets[src],poolOA,5)
            if sel is None: print(f"  {src:6}{lab}: 引用方不足20篇，不启用"); continue
            print(f"  {src:6}{lab}: {len(sel)}篇")
            if lab=="自适应":
                for w,k in sel: m=meta.get(w,{}); print(f"        k={k:<3} {m.get('publication_year')} 全球被引{m.get('cited_by_count')} {(m.get('title') or '?')[:60]}")
