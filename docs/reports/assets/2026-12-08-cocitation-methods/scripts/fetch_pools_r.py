import json, urllib.request, concurrent.futures as cf, os, sys
sys.path.insert(0,".")
from topics_r import TOPICS_R as TOPICS
def one(q):
    body=json.dumps({"queries":[q],"maxResults":50}).encode()
    req=urllib.request.Request("http://127.0.0.1:3999/api/queries/search/online",data=body,headers={"Content-Type":"application/json"})
    try: return json.load(urllib.request.urlopen(req,timeout=300)).get("candidates",[])
    except Exception as e: print("ERR",q,e); return []
def call(name):
    seen={}; 
    for q in TOPICS[name][0]:
        for rank,c in enumerate(one(q)):
            key=(c.get("doi") or c["title"]).lower()
            if key not in seen or rank<seen[key]["rank"]: seen[key]={**c,"rank":rank}
    return name,list(seen.values())
os.makedirs("pools_r",exist_ok=True)
with cf.ThreadPoolExecutor(3) as ex:
    for name,cs in ex.map(call,TOPICS):
        json.dump(cs,open(f"pools_r/{name}.json","w"))
        print(name,len(cs),"with doi",sum(1 for c in cs if c.get("doi")))
