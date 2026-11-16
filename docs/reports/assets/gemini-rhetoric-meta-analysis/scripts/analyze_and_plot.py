import json
import os
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
ANNOTATED_FILE = os.path.join(SCRATCH_DIR, 'annotated_introductions.json')
OUTPUT_IMAGE = os.path.join(SCRATCH_DIR, 'biomedical_introduction_heatmap.png')
OUTPUT_STATS = os.path.join(SCRATCH_DIR, 'biomedical_stats.json')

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

def analyze():
    with open(ANNOTATED_FILE, 'r', encoding='utf-8') as f:
        papers = json.load(f)
        
    n_papers = len(papers)
    print(f"Loaded {n_papers} annotated papers.")
    
    # matrix of shape (n_papers, 8, 5) to hold shares per paper
    paper_shares = np.zeros((n_papers, len(CATEGORIES), 5))
    
    for p_idx, p in enumerate(papers):
        labels = p['labels']
        n_sents = len(labels)
        
        # bin count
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
                
    # Mean share across papers
    mean_matrix = np.mean(paper_shares, axis=0) # shape (8, 5)
    
    stats = {
        "n_papers": n_papers,
        "categories": CATEGORIES,
        "bins": ["Q1", "Q2", "Q3", "Q4", "Q5"],
        "mean_shares_percent": {
            cat: [round(float(mean_matrix[c, b]), 1) for b in range(5)]
            for c, cat in enumerate(CATEGORIES)
        }
    }
    
    with open(OUTPUT_STATS, 'w', encoding='utf-8') as f:
        json.dump(stats, f, indent=2, ensure_ascii=False)
        
    print("\n=== Mean Share of Sentences (%) across 50 Biomedical Papers ===")
    header = f"{'Sentence type':<26} | " + " | ".join([f"{q:>5}" for q in stats['bins']])
    print(header)
    print("-" * len(header))
    for cat in CATEGORIES:
        vals = " | ".join([f"{v:5.1f}" for v in stats['mean_shares_percent'][cat]])
        print(f"{cat:<26} | {vals}")
        
    plot_heatmap(mean_matrix, n_papers)

def plot_heatmap(mean_matrix, n_papers):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, ax = plt.subplots(figsize=(7, 6), dpi=300)
    
    # Custom colormap matching YlOrRd
    cmap = sns.color_palette("YlOrRd", as_cmap=True)
    
    # Heatmap
    sns.heatmap(
        mean_matrix,
        annot=True,
        fmt=".1f",
        cmap=cmap,
        vmin=0,
        vmax=45,
        cbar_kws={'label': 'Mean share of sentences (%)'},
        xticklabels=["Q1", "Q2", "Q3", "Q4", "Q5"],
        yticklabels=CATEGORIES,
        linewidths=0.5,
        linecolor='white',
        ax=ax
    )
    
    ax.set_title(f"Biomedical & Life Sciences (N={n_papers})\nIntroduction rhetorical structure", fontsize=12, pad=12, fontweight='bold')
    ax.set_xlabel("Introduction region (equal sentence counts)", fontsize=10, labelpad=8)
    ax.set_ylabel("Sentence type", fontsize=10, labelpad=8)
    
    plt.tight_layout()
    plt.savefig(OUTPUT_IMAGE, bbox_inches='tight')
    plt.close()
    print(f"\nHeatmap successfully saved to {OUTPUT_IMAGE}")

if __name__ == '__main__':
    analyze()
