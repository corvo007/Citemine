import json
import os
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
ANNOTATED_FILE = os.path.join(SCRATCH_DIR, 'annotated_full_corpus.json')
OUTPUT_IMAGE_FULL = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/full_corpus_meta_analysis_heatmap.png'
OUTPUT_IMAGE_SUBGROUP = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/subgroup_top_vs_standard_heatmap.png'
OUTPUT_IMAGE_TRENDS = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/temporal_evolution_trends.png'
OUTPUT_METRICS_JSON = os.path.join(SCRATCH_DIR, 'meta_analysis_metrics.json')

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

TOP_TIER_KEYWORDS = [
    'nature', 'cell', 'lancet', 'pnas', 'science', 'national academy', 'advanced materials', 'acs nano'
]

def calculate_shares_matrix(papers):
    valid_papers = [p for p in papers if not all(lab == 'Other/unclear' for lab in p['labels'])]
    n = len(valid_papers)
    if n == 0:
        return np.zeros((len(CATEGORIES), 5)), n, 0
    total_sents = sum(len(p['labels']) for p in valid_papers)
    paper_shares = np.zeros((n, len(CATEGORIES), 5))
    
    for p_idx, p in enumerate(valid_papers):
        labels = p['labels']
        n_sents = len(labels)
        bin_counts = np.zeros((len(CATEGORIES), 5))
        bin_totals = np.zeros(5)
        for s_idx, lab in enumerate(labels):
            b_idx = min(4, int(s_idx * 5 / n_sents))
            c_idx = CATEGORIES.index(lab) if lab in CATEGORIES else 7
            bin_counts[c_idx, b_idx] += 1
            bin_totals[b_idx] += 1
        for b in range(5):
            if bin_totals[b] > 0:
                paper_shares[p_idx, :, b] = (bin_counts[:, b] / bin_totals[b]) * 100
    mean_matrix = np.mean(paper_shares, axis=0)
    return mean_matrix, n, total_sents

def run_meta_analysis():
    with open(ANNOTATED_FILE, 'r', encoding='utf-8') as f:
        all_papers = json.load(f)
        
    print(f"Loaded {len(all_papers)} papers for full meta-analysis.")
    
    # 1. Full Corpus
    mean_full, n_full, sents_full = calculate_shares_matrix(all_papers)
    print(f"Valid full corpus: N={n_full}, sentences={sents_full}")
    
    # 2. Subgroup: Top Tier vs Standard
    top_papers = [p for p in all_papers if any(k in p['journal'].lower() for k in TOP_TIER_KEYWORDS)]
    std_papers = [p for p in all_papers if not any(k in p['journal'].lower() for k in TOP_TIER_KEYWORDS)]
    
    mean_top, n_top, sents_top = calculate_shares_matrix(top_papers)
    mean_std, n_std, sents_std = calculate_shares_matrix(std_papers)
    
    # 3. Subgroup: Temporal (<=2022 vs >=2024)
    past_papers = [p for p in all_papers if p.get('year') and p['year'] <= 2022]
    recent_papers = [p for p in all_papers if p.get('year') and p['year'] >= 2024]
    
    mean_past, n_past, sents_past = calculate_shares_matrix(past_papers)
    mean_recent, n_recent, sents_recent = calculate_shares_matrix(recent_papers)
    
    metrics = {
        "full_corpus": {
            "n_papers": n_full,
            "total_sentences": sents_full,
            "means": {cat: [round(float(mean_full[c, b]), 1) for b in range(5)] for c, cat in enumerate(CATEGORIES)}
        },
        "top_tier": {
            "n_papers": n_top,
            "total_sentences": sents_top,
            "means": {cat: [round(float(mean_top[c, b]), 1) for b in range(5)] for c, cat in enumerate(CATEGORIES)}
        },
        "standard_tier": {
            "n_papers": n_std,
            "total_sentences": sents_std,
            "means": {cat: [round(float(mean_std[c, b]), 1) for b in range(5)] for c, cat in enumerate(CATEGORIES)}
        },
        "past_until_2022": {
            "n_papers": n_past,
            "total_sentences": sents_past,
            "means": {cat: [round(float(mean_past[c, b]), 1) for b in range(5)] for c, cat in enumerate(CATEGORIES)}
        },
        "recent_2024_2026": {
            "n_papers": n_recent,
            "total_sentences": sents_recent,
            "means": {cat: [round(float(mean_recent[c, b]), 1) for b in range(5)] for c, cat in enumerate(CATEGORIES)}
        }
    }
    
    with open(OUTPUT_METRICS_JSON, 'w', encoding='utf-8') as f:
        json.dump(metrics, f, indent=2, ensure_ascii=False)
        
    print("\n=== FULL CORPUS SUMMARY (N=%d) ===" % n_full)
    for cat in CATEGORIES:
        vals = " | ".join([f"{v:5.1f}" for v in metrics['full_corpus']['means'][cat]])
        print(f"{cat:<26} | {vals}")
        
    # Plotting
    plot_full_heatmap(mean_full, n_full, sents_full)
    plot_subgroups(mean_top, n_top, mean_std, n_std)
    plot_trends(mean_past, n_past, mean_recent, n_recent)
    print("Meta-analysis and plotting fully completed!")

