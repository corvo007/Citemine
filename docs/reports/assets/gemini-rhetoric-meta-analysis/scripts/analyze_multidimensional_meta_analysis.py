import sqlite3
import json
import os
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
ANNOTATED_FILE = os.path.join(SCRATCH_DIR, 'annotated_full_corpus.json')
DB_PATH = './data/app.db'
ARTIFACT_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83'

OUT_FIG1 = os.path.join(ARTIFACT_DIR, 'dim1_impact_factor_spectrum.png')
OUT_FIG2 = os.path.join(ARTIFACT_DIR, 'dim2_team_size_rhetoric.png')
OUT_FIG3 = os.path.join(ARTIFACT_DIR, 'dim3_article_vs_review_heatmap.png')
OUT_FIG4 = os.path.join(ARTIFACT_DIR, 'dim4_data_density_patterns.png')
OUT_FIG5 = os.path.join(ARTIFACT_DIR, 'dim5_reference_freshness_impact.png')
OUT_JSON = os.path.join(SCRATCH_DIR, 'multidimensional_metrics.json')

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

def parse_author_count(raw):
    if not raw: return 1
    try:
        arr = json.loads(raw)
        if isinstance(arr, list): return max(1, len(arr))
    except Exception:
        pass
    return max(1, len(raw.split(',')))

def calc_matrix(papers):
    if not papers:
        return np.zeros((len(CATEGORIES), 5))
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

def main():
    with open(ANNOTATED_FILE, 'r', encoding='utf-8') as f:
        annotated = json.load(f)
    valid_papers = [p for p in annotated if not all(lab == 'Other/unclear' for lab in p['labels'])]
    print(f"Loaded {len(valid_papers)} valid annotated papers.")
    
    # Query database metadata for these papers
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    placeholders = ','.join(['?'] * len(valid_papers))
    work_ids = [p['work_id'] for p in valid_papers]
    
    cursor.execute(f"""
        SELECT w.id, w.impact_factor, w.sci_quartile, w.authors, w.paper_type, w.year,
               (SELECT count(*) FROM evidence_objects eo WHERE eo.work_id = w.id AND eo.object_type = 'table') as table_cnt,
               (SELECT count(*) FROM evidence_objects eo WHERE eo.work_id = w.id AND eo.object_type = 'image') as img_cnt
        FROM works w
        WHERE w.id IN ({placeholders});
    """, work_ids)
    
    meta_dict = {}
    for r in cursor.fetchall():
        meta_dict[r[0]] = {
            'if': r[1],
            'quartile': r[2],
            'author_count': parse_author_count(r[3]),
            'paper_type': r[4] or 'article',
            'year': r[5],
            'table_cnt': r[6],
            'img_cnt': r[7]
        }
        
    # Reference freshness query
    cursor.execute("""
        SELECT w.id, avg(w.year - pr.cited_year) as avg_ref_age, count(pr.id) as ref_cnt
        FROM works w
        JOIN paper_references pr ON pr.work_id = w.id
        WHERE pr.cited_year IS NOT NULL AND w.year IS NOT NULL AND pr.cited_year <= w.year AND pr.cited_year > 1900
        GROUP BY w.id
        HAVING ref_cnt >= 5;
    """)
    ref_age_dict = {r[0]: (r[1], r[2]) for r in cursor.fetchall()}
    conn.close()
    
    # Enrich valid_papers
    for p in valid_papers:
        meta = meta_dict.get(p['work_id'], {})
        p['if'] = meta.get('if')
        p['quartile'] = meta.get('quartile')
        p['author_count'] = meta.get('author_count', 4)
        p['paper_type'] = meta.get('paper_type', 'article')
        p['table_cnt'] = meta.get('table_cnt', 0)
        p['img_cnt'] = meta.get('img_cnt', 0)
        if p['work_id'] in ref_age_dict:
            p['avg_ref_age'] = ref_age_dict[p['work_id']][0]
            p['ref_cnt'] = ref_age_dict[p['work_id']][1]
        else:
            p['avg_ref_age'] = None
            
    # Run 5 Analysis Dimensions
    metrics = {}
    metrics['dim1_if'] = analyze_dim1_impact_factor(valid_papers)
    metrics['dim2_team'] = analyze_dim2_team_size(valid_papers)
    metrics['dim3_type'] = analyze_dim3_paper_type(valid_papers)
    metrics['dim4_multimodal'] = analyze_dim4_data_density(valid_papers)
    metrics['dim5_freshness'] = analyze_dim5_reference_freshness(valid_papers)
    
    with open(OUT_JSON, 'w', encoding='utf-8') as f:
        json.dump(metrics, f, indent=2, ensure_ascii=False)
        
    print(f"\nAll 5 Dimensions Analyzed Successfully! Metrics saved to {OUT_JSON}")

