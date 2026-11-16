import json
import os
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
ANNOTATED_FILE = os.path.join(SCRATCH_DIR, 'annotated_32b_300.json')
OUTPUT_SINGLE_HEATMAP = os.path.join(SCRATCH_DIR, 'biomedical_300_heatmap.png')
OUTPUT_TRI_PANEL = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/tri_panel_heatmap_comparison_300.png'
OUTPUT_STATS = os.path.join(SCRATCH_DIR, 'biomedical_300_stats.json')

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

obs_data = np.array([
    [20.0, 16.0, 13.8, 7.6, 3.4],
    [17.7, 16.3, 14.6, 10.1, 9.4],
    [40.4, 44.3, 44.8, 33.4, 12.1],
    [0.7, 1.9, 2.6, 8.2, 9.0],
    [13.9, 16.8, 17.9, 26.9, 17.9],
    [1.7, 2.1, 1.8, 3.4, 2.2],
    [0.0, 0.0, 0.0, 4.6, 36.1],
    [5.5, 2.6, 4.5, 5.8, 9.9]
])

theory_data = np.array([
    [17.8, 16.1, 14.4, 13.0, 4.9],
    [26.2, 23.1, 22.8, 19.4, 16.8],
    [35.9, 44.6, 39.6, 34.5, 14.2],
    [1.1, 1.2, 2.6, 10.3, 11.0],
    [11.1, 7.9, 11.4, 10.1, 11.0],
    [2.3, 1.8, 2.1, 2.4, 6.3],
    [0.3, 0.2, 1.4, 3.0, 27.3],
    [5.4, 5.2, 5.5, 7.3, 8.4]
])

def analyze():
    with open(ANNOTATED_FILE, 'r', encoding='utf-8') as f:
        all_papers = json.load(f)
        
    papers = [p for p in all_papers if not all(lab == 'Other/unclear' for lab in p['labels'])]
    n_papers = len(papers)
    total_sentences = sum(p['sentence_count'] for p in papers)
    print(f"Loaded {n_papers} valid annotated papers with {total_sentences} total sentences.")
    
    paper_shares = np.zeros((n_papers, len(CATEGORIES), 5))
    
    for p_idx, p in enumerate(papers):
        labels = p['labels']
        n_sents = len(labels)
        
        bin_counts = np.zeros((len(CATEGORIES), 5))
        bin_totals = np.zeros(5)
        
        for sent_idx, lab in enumerate(labels):
            bin_idx = min(4, int(sent_idx * 5 / n_sents))
            cat_idx = CATEGORIES.index(lab) if lab in CATEGORIES else 7
            bin_counts[cat_idx, bin_idx] += 1
            bin_totals[bin_idx] += 1
            
        for b in range(5):
            if bin_totals[b] > 0:
                paper_shares[p_idx, :, b] = (bin_counts[:, b] / bin_totals[b]) * 100
            else:
                paper_shares[p_idx, :, b] = 0.0
                
    mean_matrix = np.mean(paper_shares, axis=0)
    std_matrix = np.std(paper_shares, axis=0)
    
    stats = {
        "n_papers": n_papers,
        "total_sentences": total_sentences,
        "categories": CATEGORIES,
        "bins": ["Q1", "Q2", "Q3", "Q4", "Q5"],
        "mean_shares_percent": {
            cat: [round(float(mean_matrix[c, b]), 1) for b in range(5)]
            for c, cat in enumerate(CATEGORIES)
        },
        "std_shares_percent": {
            cat: [round(float(std_matrix[c, b]), 1) for b in range(5)]
            for c, cat in enumerate(CATEGORIES)
        }
    }
    
    with open(OUTPUT_STATS, 'w', encoding='utf-8') as f:
        json.dump(stats, f, indent=2, ensure_ascii=False)
        
    print(f"\n=== Mean Share of Sentences (%) across {n_papers} Biomedical Papers (Qwen2.5-32B) ===")
    header = f"{'Sentence type':<26} | " + " | ".join([f"{q:>5}" for q in stats['bins']])
    print(header)
    print("-" * len(header))
    for cat in CATEGORIES:
        vals = " | ".join([f"{v:5.1f}" for v in stats['mean_shares_percent'][cat]])
        print(f"{cat:<26} | {vals}")
        
    plot_single(mean_matrix, n_papers, total_sentences)
    plot_tri_panel(mean_matrix, n_papers, total_sentences)

