# -*- coding: utf-8 -*-
"""让模型把一份深度研究报告整理成证据关系图（节点、分区、带引文的关系），代码校验后保留通过的。
用法：python3 -I extract.py <slug>   （读 <slug>/report.md、refs.json；写 <slug>/graph.json 与 llm_round*.json）"""
import sqlite3, json, re, sys, time, urllib.request

slug = sys.argv[1]
DB = "/private/tmp/claude-501/s/189576029245/scratchpad/iso/data/app.db"
db = sqlite3.connect(f"file:{DB}?mode=ro&immutable=1", uri=True)
settings = json.loads(db.execute("select payload from settings").fetchone()[0])
prov = [p for p in settings["llmProviders"] if p["id"] == "prov_e8f2d423"][0]
model = [m for m in prov["models"] if m["id"] == "model_opencode_ds_v41_flash_nothink"][0]

report = open(f"{slug}/report.md", encoding="utf-8").read()
refs = {r["refNum"]: r for r in json.load(open(f"{slug}/refs.json")) if r.get("refNum")}
paras = [p for p in report.split("\n") if p.strip()]
KINDS = {"support", "refute", "contested", "gap", "order"}

PROMPT = """下面是一份已完成的文献综述报告，正文用 [数字] 标注参考文献。请把它的论证结构整理成一张「证据关系图」，用 JSON 输出。只依据报告正文，不要补充报告以外的知识。

要求：
1. nodes（节点）：报告里反复出现的变量、机制、干预或结论，共 18 到 28 个。名称用 2 到 10 个汉字或简短术语（英文缩写可保留）。每个节点属于一个分区。
2. zones（分区）：4 到 6 个，按报告的论证主线命名，每个分区给一个短标题。
3. edges（关系）：25 到 40 条。每条连接两个节点，方向是「s 作用于 t」。字段：
   - id：英文短标识，不重复
   - s、t：节点 id
   - rel：关系的简短描述，不超过 8 个汉字，例如「设定上限」「并不成立」
   - kind：下列五类之一
       support：报告认为这条关系成立
       refute：报告认为这条关系不成立或已被证伪
       contested：报告指出不同来源的结论相反，或存在明确争论
       gap：报告指出这条关系缺少原始检验，或证据不足
       order：论证的先后次序，只在报告明确强调时使用
   - tier：这条关系的证据强度，用报告里的信息概括（研究类型、样本规模、是否独立重复），不超过 30 字
   - claim：一句话结论，不超过 60 字
   - cond：成立的条件与限定（人群、剂量、模型、适用范围），没有则写空字符串
   - refs：这条关系所依据的文献编号，整数数组；缺口或综合判断可以为空数组
   - quote：从报告正文逐字复制的一句话或半句话（20 到 100 字），必须与原文完全一致（含标点），并且与 refs 里的每个编号出现在同一段。
4. 报告没有写明方向或强弱的关系不要写，不要为凑数编造。争议（contested）与缺口（gap）尽量找全，这是这张图最有价值的部分。

输出格式：{"nodes":[{"id":"n_x","label":"...","zone":"z1"}],"zones":[{"id":"z1","title":"..."}],"edges":[{...}]}
只输出 JSON，不要加任何说明。

报告全文：
"""

def chat(messages):
    body = json.dumps({"model": model["model"], "messages": messages, "max_tokens": 16000, "temperature": 0.3,
                       "thinking": {"type": "disabled"}}).encode()
    req = urllib.request.Request(prov["apiHost"] + "/chat/completions", data=body,
                                 headers={"Authorization": "Bearer " + (prov.get("apiKey") or "x"), "Content-Type": "application/json"})
    t = time.time()
    j = json.load(urllib.request.urlopen(req, timeout=900))
    return j["choices"][0]["message"]["content"], j.get("usage", {}), j["choices"][0].get("finish_reason"), time.time() - t

def parse(txt):
    t = txt.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try: return json.loads(t)
    except Exception:
        i, k = t.find("{"), t.rfind("}")
        return json.loads(t[i:k + 1])

def check_edge(e, nodes):
    errs = []
    if e.get("kind") not in KINDS: errs.append("kind 不在五类之中")
    if e.get("s") not in nodes or e.get("t") not in nodes: errs.append("s 或 t 不是已有节点")
    elif e["s"] == e["t"]: errs.append("s 与 t 相同")
    q = e.get("quote") or ""
    hit = [p for p in paras if q and q in p]
    if not hit: errs.append("quote 不是报告原文的逐字片段")
    else:
        p = hit[0]
        for n in e.get("refs") or []:
            if not isinstance(n, int) or n not in refs: errs.append(f"文献号 {n} 不存在")
            elif f"[{n}]" not in p: errs.append(f"文献号 {n} 与 quote 不在同一段")
    return errs

messages = [{"role": "user", "content": PROMPT + report}]
log = []
txt, usage, fin, dt = chat(messages)
open(f"{slug}/llm_round0.txt", "w", encoding="utf-8").write(txt)
log.append(dict(round=0, usage=usage, finish=fin, sec=round(dt)))
g = parse(txt)
nodes = {n["id"]: n for n in g["nodes"]}
zones = {z["id"]: z for z in g["zones"]}
edges = {e["id"]: e for e in g["edges"]}
first_n = len(edges)
for rnd in (1, 2):
    bad = {i: check_edge(e, nodes) for i, e in edges.items()}
    bad = {i: v for i, v in bad.items() if v}
    if not bad: break
    msg = "下面这些关系没有通过代码校验。请只重新输出这些关系（保持 id 不变，用 {\"edges\":[...]} 的格式），修正时 quote 必须从报告原文逐字复制，找不到合适原文就不要输出该关系：\n" + "\n".join(
        f"- {i}：{'；'.join(v)}（你写的 quote：{edges[i].get('quote','')[:80]}）" for i, v in bad.items())
    messages += [{"role": "assistant", "content": txt}, {"role": "user", "content": msg}]
    txt, usage, fin, dt = chat(messages)
    open(f"{slug}/llm_round{rnd}.txt", "w", encoding="utf-8").write(txt)
    log.append(dict(round=rnd, usage=usage, finish=fin, sec=round(dt), asked=len(bad)))
    try: fixed = {e["id"]: e for e in parse(txt)["edges"]}
    except Exception: fixed = {}
    for i in bad:
        if i in fixed: edges[i] = fixed[i]
        else: del edges[i]
final, dropped = [], []
for i, e in edges.items():
    errs = check_edge(e, nodes)
    (dropped if errs else final).append((e, errs))
used_nodes = {x for e, _ in final for x in (e["s"], e["t"])}
out = dict(nodes=[n for n in nodes.values() if n["id"] in used_nodes], zones=list(zones.values()),
           edges=[e for e, _ in final],
           stats=dict(proposed=first_n, kept=len(final), dropped=[dict(id=e["id"], errs=er) for e, er in dropped],
                      model=model["model"], rounds=log))
json.dump(out, open(f"{slug}/graph.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
from collections import Counter
print(slug, "proposed", first_n, "kept", len(final), "dropped", len(dropped), "nodes", len(out["nodes"]), "zones", len(out["zones"]), dict(Counter(e["kind"] for e, _ in final)))
print(json.dumps(log))