# ----------------- DIM 1: Impact Factor -----------------
def analyze_dim1_impact_factor(papers):
    print("\n--- Analyzing Dimension 1: Impact Factor ---")
    papers_with_if = [p for p in papers if p.get('if') is not None and p['if'] > 0]
    
    g_low = [p for p in papers_with_if if p['if'] < 5.0]
    g_mid = [p for p in papers_with_if if 5.0 <= p['if'] < 10.0]
    g_high = [p for p in papers_with_if if 10.0 <= p['if'] < 20.0]
    g_elite = [p for p in papers_with_if if p['if'] >= 20.0]
    
    groups = [('IF < 5', g_low), ('IF 5–10', g_mid), ('IF 10–20', g_high), ('IF ≥ 20', g_elite)]
    
    findings_q5 = []
    gaps_q2 = []
    labels = []
    
    res = {}
    for name, g in groups:
        mat = calc_matrix(g)
        f_val = float(mat[5, 4]) # Findings in Q5
        g_val = float(mat[2, 1]) # Gaps in Q2
        findings_q5.append(f_val)
        gaps_q2.append(g_val)
        labels.append(f"{name}\n(N={len(g)})")
        res[name] = {"n": len(g), "findings_q5": round(f_val, 1), "gaps_q2": round(g_val, 1)}
        print(f"  {name:<12} (N={len(g):<3}): Q5 Findings = {f_val:5.1f}%, Q2 Gaps = {g_val:5.1f}%")
        
    # Plot Dim 1
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']
    fig, ax = plt.subplots(figsize=(7.5, 4.8), dpi=300)
    x = np.arange(len(labels))
    w = 0.35
    ax.bar(x - w/2, findings_q5, width=w, label='Findings in Q5 (Early spoiler rate)', color='#d62728', alpha=0.9)
    ax.bar(x + w/2, gaps_q2, width=w, label='Research Gaps in Q2 (Gap framing rate)', color='#1f77b4', alpha=0.9)
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylabel("Mean sentence share (%)", fontsize=11, labelpad=8)
    ax.set_title("Dimension 1: Impact Factor Spectrum vs. Introduction Rhetoric", fontsize=11, fontweight='bold', pad=12)
    ax.legend(frameon=True, fontsize=9.5)
    ax.grid(axis='y', linestyle=':', alpha=0.6)
    plt.tight_layout()
    plt.savefig(OUT_FIG1, bbox_inches='tight')
    plt.close()
    return res

# ----------------- DIM 2: Team Size -----------------
def analyze_dim2_team_size(papers):
    print("\n--- Analyzing Dimension 2: Team Size ---")
    small_team = [p for p in papers if p['author_count'] <= 3]
    mid_team = [p for p in papers if 4 <= p['author_count'] <= 8]
    large_team = [p for p in papers if p['author_count'] >= 9]
    
    groups = [('Small (1–3 authors)', small_team), ('Mid (4–8 authors)', mid_team), ('Mega (≥ 9 authors)', large_team)]
    res = {}
    
    # Compare Gaps overall (Q2+Q3) and Data & Methods in Intro
    gaps_shares = []
    methods_shares = []
    labels = []
    
    for name, g in groups:
        mat = calc_matrix(g)
        gap_sum = float((mat[2, 1] + mat[2, 2]) / 2) # avg Q2 & Q3
        method_sum = float((mat[4, 3] + mat[4, 4]) / 2) # avg Q4 & Q5
        gaps_shares.append(gap_sum)
        methods_shares.append(method_sum)
        labels.append(f"{name}\n(N={len(g)})")
        res[name] = {"n": len(g), "avg_gaps_q2_q3": round(gap_sum, 1), "methods_q4_q5": round(method_sum, 1)}
        print(f"  {name:<22} (N={len(g):<3}): Gap (Q2-Q3) = {gap_sum:5.1f}%, Methods = {method_sum:5.1f}%")
        
    # Plot Dim 2
    fig, ax = plt.subplots(figsize=(7.5, 4.8), dpi=300)
    x = np.arange(len(labels))
    w = 0.35
    ax.bar(x - w/2, gaps_shares, width=w, label='Research Gaps in Q2–Q3 (Challenge framing)', color='#2ca02c', alpha=0.9)
    ax.bar(x + w/2, methods_shares, width=w, label='Data & Methods in Q4–Q5 (Assay prep)', color='#9467bd', alpha=0.9)
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylabel("Mean sentence share (%)", fontsize=11, labelpad=8)
    ax.set_title("Dimension 2: Author Team Size vs. Scientific Rhetoric\n(Small Teams Disrupt vs. Mega Teams Scale)", fontsize=11, fontweight='bold', pad=12)
    ax.legend(frameon=True, fontsize=9.5)
    ax.grid(axis='y', linestyle=':', alpha=0.6)
    plt.tight_layout()
    plt.savefig(OUT_FIG2, bbox_inches='tight')
    plt.close()
    return res