def plot_single(mean_matrix, n_papers, total_sentences):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, ax = plt.subplots(figsize=(7, 6), dpi=300)
    cmap = sns.color_palette("YlOrRd", as_cmap=True)
    
    sns.heatmap(
        mean_matrix,
        annot=True,
        fmt=".1f",
        cmap=cmap,
        vmin=0,
        vmax=65,
        cbar_kws={'label': 'Mean share of sentences (%)'},
        xticklabels=["Q1", "Q2", "Q3", "Q4", "Q5"],
        yticklabels=CATEGORIES,
        linewidths=0.5,
        linecolor='white',
        ax=ax
    )
    
    ax.set_title(f"Biomedical & Life Sciences (N={n_papers}, {total_sentences} sentences)\nIntroduction Rhetorical Structure (SiliconFlow Qwen2.5-32B)", fontsize=11, pad=12, fontweight='bold')
    ax.set_xlabel("Introduction region (equal sentence counts)", fontsize=10, labelpad=8)
    ax.set_ylabel("Sentence type", fontsize=10, labelpad=8)
    
    plt.tight_layout()
    plt.savefig(OUTPUT_SINGLE_HEATMAP, bbox_inches='tight')
    plt.close()
    print(f"Single heatmap saved to {OUTPUT_SINGLE_HEATMAP}")

def plot_tri_panel(bio_data, n_papers, total_sentences):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, axes = plt.subplots(1, 3, figsize=(16, 6), sharey=True, dpi=300)
    cmap = sns.color_palette("YlOrRd", as_cmap=True)
    bins = ["Q1", "Q2", "Q3", "Q4", "Q5"]
    
    # Panel A
    sns.heatmap(obs_data, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=False,
                xticklabels=bins, yticklabels=CATEGORIES, linewidths=0.5, linecolor='white', ax=axes[0])
    axes[0].set_title("(a) Observation (N=50)\n[Original Benchmark]", fontsize=11, fontweight='bold', pad=10)
    axes[0].set_xlabel("Introduction region (equal sentence counts)", fontsize=9, labelpad=6)
    axes[0].set_ylabel("Sentence type", fontsize=10, labelpad=6)
    
    # Panel B
    sns.heatmap(theory_data, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=False,
                xticklabels=bins, yticklabels=False, linewidths=0.5, linecolor='white', ax=axes[1])
    axes[1].set_title("(b) Theory/simulation (N=50)\n[Original Benchmark]", fontsize=11, fontweight='bold', pad=10)
    axes[1].set_xlabel("Introduction region (equal sentence counts)", fontsize=9, labelpad=6)
    
    # Panel C (Our biomedical result N=300)
    sns.heatmap(bio_data, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=True,
                xticklabels=bins, yticklabels=False, linewidths=0.5, linecolor='white', ax=axes[2],
                cbar_kws={'label': 'Mean share of sentences (%)'})
    axes[2].set_title(f"(c) Biomedical & Life Sciences (N={n_papers})\n[SiliconFlow Qwen2.5-32B, {total_sentences} sentences]", fontsize=11, fontweight='bold', pad=10)
    axes[2].set_xlabel("Introduction region (equal sentence counts)", fontsize=9, labelpad=6)
    
    plt.tight_layout()
    plt.savefig(OUTPUT_TRI_PANEL, bbox_inches='tight')
    plt.close()
    print(f"Tri-panel comparison saved to {OUTPUT_TRI_PANEL}")

if __name__ == '__main__':
    analyze()
