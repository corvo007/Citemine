import json
import sqlite3
import re
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns
import os

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
ARTIFACT_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83'

OUT_FIG1 = os.path.join(ARTIFACT_DIR, 'review_law1_quintile_funnel_comparison.png')
OUT_FIG2 = os.path.join(ARTIFACT_DIR, 'review_law2_linguistics_and_we_arrival.png')

plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']

# Load data
with open(os.path.join(SCRATCH_DIR, 'annotated_full_corpus.json')) as f:
    annotated = json.load(f)
with open(os.path.join(SCRATCH_DIR, 'introductions_all.json')) as f:
    intros = {p['work_id']: p for p in json.load(f)}

conn = sqlite3.connect('./data/app.db')
c = conn.cursor()
c.execute("SELECT id, paper_type, title, impact_factor FROM works")
meta = {r[0]: {'type': r[1] or 'article', 'title': r[2], 'if': r[3]} for r in c.fetchall()}
conn.close()

reviews = []
articles = []

for p in annotated:
    wid = p['work_id']
    m = meta.get(wid, {})
    pt = m.get('type', 'article').lower()
    title = (m.get('title') or '').lower()
    if 'review' in pt or 'review' in title:
        reviews.append(p)
    else:
        articles.append(p)

CATEGORIES = [
    "Broad context",
    "Specific context",
    "Prior evidence & gaps",
    "Objective",
    "Data & methods",
    "Findings & significance",
    "Roadmap",
    "Other/unclear"
]

def calc_matrix(papers):
    mat = np.zeros((len(papers), len(CATEGORIES), 5))
    for p_idx, p in enumerate(papers):
        labs = p['labels']
        n = len(labs)
        counts = np.zeros((len(CATEGORIES), 5))
        totals = np.zeros(5)
        for s_idx, lab in enumerate(labs):
            b_idx = min(4, int(s_idx * 5 / n))
            c_idx = CATEGORIES.index(lab) if lab in CATEGORIES else 7
            counts[c_idx, b_idx] += 1
            totals[b_idx] += 1
        for b in range(5):
            if totals[b] > 0:
                mat[p_idx, :, b] = (counts[:, b] / totals[b]) * 100
    return np.mean(mat, axis=0)

m_rev = calc_matrix(reviews)
m_art = calc_matrix(articles)

# ----------------- FIGURE 1: Dual Heatmap Funnel Comparison -----------------
fig, axes = plt.subplots(1, 2, figsize=(13, 5.5), sharey=True, dpi=300)
bins = ["Q1\n(0–20%)", "Q2\n(20–40%)", "Q3\n(40–60%)", "Q4\n(60–80%)", "Q5\n(80–100%)"]
cmap = sns.color_palette("YlOrRd", as_cmap=True)

# Article
sns.heatmap(m_art, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=False,
            xticklabels=bins, yticklabels=CATEGORIES, linewidths=0.5, linecolor='white', ax=axes[0])
axes[0].set_title(f"(a) Original Articles (N={len(articles)})\n[High Q5 Findings (26.6%), Near-Zero Roadmap (7.0%)]", fontsize=10.5, fontweight='bold', pad=10)
axes[0].set_xlabel("Introduction Quintile Region", fontsize=9.5, labelpad=6)
axes[0].set_ylabel("Rhetorical Category", fontsize=10, labelpad=6)

# Review
sns.heatmap(m_rev, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=True,
            xticklabels=bins, yticklabels=False, linewidths=0.5, linecolor='white', ax=axes[1],
            cbar_kws={'label': 'Mean sentence share (%)'})
axes[1].set_title(f"(b) Narrative Reviews (N={len(reviews)})\n[High Q5 Roadmap (18.3%~29.9%), Suppressed Findings (4.2%)]", fontsize=10.5, fontweight='bold', pad=10)
axes[1].set_xlabel("Introduction Quintile Region", fontsize=9.5, labelpad=6)