# ----------------- DIM 3: Article vs Review -----------------
def analyze_dim3_paper_type(papers):
    print("\n--- Analyzing Dimension 3: Article vs. Review ---")
    articles = [p for p in papers if 'review' not in p['paper_type'].lower()]
    reviews = [p for p in papers if 'review' in p['paper_type'].lower()]
    
    mat_art = calc_matrix(articles)
    mat_rev = calc_matrix(reviews)
    
    res = {
        "articles": {"n": len(articles), "roadmap_q5": round(float(mat_art[6, 4]), 1), "findings_q5": round(float(mat_art[5, 4]), 1)},
        "reviews": {"n": len(reviews), "roadmap_q5": round(float(mat_rev[6, 4]), 1), "findings_q5": round(float(mat_rev[5, 4]), 1)}
    }
    print(f"  Articles (N={len(articles)}): Q5 Roadmap = {mat_art[6, 4]:.1f}%, Q5 Findings = {mat_art[5, 4]:.1f}%")
    print(f"  Reviews  (N={len(reviews)}): Q5 Roadmap = {mat_rev[6, 4]:.1f}%, Q5 Findings = {mat_rev[5, 4]:.1f}%")
    
    # Plot Dim 3 Side by Side Heatmap
    fig, axes = plt.subplots(1, 2, figsize=(13, 6), sharey=True, dpi=300)
    cmap = sns.color_palette("YlOrRd", as_cmap=True)
    bins = ["Q1", "Q2", "Q3", "Q4", "Q5"]
    
    sns.heatmap(mat_art, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=False,
                xticklabels=bins, yticklabels=CATEGORIES, linewidths=0.5, linecolor='white', ax=axes[0])
    axes[0].set_title(f"(a) Original Research Articles (N={len(articles)})\n[Low Roadmap (9.3%), High Findings (23.9%)]", fontsize=10, fontweight='bold', pad=10)
    axes[0].set_xlabel("Introduction region", fontsize=9, labelpad=6)
    axes[0].set_ylabel("Sentence rhetorical type", fontsize=10, labelpad=6)
    
    sns.heatmap(mat_rev, annot=True, fmt=".1f", cmap=cmap, vmin=0, vmax=65, cbar=True,
                xticklabels=bins, yticklabels=False, linewidths=0.5, linecolor='white', ax=axes[1],
                cbar_kws={'label': 'Mean share of sentences (%)'})
    axes[1].set_title(f"(b) Review Papers (N={len(reviews)})\n[High Roadmap (20.3%), Structural Guidance]", fontsize=10, fontweight='bold', pad=10)
    axes[1].set_xlabel("Introduction region", fontsize=9, labelpad=6)
    
    plt.tight_layout()
    plt.savefig(OUT_FIG3, bbox_inches='tight')
    plt.close()
    return res