def plot_full_heatmap(mean_matrix, n_papers, total_sentences):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, ax = plt.subplots(figsize=(7.5, 6.2), dpi=300)
    cmap = sns.color_palette("YlOrRd", as_cmap=True)
    bins = ["Q1", "Q2", "Q3", "Q4", "Q5"]
    
    sns.heatmap(
        mean_matrix,
        annot=True,
        fmt=".1f",
        cmap=cmap,
        vmin=0,
        vmax=65,
        cbar_kws={'label': 'Mean share of sentences (%)'},
        xticklabels=bins,
        yticklabels=CATEGORIES,
        linewidths=0.5,
        linecolor='white',
        ax=ax
    )
    
    ax.set_title(f"Full-Corpus Meta-Analysis: Biomedical Introductions\n(N={n_papers} Papers, {total_sentences:,} Sentences, SiliconFlow Qwen2.5-32B)",
                 fontsize=11, pad=12, fontweight='bold')
    ax.set_xlabel("Introduction region (equal sentence counts quintiles)", fontsize=10, labelpad=8)
    ax.set_ylabel("Sentence rhetorical type", fontsize=10, labelpad=8)
    
    plt.tight_layout()
    plt.savefig(OUTPUT_IMAGE_FULL, bbox_inches='tight')
    plt.close()

def plot_subgroups(mean_top, n_top, mean_std, n_std):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, axes = plt.subplots(1, 2, figsize=(13, 6), sharey=True, dpi=300)
    cmap = sns.color_palette("YlOrRd", as_cmap=True)
    bins = ["Q1", "Q2", "Q3", "Q4", "Q5"]
    
    # Left: Top Tier
    sns.heatmap(mean_top, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=False,
                xticklabels=bins, yticklabels=CATEGORIES, linewidths=0.5, linecolor='white', ax=axes[0])
    axes[0].set_title(f"(a) Top-Tier Journals (N={n_top})\n[Nature, Cell, Lancet, PNAS, Adv Mater, etc.]", fontsize=10, fontweight='bold', pad=10)
    axes[0].set_xlabel("Introduction region", fontsize=9, labelpad=6)
    axes[0].set_ylabel("Sentence rhetorical type", fontsize=10, labelpad=6)
    
    # Right: Standard Journals
    sns.heatmap(mean_std, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=True,
                xticklabels=bins, yticklabels=False, linewidths=0.5, linecolor='white', ax=axes[1],
                cbar_kws={'label': 'Mean share of sentences (%)'})
    axes[1].set_title(f"(b) Specialized Journals (N={n_std})\n[Cells, PLoS ONE, Radiother, Mol Ther, etc.]", fontsize=10, fontweight='bold', pad=10)
    axes[1].set_xlabel("Introduction region", fontsize=9, labelpad=6)
    
    plt.tight_layout()
    plt.savefig(OUTPUT_IMAGE_SUBGROUP, bbox_inches='tight')
    plt.close()

def plot_trends(mean_past, n_past, mean_recent, n_recent):
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, ax = plt.subplots(figsize=(8, 5), dpi=300)
    
    bins = ["Q1", "Q2", "Q3", "Q4", "Q5"]
    x = np.arange(len(bins))
    
    # Compare Findings & significance, Prior evidence & gaps in past vs recent
    findings_idx = CATEGORIES.index("Findings & significance")
    gap_idx = CATEGORIES.index("Prior evidence & gaps")
    roadmap_idx = CATEGORIES.index("Roadmap")
    
    ax.plot(x, mean_past[findings_idx, :], 'o--', color='#d95f02', label=f'Findings & Signif (Pre-2023, N={n_past})', linewidth=2)
    ax.plot(x, mean_recent[findings_idx, :], 's-', color='#b2182b', label=f'Findings & Signif (2024-2026, N={n_recent})', linewidth=2.5)
    
    ax.plot(x, mean_past[gap_idx, :], '^--', color='#7570b3', label=f'Research Gaps (Pre-2023)', linewidth=1.8)
    ax.plot(x, mean_recent[gap_idx, :], '^-', color='#1b9e77', label=f'Research Gaps (2024-2026)', linewidth=2.2)
    
    ax.set_xticks(x)
    ax.set_xticklabels(bins, fontsize=10)
    ax.set_ylabel("Mean share of sentences (%)", fontsize=11, labelpad=8)
    ax.set_xlabel("Introduction quintile region", fontsize=11, labelpad=8)
    ax.set_title("Temporal Evolution of Introduction Rhetoric (Pre-2023 vs 2024-2026)", fontsize=12, pad=12, fontweight='bold')
    ax.grid(True, linestyle=':', alpha=0.6)
    ax.legend(frameon=True, fontsize=9, loc='upper left')
    
    plt.tight_layout()
    plt.savefig(OUTPUT_IMAGE_TRENDS, bbox_inches='tight')
    plt.close()

if __name__ == '__main__':
    run_meta_analysis()
