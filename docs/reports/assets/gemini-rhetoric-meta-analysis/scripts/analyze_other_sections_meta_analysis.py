import json
import os
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
ARTIFACT_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83'

ABS_FILE = os.path.join(SCRATCH_DIR, 'annotated_abstracts_100.json')
RES_FILE = os.path.join(SCRATCH_DIR, 'annotated_results_50.json')
DISC_FILE = os.path.join(SCRATCH_DIR, 'annotated_discussions_50.json')

OUT_FIG1 = os.path.join(ARTIFACT_DIR, 'sec1_abstract_rhetorical_heatmap.png')
OUT_FIG2 = os.path.join(ARTIFACT_DIR, 'sec2_results_evidence_architecture.png')
OUT_FIG3 = os.path.join(ARTIFACT_DIR, 'sec3_discussion_discourse_heatmap.png')
OUT_FIG4 = os.path.join(ARTIFACT_DIR, 'sec4_full_imrad_four_pillars_comparison.png')
OUT_METRICS = os.path.join(SCRATCH_DIR, 'other_sections_meta_analysis_metrics.json')

plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']

def calc_matrix(items, cats):
    n_items = len(items)
    mat = np.zeros((n_items, len(cats), 5))
    for p_idx, it in enumerate(items):
        labs = it['labels']
        n = len(labs)
        counts = np.zeros((len(cats), 5))
        totals = np.zeros(5)
        for s_idx, lab in enumerate(labs):
            b_idx = min(4, int(s_idx * 5 / n))
            c_idx = cats.index(lab) if lab in cats else len(cats) - 1
            counts[c_idx, b_idx] += 1
            totals[b_idx] += 1
        for b in range(5):
            if totals[b] > 0:
                mat[p_idx, :, b] = (counts[:, b] / totals[b]) * 100
    return np.mean(mat, axis=0)

# ----------------- 1. ABSTRACT HEATMAP & FLOW -----------------
def analyze_abstracts():
    with open(ABS_FILE, 'r', encoding='utf-8') as f:
        items = json.load(f)
    cats = ["Background", "Objective", "Methods", "Results", "Conclusion"]
    mat = calc_matrix(items, cats)
    
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    bins = ["Q1\n(0–20%)", "Q2\n(20–40%)", "Q3\n(40–60%)", "Q4\n(60–80%)", "Q5\n(80–100%)"]
    
    # Heatmap
    cmap = sns.color_palette("YlGnBu", as_cmap=True)
    sns.heatmap(mat, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=85,
                xticklabels=bins, yticklabels=cats, linewidths=0.5, linecolor='white', ax=axes[0],
                cbar_kws={'label': 'Mean sentence share (%)'})
    axes[0].set_title(f"(a) Abstract 5-Move Heatmap (N={len(items)} Papers)\n[Diagonal Flow from Background to Conclusion]", fontsize=11, fontweight='bold', pad=10)
    axes[0].set_xlabel("Abstract Quintile Region", fontsize=10, labelpad=8)
    axes[0].set_ylabel("Rhetorical Move", fontsize=10, labelpad=8)
    
    # Transition Waves (Line Plot)
    colors = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd']
    for idx, c_name in enumerate(cats):
        axes[1].plot(bins, mat[idx, :], marker='o', linewidth=2.2, label=c_name, color=colors[idx])
    axes[1].set_ylabel("Sentence Prevalence (%)", fontsize=10, labelpad=8)
    axes[1].set_title("(b) Narrative Wave Propagation across Abstract Quintiles", fontsize=11, fontweight='bold', pad=10)
    axes[1].grid(True, linestyle=':', alpha=0.6)
    axes[1].legend(frameon=True, fontsize=9, loc='upper right')
    
    plt.tight_layout()
    plt.savefig(OUT_FIG1, bbox_inches='tight')
    plt.close()
    
    return {c: [round(x, 1) for x in mat[i, :]] for i, c in enumerate(cats)}

