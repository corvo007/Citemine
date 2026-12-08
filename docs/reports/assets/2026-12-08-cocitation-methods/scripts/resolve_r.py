import json, sqlite3, urllib.request, urllib.parse, time, re, sys
sys.path.insert(0,".")
from topics_r import TOPICS_R as TOPICS
db=sqlite3.connect("file:/private/tmp/claude-501/s/189576029245/scratchpad/iso/data/app.db?mode=ro&immutable=1",uri=True)
KEY=[x for x in json.loads(db.execute("select payload from settings").fetchone()[0])["onlineSearch"]["searchProviders"] if x["provider"]=="openalex"][0]["apiKey"]
def get(u):
    for a in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"research-client/1.0","Authorization":"Bearer "+KEY}),timeout=60))
        except Exception: time.sleep(3*(a+1))
norm=lambda s: re.sub(r"[^a-z0-9]+"," ",(s or "").lower()).strip()
out={}
for name,(_,lms) in TOPICS.items():
    out[name]=[]
    for t in lms:
        r=get("https://api.openalex.org/works?"+urllib.parse.urlencode({"filter":"title.search:"+re.sub(r"[,:]"," ",t)[:150],"per-page":8,"sort":"cited_by_count:desc","select":"id,title,publication_year,cited_by_count,doi"}))
        hit=None
        for w in r["results"]:
            a,b=norm(w["title"]),norm(t)
            if a==b or a.startswith(b[:45]) or b.startswith(a[:45]): hit=w; break
        print(f"{name:12} {'OK ' if hit else 'MISS'} {t[:55]:55} -> {(hit or {}).get('publication_year')} {(hit or {}).get('cited_by_count')} {((hit or {}).get('title') or '')[:40]}")
        out[name].append({"query":t,"hit":hit})
        time.sleep(.2)
json.dump(out,open("landmarks_r.json","w"))
