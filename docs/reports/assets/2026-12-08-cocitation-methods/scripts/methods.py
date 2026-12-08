import json, math, re, collections, statistics, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import data_path
from topics import TOPICS
R=json.load(open(data_path("bench_refs.json"))); LM=json.load(open(data_path("landmarks.json")))
norm=lambda s: re.sub(r"[^a-z0-9]+"," ",(s or "").lower()).strip()
N_CORPUS=2.5e8

def load(name):
    pool=json.load(open(data_path("pools", f"{name}.json")))
    pool.sort(key=lambda c:c["rank"])
    cites=[]   # (oa id, refs, rank)
    for pos,c in enumerate(pool):
        d=(c.get("doi") or "").lower()
        e=R["refs"].get(d)
        if e and e[1]: cites.append((e[0],e[1],pos))
    pool_titles={norm(c["title"]):pos for pos,c in enumerate(pool)}
    pool_ids={}
    for pos,c in enumerate(pool):
        e=R["refs"].get((c.get("doi") or "").lower())
        if e: pool_ids[e[0]]=pos
    lms=[(x["hit"]["id"],norm(x["hit"]["title"])) for x in LM[name] if x["hit"]]
    return pool,cites,pool_titles,pool_ids,lms

def counts(cites,weight=None):
    cnt=collections.defaultdict(float)
    for i,(cid,refs,pos) in enumerate(cites):
        w=1.0 if weight is None else weight[i]
        for r in set(refs): cnt[r]+=w
    return cnt

def meta(w): return R["meta"].get(w,{})
def conc_ok(cand,cnt,frac=0.15):
    conc={w:cnt[w]/meta(w)["cites"] for w in cand if meta(w).get("cites")}
    if len(conc)<3: return set(cand)
    med=statistics.median(conc.values())
    return {w for w in cand if w not in conc or conc[w]>=frac*med}

def floor_of(n): return max(8,math.ceil(.05*n))

def m_fixed25(cites,L):
    n=len(cites)
    if n<20: return []
    cnt=counts(cites); need=math.ceil(.25*n)
    return [w for w,k in sorted(cnt.items(),key=lambda x:-x[1]) if k>=need][:L]
def _ranked(cnt,n,score,rel=0.6,use_conc=False):
    fl=floor_of(n)
    cand=[w for w,k in cnt.items() if k>=fl]
    if use_conc: cand=[w for w in cand if w in conc_ok(cand,cnt)]
    sc={w:score(w) for w in cand}
    if not sc: return []
    top=max(sc.values())
    return [w for w,s in sorted(sc.items(),key=lambda x:-x[1]) if s>=rel*top]
def m_topk(cites,L):
    n=len(cites); 
    if n<20: return []
    cnt=counts(cites); return _ranked(cnt,n,lambda w:cnt[w],rel=0.0)[:L]
def m_rel60(cites,L):
    n=len(cites)
    if n<20: return []
    cnt=counts(cites); return _ranked(cnt,n,lambda w:cnt[w])[:L]
def m_rel60_conc(cites,L):
    n=len(cites)
    if n<20: return []
    cnt=counts(cites); return _ranked(cnt,n,lambda w:cnt[w],use_conc=True)[:L]
def m_support_conc(cites,L):
    n=len(cites)
    if n<20: return []
    cnt=counts(cites)
    def s(w):
        c=meta(w).get("cites") or None
        return cnt[w]*math.sqrt(cnt[w]/c) if c else cnt[w]*0.5
    return _ranked(cnt,n,s,rel=0.5)[:L]
def m_llr(cites,L):
    n=len(cites)
    if n<20: return []
    cnt=counts(cites)
    def s(w):
        c=meta(w).get("cites") or None
        if not c: return 0.0
        exp=n*c/N_CORPUS
        return cnt[w]*math.log(max(cnt[w]/exp,1.0))
    return _ranked(cnt,n,s,rel=0.5)[:L]
def m_rankweight(cites,L):
    n=len(cites)
    if n<20: return []
    wts=[1/(1+pos/30) for _,_,pos in cites]; tot=sum(wts)
    cnt=counts(cites,[w*n/tot for w in wts])     # keep the scale comparable to raw counts
    return _ranked(cnt,n,lambda w:cnt[w])[:L]
def m_coherence(cites,L,iters=3):
    n=len(cites)
    if n<20: return []
    w=[1.0]*n
    for _ in range(iters):
        cnt=counts(cites,w)
        raw=[sum(cnt[r] for r in set(refs))/math.sqrt(len(set(refs))) for _,refs,_ in cites]
        mu=sum(raw)/n; w=[x/mu for x in raw]
    cnt=counts(cites,w)
    return _ranked(cnt,n,lambda x:cnt[x])[:L]

METHODS={"M0 现行25%":m_fixed25,"M1 仅取最高N":m_topk,"M2 相对60%":m_rel60,"M3 相对60%+去通用":m_rel60_conc,
         "M4 支持度×集中度":m_support_conc,"M5 对数似然比":m_llr,"M6 按相关度加权":m_rankweight,"M7 一致性加权":m_coherence}

def evaluate(L,show=False):
    tot={m:{"gain":0,"win":0,"picks":0,"empty":0} for m in METHODS}
    base_win=0; recov=0; nl=0
    rows=[]
    for name in TOPICS:
        pool,cites,pool_titles,pool_ids,lms=load(name)
        top10=set(range(10))
        # landmark already in relevance top-10?
        def pos_of(oa,t):
            return pool_ids.get(oa, pool_titles.get(t))
        status=[]
        for oa,t in lms:
            p=pos_of(oa,t); status.append((oa,t,p))
        already=[(oa,t) for oa,t,p in status if p is not None and p<10]
        need=[(oa,t) for oa,t,p in status if not(p is not None and p<10)]
        nl+=len(lms); recov+=len(need)
        base=len(already)>0; base_win+=base
        row={"topic":name,"base":base,"n_lm":len(lms),"already":len(already),"citing":len(cites)}
        for mname,fn in METHODS.items():
            picks=fn(cites,L)
            ptitles={norm(meta(w).get("title")) for w in picks}
            hit=[(oa,t) for oa,t in need if oa in picks or t in ptitles]
            tot[mname]["gain"]+=len(hit); tot[mname]["picks"]+=len(picks); tot[mname]["empty"]+=(len(picks)==0)
            tot[mname]["win"]+= (base or len(hit)>0)
            row[mname]=(len(hit),len(picks))
        rows.append(row)
    return tot,base_win,recov,nl,rows

if __name__=="__main__":
    for L in (3,5):
        tot,base_win,recov,nl,rows=evaluate(L)
        print(f"\n===== 每题最多取 {L} 篇 | 31 篇奠基论文中尚未进相关度前10的有 {recov} 篇；不用共引时有奠基论文进前10的题 {base_win}/15 =====")
        print(f"{'方法':18}{'新增奠基论文':>12}{'题数(进前10)':>14}{'平均选出篇数':>14}{'空手题数':>10}")
        for m,t in tot.items(): print(f"{m:18}{t['gain']:>12}{t['win']:>14}{t['picks']/15:>14.1f}{t['empty']:>10}")