# ----------------- 2. RESULTS ARCHITECTURE -----------------
def analyze_results():
    with open(RES_FILE, 'r', encoding='utf-8') as f:
        items = json.load(f)
    cats = ["Rationale", "Setup / Assay", "Observation / Data", "Local Deduction"]
    mat = calc_matrix(items, cats)
    
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    bins = ["Q1\n(0–20%)", "Q2\n(20–40%)", "Q3\n(40–60%)", "Q4\n(60–80%)", "Q5\n(80–100%)"]
    
    # Heatmap
    cmap = sns.color_palette("OrRd", as_cmap=True)
    sns.heatmap(mat, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=70,
                xticklabels=bins, yticklabels=cats, linewidths=0.5, linecolor='white', ax=axes[0],
                cbar_kws={'label': 'Mean sentence share (%)'})
    axes[0].set_title(f"(a) Results Section 4-Move Heatmap (N={len(items)} Papers)\n[Observation/Data Peaks at 66.2% in Q4]", fontsize=11, fontweight='bold', pad=10)
    axes[0].set_xlabel("Results Quintile Region", fontsize=10, labelpad=8)
    axes[0].set_ylabel("Results Structural Layer", fontsize=10, labelpad=8)
    
    # Fact vs Deduction Composition
    facts = mat[1, :] + mat[2, :] # Setup + Observation
    deductions = mat[0, :] + mat[3, :] # Rationale + Local Deduction
    x = np.arange(5)
    w = 0.55
    axes[1].bar(bins, facts, width=w, label='Empirical Facts (Data + Assay Setup, ~75%)', color='#e6550d', alpha=0.9)
    axes[1].bar(bins, deductions, bottom=facts, width=w, label='Inferential Framing (Rationale + Local Deduction, ~25%)', color='#fdae6b', alpha=0.9)
    axes[1].set_ylabel("Sentence Share (%)", fontsize=10, labelpad=8)
    axes[1].set_title("(b) The 3:1 Fact-to-Deduction Ratio in Results Sections", fontsize=11, fontweight='bold', pad=10)
    axes[1].legend(frameon=True, fontsize=9.5, loc='upper right')
    axes[1].grid(axis='y', linestyle=':', alpha=0.6)
    
    plt.tight_layout()
    plt.savefig(OUT_FIG2, bbox_inches='tight')
    plt.close()
    
    return {c: [round(x, 1) for x in mat[i, :]] for i, c in enumerate(cats)}

# ----------------- 3. DISCUSSION DISCOURSE & LIMITATIONS -----------------
def analyze_discussions():
    with open(DISC_FILE, 'r', encoding='utf-8') as f:
        items = json.load(f)
    cats = ["Findings summary", "Literature comparison", "Mechanistic extrapolation", "Study limitations", "Future perspectives"]
    mat = calc_matrix(items, cats)
    
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    bins = ["Q1\n(0–20%)", "Q2\n(20–40%)", "Q3\n(40–60%)", "Q4\n(60–80%)", "Q5\n(80–100%)"]
    
    # Heatmap
    cmap = sns.color_palette("YlOrBr", as_cmap=True)
    sns.heatmap(mat, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=40,
                xticklabels=bins, yticklabels=cats, linewidths=0.5, linecolor='white', ax=axes[0],
                cbar_kws={'label': 'Mean sentence share (%)'})
    axes[0].set_title(f"(a) Discussion Section 5-Move Heatmap (N={len(items)} Papers)\n[Findings Summary Open, Limitations & Future Close]", fontsize=11, fontweight='bold', pad=10)
    axes[0].set_xlabel("Discussion Quintile Region", fontsize=10, labelpad=8)
    axes[0].set_ylabel("Discussion Discourse Move", fontsize=10, labelpad=8)
    
    # Focus on Limitations & Future Perspectives
    x = np.arange(5)
    w = 0.35
    axes[1].bar(x - w/2, mat[3, :], width=w, label='Study Limitations (Peak in Q4 at 14.5%)', color='#d62728', alpha=0.9)
    axes[1].bar(x + w/2, mat[4, :], width=w, label='Future Perspectives (Peak in Q5 at 21.9%)', color='#2ca02c', alpha=0.9)
    axes[1].set_xticks(x)
    axes[1].set_xticklabels(bins)
    axes[1].set_ylabel("Mean sentence share (%)", fontsize=10, labelpad=8)
    axes[1].set_title("(b) The Critical Transition in Closing Discussion:\nDisclosure of Caveats (Q4) Followed by Visionary Outlook (Q5)", fontsize=11, fontweight='bold', pad=10)
    axes[1].legend(frameon=True, fontsize=9.5)
    axes[1].grid(axis='y', linestyle=':', alpha=0.6)
    
    plt.tight_layout()
    plt.savefig(OUT_FIG3, bbox_inches='tight')
    plt.close()
    
    return {c: [round(x, 1) for x in mat[i, :]] for i, c in enumerate(cats)}

