"""get_references 占深度研究多少：按相邻调用成簇估计批量步骤数，成本按研究子代理批量步骤的平均值计（上界）。
用法：python3 -I gr_cost_cluster.py <起始日期，如 2026-11-24>；库路径是我当时的独立库克隆，复用时需改。"""
import sqlite3, json, statistics, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import DB_PATH, open_db

DB = str(DB_PATH)
since = sys.argv[1]
c = open_db()
last, clusters, calls, runs, allq = {}, 0, 0, set(), set()
for qid, et, d in c.execute(
    "select query_id,event_type,data from dr_events where created_at>=? and event_type in ('dr_agent_thinking','dr_agent_tool') order by query_id,seq",
    (since,),
):
    j = json.loads(d)
    a = j.get("agentId")
    if a is None:
        continue
    k = (qid, a)
    if et == "dr_agent_thinking":
        last[k] = None
        continue
    allq.add(qid)
    if j["tool"] == "get_references":
        calls += 1
        runs.add(qid)
        if last.get(k) is None:
            clusters += 1
        last[k] = 1
    elif j["tool"] == "batch_execute":
        last[k] = None
agent_steps, batch, all_ms, all_in = [], [], 0, 0
for (d,) in c.execute("select data from dr_events where event_type='dr_agent_done' and created_at>=?", (since,)):
    j = json.loads(d)
    aid = j.get("agentId", "")
    for s in j["stats"]["stepTimings"]:
        all_ms += s["durationMs"]
        all_in += s["inputTokens"]
        if aid.startswith("agent"):
            agent_steps.append(s)
            if s["tool"] == "batch_execute":
                batch.append(s)
bm = statistics.mean(s["durationMs"] for s in batch)
bi = statistics.mean(s["inputTokens"] for s in batch)
am = sum(s["durationMs"] for s in agent_steps)
ai = sum(s["inputTokens"] for s in agent_steps)
print(f"since {since}: runs {len(allq)}, using get_references {len(runs)}, calls {calls}, ~batch steps {clusters}, agent steps {len(agent_steps)}")
print(f"avg batch step {bm/1e3:.1f}s, {bi/1e3:.0f}k input tokens")
print(f"upper bound: time {100*clusters*bm/am:.1f}% of agent phase / {100*clusters*bm/all_ms:.1f}% of all; input {100*clusters*bi/ai:.1f}% / {100*clusters*bi/all_in:.1f}%")
