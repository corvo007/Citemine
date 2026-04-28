import json, sys
from collections import Counter
sys.stdout.reconfigure(encoding='utf-8')

with open('data/dr-events-2026-04-28-10-36.json', 'r', encoding='utf-8') as f:
    events = json.load(f)

print(f"Total events: {len(events)}")
print(f"Duration: {events[-1]['ts']/60000:.1f} min")

ec = Counter(e['event'] for e in events)
print("\nEvent type counts:")
for k, v in ec.most_common(20):
    print(f"  {k}: {v}")

print("\nAgent stats:")
total_cost = 0
for e in events:
    if e['event'] != 'dr_agent_done':
        continue
    s = e.get('data', {}).get('stats')
    aid = e.get('data', {}).get('agentId', '?')
    if s:
        c = s.get('estimatedCost', 0)
        total_cost += c
        print(f"  {aid:22s} {s['steps']:>2}stp {s['toolCalls']:>3}tc {s['totalDurationMs']/1000:>6.0f}s peak={s.get('peakUtilization',0)*100:.0f}% ${c:.4f}")
print(f"  TOTAL COST: ${total_cost:.4f}")

print("\nWriter sections:")
for e in events:
    if e['event'] != 'dr_writing_section':
        continue
    d = e['data']
    print(f"  t={e['ts']/1000:>7.0f}s {d.get('title','?')[:55]:55s} [{d.get('status','?')}]")

for e in events:
    if e['event'] == 'dr_evidence_audit':
        d = e['data']
        print(f"\nAudit: evidence={d.get('totalEvidence')}, papers={d.get('totalPapers')}, cited={d.get('citedPapers')}, coverage={d.get('coverageRatio',0)*100:.0f}%, unmatched={d.get('unmatchedCitations','?')}")

for e in events:
    if e['event'] == 'dr_review_feedback':
        d = e['data']
        sc = d.get('scores', {})
        print(f"\nReview: D1={sc.get('D1')} D2={sc.get('D2')} D3={sc.get('D3')} D4={sc.get('D4')} critical={d.get('criticalCount')}")

print("\nTool breakdown:")
tc = Counter(e['data'].get('tool') for e in events if e['event'] == 'dr_agent_tool')
for t, c in tc.most_common():
    print(f"  {t:22s} {c}")

# Phase timing
print("\nPhase timing:")
prog = [e for e in events if e['event'] == 'dr_progress']
for i, p in enumerate(prog):
    nxt = prog[i+1] if i+1 < len(prog) else None
    dur = f"{(nxt['ts']-p['ts'])/1000:.0f}s" if nxt else "final"
    phase = p['data'].get('phase', '?')
    rnd = p['data'].get('round')
    print(f"  t={p['ts']/1000:>7.0f}s {phase:25s} {dur:>8s}" + (f" round={rnd}" if rnd is not None else ""))