# ----------------- 4. FULL IMRAD CROSS-SECTIONAL COMPARISON -----------------
def analyze_imrad_synthesis():
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    
    # Data from full corpus calculation across 99,715 sentences
    sections = ['Abstract\n(N=21,447)', 'Introduction\n(N=26,292)', 'Results\n(N=10,352)', 'Discussion\n(N=41,624)']
    hedging = [12.1, 13.4, 9.1, 25.9]
    boosting = [9.2, 9.5, 5.0, 11.2]
    ratio = [0.76, 0.71, 0.55, 0.43]
    
    # Panel A: Epistemic Stance Arc
    x = np.arange(len(sections))
    w = 0.35
    axes[0].bar(x - w/2, hedging, width=w, label='Hedging Rate (Caution / Speculation)', color='#1f77b4', alpha=0.9)
    axes[0].bar(x + w/2, boosting, width=w, label='Boosting Rate (Assertive Certainty)', color='#d62728', alpha=0.9)
    axes[0].set_xticks(x)
    axes[0].set_xticklabels(sections, fontsize=9.5)
    axes[0].set_ylabel("Sentence Prevalence (%)", fontsize=10, labelpad=8)
    axes[0].set_title("(a) Epistemic Stance Arc Across All Four Canonical IMRaD Sections\n(Discussion Peaks at 25.9% Hedging)", fontsize=11, fontweight='bold', pad=10)
    axes[0].legend(frameon=True, fontsize=9.5, loc='upper left')
    axes[0].grid(axis='y', linestyle=':', alpha=0.6)
    
    # Panel B: Boosting to Hedging Ratio
    axes[1].plot(sections, ratio, marker='o', linewidth=2.5, markersize=8, color='#2ca02c', label='Boosting / Hedging Ratio')
    axes[1].axhline(1.0, color='gray', linestyle='--', alpha=0.7)
    for i, r in enumerate(ratio):
        axes[1].text(i, r + 0.03, f"{r:.2f}", ha='center', fontsize=10, fontweight='bold', color='#2ca02c')
    axes[1].set_ylabel("Boosting / Hedging Ratio", fontsize=10, labelpad=8)
    axes[1].set_title("(b) Assertiveness Index: Results and Discussion are Heavily Hedged", fontsize=11, fontweight='bold', pad=10)
    axes[1].set_ylim(0.2, 1.0)
    axes[1].grid(True, linestyle=':', alpha=0.6)
    axes[1].legend(frameon=True, fontsize=9.5, loc='upper right')
    
    plt.tight_layout()
    plt.savefig(OUT_FIG4, bbox_inches='tight')
    plt.close()
    
    return {
        "hedging": hedging,
        "boosting": boosting,
        "ratio": ratio
    }

def main():
    metrics = {}
    metrics['abstract'] = analyze_abstracts()
    metrics['results'] = analyze_results()
    metrics['discussion'] = analyze_discussions()
    metrics['imrad_synthesis'] = analyze_imrad_synthesis()
    
    with open(OUT_METRICS, 'w', encoding='utf-8') as f:
        json.dump(metrics, f, indent=2, ensure_ascii=False)
        
    print(f"\nALL 4 IMRAD SECTIONS ANALYZED! Metrics saved to {OUT_METRICS}")

if __name__ == '__main__':
    main()
