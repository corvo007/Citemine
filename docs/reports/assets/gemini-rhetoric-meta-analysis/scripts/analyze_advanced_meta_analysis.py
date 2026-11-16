import json
import os
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
ANNOTATED_FILE = os.path.join(SCRATCH_DIR, 'annotated_full_corpus.json')
OUTPUT_IMAGE_CITATIONS = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/citation_impact_rhetoric_heatmap.png'
OUTPUT_IMAGE_TRANSITION = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/markov_rhetorical_transition_heatmap.png'
OUTPUT_IMAGE_DISCIPLINES = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/subdiscipline_rhetoric_comparison.png'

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

def run_advanced_analysis():
    with open(ANNOTATED_FILE, 'r', encoding='utf-8') as f:
        all_papers = json.load(f)
        
    valid = [p for p in all_papers if not all(lab == 'Other/unclear' for lab in p['labels'])]
    print(f"Total valid papers for advanced analysis: {len(valid)}")
    
    # 1. Citations Analysis
    cits = [p.get('citation_count', 0) for p in valid]
    p90 = np.percentile(cits, 90)
    p50 = np.percentile(cits, 50)
    high_cit_papers = [p for p in valid if p.get('citation_count', 0) >= p90 and p.get('citation_count', 0) > 0]
    norm_cit_papers = [p for p in valid if p.get('citation_count', 0) < p50]
    
    high_mat = calc_matrix(high_cit_papers)
    norm_mat = calc_matrix(norm_cit_papers)
    plot_citation_comparison(high_mat, len(high_cit_papers), norm_mat, len(norm_cit_papers), p90, p50)
    
    # 2. Markov Transition Matrix
    trans_prob = calc_transition_matrix(valid)
    plot_transition_matrix(trans_prob)
    
    # 3. Sub-discipline Comparison
    plot_subdisciplines(valid)
    
    print("Advanced analysis and plots successfully created!")

def calc_matrix(sub_papers):
    mat = np.zeros((len(sub_papers), len(CATEGORIES), 5))
    for p_idx, p in enumerate(sub_papers):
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

def calc_transition_matrix(papers):
    transitions = np.zeros((len(CATEGORIES), len(CATEGORIES)))
    for p in papers:
        labs = p['labels']
        for i in range(len(labs) - 1):
            c1 = CATEGORIES.index(labs[i]) if labs[i] in CATEGORIES else 7
            c2 = CATEGORIES.index(labs[i+1]) if labs[i+1] in CATEGORIES else 7
            transitions[c1, c2] += 1
    row_sums = transitions.sum(axis=1, keepdims=True)
    row_sums[row_sums == 0] = 1
    return (transitions / row_sums) * 100

def plot_citation_comparison(high_mat, n_high, norm_mat, n_norm, p90, p50):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, axes = plt.subplots(1, 2, figsize=(13, 6), sharey=True, dpi=300)
    cmap = sns.color_palette("YlOrRd", as_cmap=True)
    bins = ["Q1", "Q2", "Q3", "Q4", "Q5"]
    
    sns.heatmap(high_mat, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=False,
                xticklabels=bins, yticklabels=CATEGORIES, linewidths=0.5, linecolor='white', ax=axes[0])
    axes[0].set_title(f"(a) Top 10% High-Impact Papers (N={n_high})\n[Citations >= {p90:.0f}]", fontsize=10, fontweight='bold', pad=10)
    axes[0].set_xlabel("Introduction region", fontsize=9, labelpad=6)
    axes[0].set_ylabel("Sentence rhetorical type", fontsize=10, labelpad=6)
    
    sns.heatmap(norm_mat, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=True,
                xticklabels=bins, yticklabels=False, linewidths=0.5, linecolor='white', ax=axes[1],
                cbar_kws={'label': 'Mean share of sentences (%)'})
    axes[1].set_title(f"(b) Baseline Impact Papers (N={n_norm})\n[Citations < {p50:.0f}]", fontsize=10, fontweight='bold', pad=10)
    axes[1].set_xlabel("Introduction region", fontsize=9, labelpad=6)
    
    plt.tight_layout()
    plt.savefig(OUTPUT_IMAGE_CITATIONS, bbox_inches='tight')
    plt.close()

