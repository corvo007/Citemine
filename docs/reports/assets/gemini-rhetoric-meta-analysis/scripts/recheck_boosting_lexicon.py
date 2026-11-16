"""Recheck of the Boosting lexicon in analyze_linguistic_and_narrative_rhetoric.py (dim 2).

Run: python3 -I recheck_boosting_lexicon.py ../data/annotated_full_corpus.json
The original list has r'\\bprov\\w*\\b', which also matches provide / provides / provided.
Compares the original Boosting rate by introduction quintile with one that only counts prove-family words.
"""
import collections
import json
import re
import sys

others = [r"\bdemonstrat\w*\b", r"\bdefinitive\w*\b", r"\bclearly\b", r"\bestablish\w*\b", r"\bconfirm\w*\b",
          r"\brobust\w*\b", r"\bcrucial\b", r"\bessential\b", r"\bdramatic\w*\b", r"\bunambiguous\w*\b"]
prov = re.compile(r"\bprov\w*\b", re.I)
strong = re.compile(r"\b(prove[sd]?|proven|proving|proof)\b", re.I)

corpus = json.load(open(sys.argv[1]))
tot = [0] * 5
orig = [0] * 5
fixed = [0] * 5
only_prov = [0] * 5
words = collections.Counter()
for p in corpus:
    sents = p["sentences"]
    n = len(sents)
    if not n:
        continue
    for i, s in enumerate(sents):
        b = min(4, int(i * 5 / n))
        tot[b] += 1
        o = any(re.search(r, s, re.I) for r in others)
        m = prov.findall(s)
        for w in m:
            words[w.lower()] += 1
        st = bool(strong.search(s))
        if o or m:
            orig[b] += 1
        if o or st:
            fixed[b] += 1
        if m and not o and not st:
            only_prov[b] += 1

pct = lambda xs: [round(100 * a / t, 1) for a, t in zip(xs, tot)]
print("sentences per quintile      ", tot)
print("original Boosting %         ", pct(orig))
print("prove-family only %         ", pct(fixed))
print("hit only by provide-like %  ", pct(only_prov))
print("prov* word counts           ", words.most_common(8))
