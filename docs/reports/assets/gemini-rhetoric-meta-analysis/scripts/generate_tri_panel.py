import json
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns

OUTPUT_IMAGE = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/tri_panel_heatmap_comparison.png'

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

bio_data = np.array([
    [33.6, 7.8, 3.8, 1.0, 0.7],
    [52.7, 61.7, 55.9, 47.4, 36.7],
    [9.3, 20.3, 21.2, 10.7, 1.8],
    [1.2, 6.0, 5.3, 10.9, 12.0],
    [0.7, 1.9, 5.3, 12.2, 12.8],
    [0.0, 0.0, 5.8, 13.2, 20.2],
    [0.0, 0.0, 0.0, 2.0, 6.0],
    [2.5, 2.2, 2.7, 2.7, 9.9]
])

bins = ["Q1", "Q2", "Q3", "Q4", "Q5"]

plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
fig, axes = plt.subplots(1, 3, figsize=(16, 6), sharey=True, dpi=300)

cmap = sns.color_palette("YlOrRd", as_cmap=True)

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

# Panel C (Our biomedical result)
im = sns.heatmap(bio_data, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=True,
            xticklabels=bins, yticklabels=False, linewidths=0.5, linecolor='white', ax=axes[2],
            cbar_kws={'label': 'Mean share of sentences (%)'})
axes[2].set_title("(c) Biomedical & Life Sciences (N=50)\n[Our CiteMine Flash-Lite Analysis]", fontsize=11, fontweight='bold', pad=10)
axes[2].set_xlabel("Introduction region (equal sentence counts)", fontsize=9, labelpad=6)

plt.tight_layout()
plt.savefig(OUTPUT_IMAGE, bbox_inches='tight')
plt.close()
print("Saved tri-panel heatmap to", OUTPUT_IMAGE)
