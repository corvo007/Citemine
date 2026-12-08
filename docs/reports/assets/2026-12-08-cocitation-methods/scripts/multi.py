import json, sqlite3, urllib.request, urllib.parse, time, os, collections
DB="/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/data/app.db"
db=sqlite3.connect(f"file:{DB}?mode=ro",uri=True)
KEY=[x for x in json.loads(db.execute("select payload from settings").fetchone()[0])["onlineSearch"]["searchProviders"] if x["provider"]=="openalex"][0]["apiKey"]
def get(u):
    for a in range(8):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except Exception: time.sleep(3*(a+1))
    raise SystemExit("fetch failed")
RUNS={"protac":"replay-fenceless-protac-zh","kv":"dr-test-1795070243873","battery":"dr-test-1795062345879","cuproptosis":"dr-test-1796218457345","bnct":"q-1793967777626-ka6voz","semaglutide":"q-1793461179384-9otlae"}
cache=json.load(open("multi_cache.json")) if os.path.exists("multi_cache.json") else {}
out={}
for name,qid in RUNS.items():
    pool=set()
    for (d,) in db.execute("select data from dr_run_evidence where query_id=? and kind='paper_chunk'",(qid,)):
        pool.add(json.loads(d)["result"]["paperId"])
    refs=json.loads(db.execute("select \"references\" from queries where id=?",(qid,)).fetchone()[0])
    rep={r["paperId"] for r in refs if r.get("kind")=="paper" and r.get("paperId")}
    dois={}
    for i in pool:
        r=db.execute("select lower(doi) from works where id=?",(i,)).fetchone()
        if r and r[0]: dois[i]=r[0].strip()
    todo=[(i,d) for i,d in dois.items() if d not in cache]
    for b in range(0,len(todo),25):
        ch=todo[b:b+25]
        u="https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"doi:"+"|".join("https://doi.org/"+d for _,d in ch),"per-page":50,"select":"id,doi,referenced_works"})
        got={}
        for w in get(u)["results"]:
            got[(w.get("doi") or "").replace("https://doi.org/","").lower()]=(w["id"],w.get("referenced_works") or [])
        for _,d in ch: cache[d]=got.get(d)
        time.sleep(0.3)
    json.dump(cache,open("multi_cache.json","w"))
    out[name]={"pool":sorted(pool),"rep":sorted(rep),"dois":dois}
    print(name,"pool",len(pool),"report",len(rep),"with refs",sum(1 for d in dois.values() if cache.get(d) and cache[d][1]))
json.dump(out,open("multi_runs.json","w"))
