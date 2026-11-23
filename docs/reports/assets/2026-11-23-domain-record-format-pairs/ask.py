import json, sys, urllib.request, concurrent.futures as cf
Q="q-1793461179384-9otlae"
QUESTIONS=[
 "GLP-1 受体（UniProt P43220）的亚细胞定位、组织分布和主要功能分别是什么？请查 UniProt 记录作答。",
 "司美格鲁肽在 PubChem（CID 56843331）里的分子式、分子量、XLogP 和氢键供体/受体数是多少？",
 "Ozempic（Drugs@FDA NDA209637）的原始批准日期、批准类型，以及之后的疗效补充申请分别在什么时候获批？",
]
def ask(port, question):
    req=urllib.request.Request(f"http://127.0.0.1:{port}/api/queries/{Q}/followups", data=json.dumps({"question":question}).encode(), headers={"Content-Type":"application/json"}, method="POST")
    tools=[]; answer=""; ev=[]; fid=None
    with urllib.request.urlopen(req, timeout=900) as r:
        event=None
        for raw in r:
            line=raw.decode("utf-8","replace").rstrip("\n")
            if line.startswith("event:"): event=line[6:].strip()
            elif line.startswith("data:"):
                try: d=json.loads(line[5:])
                except Exception: continue
                if event=="status" and d.get("followUpId"): fid=d["followUpId"]
                elif event=="dr_agent_tool": tools.append((d.get("tool"), d.get("detail")))
                elif event=="answer": answer=d.get("text","")
                elif event=="evidence": ev.append({k:d.get(k) for k in ("kind","contextId","rank")})
                elif event=="error": answer="ERROR "+json.dumps(d,ensure_ascii=False)
                elif event=="done": break
    turn=None
    return {"port":port,"question":question,"followUpId":fid,"tools":tools,"answer":answer,"evidence":ev,"turn":turn}
def run(port, name):
    out=[]
    for q in QUESTIONS:
        out.append(ask(port,q)); print(name,"done",len(out),flush=True)
    json.dump(out, open(f"{sys.argv[1]}/{name}.json","w"), ensure_ascii=False, indent=1)
with cf.ThreadPoolExecutor(2) as ex:
    list(ex.map(lambda a: run(*a), [(3101,"before"),(3102,"after")]))
