# Ten PROTAC deep-research runs: tool use, and whether the five most co-cited missing works reached the report or evidence.
import sqlite3, json, collections, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import open_db
db=open_db()
five={"10.1038/nchembio.2329":"Ciulli2017","10.1038/s41589-019-0294-6":"BAF2019","10.1016/j.chembiol.2017.09.010":"Lessons2017","10.1038/nchembio.1858":"Crews2015","10.1073/pnas.141230798":"Crews2001"}
qs=db.execute("select id, substr(question,1,16), status, created_at from queries where question like '%PROTAC%' and id in (select distinct query_id from dr_run_evidence) order by created_at").fetchall()
print(f"{'运行':36}{'search_online':>13}{'get_references':>15}{'search_library':>15}  报告引用的5篇       证据池里的5篇")
for qid,q,st,ca in qs:
    c=collections.Counter()
    for (d,) in db.execute("select data from dr_events where query_id=? and event_type='dr_agent_tool'",(qid,)):
        c[json.loads(d)["tool"]]+=1
    try: refs=json.loads(db.execute('select "references" from queries where id=?',(qid,)).fetchone()[0] or "[]")
    except Exception: refs=[]
    rd={(r.get("doi") or "").lower() for r in refs if isinstance(r,dict)}
    inrep=[v for k,v in five.items() if k in rd]
    pool=set()
    for (d,) in db.execute("select data from dr_run_evidence where query_id=? and kind='paper_chunk'",(qid,)):
        x=json.loads(d)["result"]
        if (x.get("doi") or "").lower() in five: pool.add(five[(x["doi"]).lower()])
    print(f"{qid:36}{c['search_online']:>13}{c['get_references']:>15}{c['search_library']:>15}  {','.join(inrep) or '-':20}{','.join(sorted(pool)) or '-'}")