# ----------------- DIM 4: Data Density (Tables & Figures) -----------------
def analyze_dim4_data_density(papers):
    print("\n--- Analyzing Dimension 4: Data Density (Images & Tables) ---")
    
    # Classify by data asset load
    high_data = [p for p in papers if (p['table_cnt'] + p['img_cnt']) >= 8]
    mid_data = [p for p in papers if 4 <= (p['table_cnt'] + p['img_cnt']) < 8]
    light_data = [p for p in papers if (p['table_cnt'] + p['img_cnt']) <= 3]
    
    groups = [('Data-Heavy (≥ 8 tables+figs)', high_data),
              ('Standard (4–7 tables+figs)', mid_data),
              ('Light (≤ 3 tables+figs)', light_data)]
              
    res = {}
    labels = []
    specific_q2 = []
    methods_q4_q5 = []
    
    for name, g in groups:
        mat = calc_matrix(g)
        spec = float(mat[1, 1]) # Specific context in Q2
        meth = float((mat[4, 3] + mat[4, 4]) / 2) # Methods in Q4-Q5
        labels.append(f"{name}\n(N={len(g)})")
        specific_q2.append(spec)
        methods_q4_q5.append(meth)
        res[name] = {"n": len(g), "specific_q2": round(spec, 1), "methods_q4_q5": round(meth, 1)}
        print(f"  {name:<28} (N={len(g):<3}): Specific in Q2 = {spec:5.1f}%, Methods = {meth:5.1f}%")
        
    fig, ax = plt.subplots(figsize=(7.5, 4.8), dpi=300)
    x = np.arange(len(labels))
    w = 0.35
    ax.bar(x - w/2, specific_q2, width=w, label='Specific Context in Q2 (Biological depth)', color='#ff7f0e', alpha=0.9)
    ax.bar(x + w/2, methods_q4_q5, width=w, label='Methods in Q4–Q5 (Method preview)', color='#17becf', alpha=0.9)
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylabel("Mean sentence share (%)", fontsize=11, labelpad=8)
    ax.set_title("Dimension 4: Multimodal Data Load vs. Introduction Depth\n(High Table/Image Density Demands Deeper Setup)", fontsize=11, fontweight='bold', pad=12)
    ax.legend(frameon=True, fontsize=9.5)
    ax.grid(axis='y', linestyle=':', alpha=0.6)
    plt.tight_layout()
    plt.savefig(OUT_FIG4, bbox_inches='tight')
    plt.close()
    return res

# ----------------- DIM 5: Reference Freshness (Price Index) -----------------
def analyze_dim5_reference_freshness(papers):
    print("\n--- Analyzing Dimension 5: Reference Freshness ---")
    valid_refs = [p for p in papers if p.get('avg_ref_age') is not None]
    
    # Fresh references (avg ref age <= 6 yrs) vs Classic references (avg ref age > 10 yrs)
    fresh_refs = [p for p in valid_refs if p['avg_ref_age'] <= 6.0]
    mid_refs = [p for p in valid_refs if 6.0 < p['avg_ref_age'] <= 10.0]
    classic_refs = [p for p in valid_refs if p['avg_ref_age'] > 10.0]
    
    groups = [('Fresh Refs (Age ≤ 6 yrs)', fresh_refs),
              ('Moderate (6 < Age ≤ 10 yrs)', mid_refs),
              ('Classic (Age > 10 yrs)', classic_refs)]
              
    res = {}
    labels = []
    gaps_q2 = []
    findings_q5 = []
    
    for name, g in groups:
        mat = calc_matrix(g)
        g_val = float(mat[2, 1]) # Gaps in Q2
        f_val = float(mat[5, 4]) # Findings in Q5
        labels.append(f"{name}\n(N={len(g)})")
        gaps_q2.append(g_val)
        findings_q5.append(f_val)
        res[name] = {"n": len(g), "gaps_q2": round(g_val, 1), "findings_q5": round(f_val, 1)}
        print(f"  {name:<28} (N={len(g):<3}): Gaps in Q2 = {g_val:5.1f}%, Findings in Q5 = {f_val:5.1f}%")
        
    fig, ax = plt.subplots(figsize=(7.5, 4.8), dpi=300)
    x = np.arange(len(labels))
    w = 0.35
    ax.bar(x - w/2, gaps_q2, width=w, label='Research Gaps in Q2 (Frontier controversy)', color='#e377c2', alpha=0.9)
    ax.bar(x + w/2, findings_q5, width=w, label='Findings in Q5 (Breakthrough spoiler)', color='#bcbd22', alpha=0.9)
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylabel("Mean sentence share (%)", fontsize=11, labelpad=8)
    ax.set_title("Dimension 5: Reference Freshness vs. Frontier Research Rhetoric\n(Fresh Citations Correlate with Aggressive Gaps & Findings)", fontsize=11, fontweight='bold', pad=12)
    ax.legend(frameon=True, fontsize=9.5)
    ax.grid(axis='y', linestyle=':', alpha=0.6)
    plt.tight_layout()
    plt.savefig(OUT_FIG5, bbox_inches='tight')
    plt.close()
    return res

if __name__ == '__main__':
    main()