def plot_transition_matrix(trans_prob):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, ax = plt.subplots(figsize=(8.5, 7), dpi=300)
    cmap = sns.color_palette("Blues", as_cmap=True)
    
    short_cats = [c.replace(" & ", "\n& ") for c in CATEGORIES]
    sns.heatmap(trans_prob, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=80,
                cbar_kws={'label': 'Transition Probability (%)'},
                xticklabels=short_cats, yticklabels=CATEGORIES,
                linewidths=0.5, linecolor='white', ax=ax)
    
    ax.set_title("Sentence-to-Sentence Rhetorical Transition Dynamics\n(Markov Transition Matrix across 18,080 Biomedical Sentences)",
                 fontsize=11, fontweight='bold', pad=12)
    ax.set_xlabel("Current Sentence Rhetorical Move (Step t)", fontsize=10, labelpad=8)
    ax.set_ylabel("Previous Sentence Rhetorical Move (Step t-1)", fontsize=10, labelpad=8)
    
    plt.tight_layout()
    plt.savefig(OUTPUT_IMAGE_TRANSITION, bbox_inches='tight')
    plt.close()

def plot_subdisciplines(papers):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    
    # 4 groups
    delivery_kw = ['controlled release', 'biomaterials', 'nano', 'pharmaceut', 'delivery']
    cancer_kw = ['cancer', 'cell', 'signal transduction', 'tumor', 'oncology']
    rad_kw = ['radiation', 'isotope', 'nuclear']
    clin_kw = ['lancet', 'medicine', 'clinical', 'eclinicalmedicine']
    
    def get_group(p):
        j = p['journal'].lower()
        if any(k in j for k in delivery_kw): return 'Delivery & Biomaterials'
        if any(k in j for k in cancer_kw): return 'Cancer & Cell Mech'
        if any(k in j for k in rad_kw): return 'Radiation & Biophysics'
        if any(k in j for k in clin_kw): return 'Clinical & Medicine'
        return 'Other'
        
    groups = {}
    for p in papers:
        g = get_group(p)
        groups.setdefault(g, []).append(p)
        
    target_groups = ['Delivery & Biomaterials', 'Cancer & Cell Mech', 'Clinical & Medicine', 'Radiation & Biophysics']
    
    fig, ax = plt.subplots(figsize=(9, 5.5), dpi=300)
    bar_width = 0.18
    x = np.arange(len(target_groups))
    
    colors = ['#1f77b4', '#d62728', '#2ca02c', '#9467bd']
    compare_features = [
        ('Research Gaps in Q2', 2, 1), # cat 2, bin 1 (Q2)
        ('Objective in Q5', 3, 4),      # cat 3, bin 4 (Q5)
        ('Findings in Q5', 5, 4),       # cat 5, bin 4 (Q5)
        ('Methods in Q4-Q5 Avg', 4, (3, 4))
    ]
    
    for f_idx, (feat_name, cat_idx, bin_spec) in enumerate(compare_features):
        vals = []
        for g_name in target_groups:
            mat = calc_matrix(groups[g_name])
            if isinstance(bin_spec, tuple):
                val = (mat[cat_idx, bin_spec[0]] + mat[cat_idx, bin_spec[1]]) / 2
            else:
                val = mat[cat_idx, bin_spec]
            vals.append(val)
        ax.bar(x + f_idx * bar_width, vals, width=bar_width, label=feat_name, color=colors[f_idx], alpha=0.9)
        
    ax.set_xticks(x + bar_width * 1.5)
    counts = [len(groups[g]) for g in target_groups]
    labels = [f"{g}\n(N={c})" for g, c in zip(target_groups, counts)]
    ax.set_xticklabels(labels, fontsize=9.5)
    ax.set_ylabel("Mean sentence share (%)", fontsize=10, labelpad=8)
    ax.set_title("Sub-disciplinary Rhetorical Signatures across Biomedical Fields", fontsize=11, fontweight='bold', pad=12)
    ax.legend(frameon=True, fontsize=9)
    ax.grid(axis='y', linestyle=':', alpha=0.6)
    
    plt.tight_layout()
    plt.savefig(OUTPUT_IMAGE_DISCIPLINES, bbox_inches='tight')
    plt.close()

if __name__ == '__main__':
    run_advanced_analysis()