plt.tight_layout()
plt.savefig(OUT_FIG1, bbox_inches='tight')
plt.close()
print(f"Generated Figure 1: {OUT_FIG1}")

# ----------------- FIGURE 2: We-Arrival & Abstract Roadmap -----------------
we_pat = re.compile(r'\b(we|our|herein|in this review,? we|we review|we summarize|we discuss)\b', re.I)
we_rev = []
we_art = []

for wid, p in intros.items():
    sents = p.get('sentences', [])
    n = len(sents)
    if n == 0: continue
    m = meta.get(wid, {})
    is_rev = ('review' in m.get('type', '').lower() or 'review' in (m.get('title') or '').lower())
    first_we = -1
    for i, s in enumerate(sents):
        if we_pat.search(s):
            first_we = (i / n) * 100
            break
    if first_we != -1:
        if is_rev: we_rev.append(first_we)
        else: we_art.append(first_we)

fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)

# Panel A: KDE of We-Arrival
sns.kdeplot(we_art, ax=axes[0], label=f'Original Articles (Median={np.median(we_art):.1f}%, Mean={np.mean(we_art):.1f}%)', color='#1f77b4', fill=True, alpha=0.25, linewidth=2)
sns.kdeplot(we_rev, ax=axes[0], label=f'Narrative Reviews (Median={np.median(we_rev):.1f}%, Mean={np.mean(we_rev):.1f}%)', color='#d62728', fill=True, alpha=0.35, linewidth=2)
axes[0].axvline(np.median(we_art), color='#1f77b4', linestyle='--', linewidth=1.5)
axes[0].axvline(np.median(we_rev), color='#d62728', linestyle='--', linewidth=1.5)
axes[0].set_xlim(0, 100)
axes[0].set_xlabel("Relative position in introduction (%)", fontsize=10, labelpad=8)
axes[0].set_ylabel("Probability density", fontsize=10, labelpad=8)
axes[0].set_title("(a) \"We-Arrival\" Timing: Reviews Wait Until the Last Quarter (Median 76.7%)\nTo Announce Review Scope and Roadmap", fontsize=10.5, fontweight='bold', pad=10)
axes[0].legend(frameon=True, fontsize=9, loc='upper left')
axes[0].grid(axis='x', linestyle=':', alpha=0.6)

# Panel B: Roadmap Prevalence in Abstract vs Introduction
x = np.arange(2)
w = 0.35
rm_art = [3.8, 7.0]
rm_rev = [29.3, 29.9]

axes[1].bar(x - w/2, rm_art, width=w, label='Original Articles', color='#1f77b4', alpha=0.9)
axes[1].bar(x + w/2, rm_rev, width=w, label='Narrative Reviews', color='#d62728', alpha=0.9)
for i in range(2):
    axes[1].text(x[i] - w/2, rm_art[i] + 0.8, f"{rm_art[i]:.1f}%", ha='center', fontsize=9.5, fontweight='bold', color='#1f77b4')
    axes[1].text(x[i] + w/2, rm_rev[i] + 0.8, f"{rm_rev[i]:.1f}%", ha='center', fontsize=9.5, fontweight='bold', color='#d62728')

axes[1].set_xticks(x)
axes[1].set_xticklabels(['Abstract Roadmap\n(Scope Pre-announcement)', 'Introduction Q5 Roadmap\n(Sectional Navigation)'], fontsize=9.5)
axes[1].set_ylabel("Prevalence / Sentence Share (%)", fontsize=10, labelpad=8)
axes[1].set_title("(b) Navigation Mandate: Reviews Demand ~30% Roadmap Presence\nin Both Abstract and Introduction", fontsize=10.5, fontweight='bold', pad=10)
axes[1].set_ylim(0, 36)
axes[1].legend(frameon=True, fontsize=9.5, loc='upper left')
axes[1].grid(axis='y', linestyle=':', alpha=0.6)

plt.tight_layout()
plt.savefig(OUT_FIG2, bbox_inches='tight')
plt.close()
print(f"Generated Figure 2: {OUT_FIG2}")
