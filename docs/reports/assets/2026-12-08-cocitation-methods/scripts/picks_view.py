import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from methods import *
L=5
codes={m:m.split()[0] for m in METHODS}
for name in TOPICS:
    pool,cites,pool_titles,pool_ids,lms=load(name)
    lmt={t for _,t in lms}; lmo={o for o,_ in lms}
    picks={}
    for m,fn in METHODS.items():
        for w in fn(cites,L): picks.setdefault(w,[]).append(codes[m])
    print(f"\n### {name}  (有参考文献的候选 {len(cites)})")
    order=sorted(picks.items(),key=lambda x:-len(x[1]))
    for w,ms in order:
        t=meta(w).get("title") or "?"
        star="★" if (w in lmo or norm(t) in lmt) else " "
        inpool=pool_ids.get(w)
        print(f" {star} {','.join(ms):22} {meta(w).get('year')} 被引{str(meta(w).get('cites')):>6} {'池内#'+str(inpool) if inpool is not None else '池外    '} {t[:70]}")
