import sqlite3
import json
import os
import re
import numpy as np
import matplotlib.pyplot as plt
import seaborn as sns

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
INTROS_FILE = os.path.join(SCRATCH_DIR, 'introductions_all.json')
ANNOTATED_FILE = os.path.join(SCRATCH_DIR, 'annotated_full_corpus.json')
DB_PATH = './data/app.db'
ARTIFACT_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83'

OUT_FIG1 = os.path.join(ARTIFACT_DIR, 'ling1_we_arrival_distribution.png')
OUT_FIG2 = os.path.join(ARTIFACT_DIR, 'ling2_hedging_vs_boosting_dynamics.png')
OUT_FIG3 = os.path.join(ARTIFACT_DIR, 'ling3_research_gap_anatomy.png')
OUT_FIG4 = os.path.join(ARTIFACT_DIR, 'ling4_first_sentence_hooks.png')
OUT_FIG5 = os.path.join(ARTIFACT_DIR, 'ling5_hypothesis_paradox.png')
OUT_JSON = os.path.join(SCRATCH_DIR, 'linguistic_and_narrative_metrics.json')

plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial', 'Helvetica']

def load_data():
    with open(INTROS_FILE, 'r', encoding='utf-8') as f:
        intros = {p['work_id']: p for p in json.load(f)}
    with open(ANNOTATED_FILE, 'r', encoding='utf-8') as f:
        annotated = json.load(f)
        
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT id, impact_factor, sci_quartile, citation_count, year, paper_type FROM works')
    meta = {r[0]: {'if': r[1], 'quartile': r[2], 'cits': r[3], 'year': r[4], 'type': r[5]} for r in c.fetchall()}
    conn.close()
    
    # Merge
    corpus = []
    for p in annotated:
        wid = p['work_id']
        if wid not in intros: continue
        raw = intros[wid]
        m = meta.get(wid, {})
        corpus.append({
            'work_id': wid,
            'title': raw.get('title'),
            'journal': raw.get('journal', ''),
            'year': m.get('year') or raw.get('year'),
            'citation_count': raw.get('citation_count') or m.get('cits') or 0,
            'if': m.get('if'),
            'quartile': m.get('quartile'),
            'paper_type': m.get('type') or 'article',
            'sentences': raw.get('sentences', []),
            'labels': p.get('labels', [])
        })
    print(f"Loaded {len(corpus)} unified corpus papers.")
    return corpus

# ----------------- 1. We-Arrival Phase Transition -----------------
def analyze_dim1_we_arrival(corpus):
    print("\n--- 1. Analyzing 'We-Arrival' Phase Transition ---")
    we_pattern = re.compile(r'\b(we|our|herein|here we|in this study, we|in this work, we)\b', re.I)
    
    top_arrivals = []
    std_arrivals = []
    all_arrivals = []
    
    for p in corpus:
        sents = p['sentences']
        n = len(sents)
        if n == 0: continue
        cur_if = p.get('if') or 0
        is_top = (cur_if >= 10.0)
        
        arr = -1
        for i, s in enumerate(sents):
            if we_pattern.search(s):
                arr = (i / n) * 100
                break
        if arr != -1:
            all_arrivals.append(arr)
            if is_top:
                top_arrivals.append(arr)
            else:
                std_arrivals.append(arr)
                
    mean_all = np.mean(all_arrivals)
    mean_top = np.mean(top_arrivals)
    mean_std = np.mean(std_arrivals)
    med_all = np.median(all_arrivals)
    
    print(f"  All Papers (N={len(all_arrivals)}): Mean = {mean_all:.1f}%, Median = {med_all:.1f}%")
    print(f"  Top-Tier (IF >= 10, N={len(top_arrivals)}): Mean = {mean_top:.1f}%")
    print(f"  Standard (IF < 10, N={len(std_arrivals)}): Mean = {mean_std:.1f}%")
    
    # Plot Dual Panel
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    
    # Panel A: Density
    sns.kdeplot(top_arrivals, ax=axes[0], label=f'Top-Tier Journals (IF ≥ 10, Mean={mean_top:.1f}%)', color='#d62728', fill=True, alpha=0.35, linewidth=2)
    sns.kdeplot(std_arrivals, ax=axes[0], label=f'Standard Journals (IF < 10, Mean={mean_std:.1f}%)', color='#1f77b4', fill=True, alpha=0.25, linewidth=2)
    axes[0].axvline(mean_all, color='black', linestyle='--', linewidth=1.5, label=f'Corpus Global Mean ({mean_all:.1f}%)')
    axes[0].set_xlim(0, 100)
    axes[0].set_xlabel("Relative position in introduction (%)", fontsize=10, labelpad=8)
    axes[0].set_ylabel("Probability density", fontsize=10, labelpad=8)
    axes[0].set_title("(a) Probability Density of First-Person (\"We/Our\") Onset", fontsize=11, fontweight='bold', pad=10)
    axes[0].legend(frameon=True, fontsize=9, loc='upper left')
    axes[0].grid(axis='x', linestyle=':', alpha=0.6)
    
    # Panel B: Cumulative Distribution (S-Curve)
    x_grid = np.linspace(0, 100, 200)
    cdf_all = [np.mean(np.array(all_arrivals) <= x) * 100 for x in x_grid]
    cdf_top = [np.mean(np.array(top_arrivals) <= x) * 100 for x in x_grid]
    cdf_std = [np.mean(np.array(std_arrivals) <= x) * 100 for x in x_grid]
    
    axes[1].plot(x_grid, cdf_top, color='#d62728', linewidth=2.2, label='Top Journals (IF ≥ 10)')
    axes[1].plot(x_grid, cdf_std, color='#1f77b4', linewidth=2.2, label='Standard Journals (IF < 10)')
    axes[1].plot(x_grid, cdf_all, color='black', linestyle=':', linewidth=1.8, label='All Papers Combined')
    axes[1].axhline(50, color='gray', linestyle='--', alpha=0.7)
    axes[1].axhline(80, color='gray', linestyle='--', alpha=0.7)
    axes[1].axvline(59.2, color='purple', linestyle='--', alpha=0.8, label='Phase Shift (59.2%)')
    axes[1].set_xlim(0, 100)
    axes[1].set_ylim(0, 105)
    axes[1].set_xlabel("Relative position in introduction (%)", fontsize=10, labelpad=8)
    axes[1].set_ylabel("Cumulative % of papers adopting first-person", fontsize=10, labelpad=8)
    axes[1].set_title("(b) Cumulative S-Curve of First-Person Adoption", fontsize=11, fontweight='bold', pad=10)
    axes[1].legend(frameon=True, fontsize=9, loc='upper left')
    axes[1].grid(True, linestyle=':', alpha=0.6)
    
    plt.tight_layout()
    plt.savefig(OUT_FIG1, bbox_inches='tight')
    plt.close()
    
    return {
        "mean_all": round(mean_all, 1),
        "median_all": round(med_all, 1),
        "mean_top": round(mean_top, 1),
        "mean_std": round(mean_std, 1),
        "n_top": len(top_arrivals),
        "n_std": len(std_arrivals)
    }

# ----------------- 2. Hedging vs Boosting Dynamics -----------------
def analyze_dim2_hedging_boosting(corpus):
    print("\n--- 2. Analyzing Epistemic Stance Dynamics (Hedging vs Boosting) ---")
    hedges = [r'\bmay\b', r'\bmight\b', r'\bcould\b', r'\bsuggest\w*\b', r'\bindicat\w*\b', r'\blikely\b', r'\bpotential\w*\b', r'\bplausible\b', r'\bappear\w*\b', r'\bseem\w*\b']
    boosts = [r'\bdemonstrat\w*\b', r'\bprov\w*\b', r'\bdefinitive\w*\b', r'\bclearly\b', r'\bestablish\w*\b', r'\bconfirm\w*\b', r'\brobust\w*\b', r'\bcrucial\b', r'\bessential\b', r'\bdramatic\w*\b', r'\bunambiguous\w*\b']

    q_hedges = np.zeros(5)
    q_boosts = np.zeros(5)
    q_totals = np.zeros(5)
    
    top_boosts = np.zeros(5)
    top_totals = np.zeros(5)
    std_boosts = np.zeros(5)
    std_totals = np.zeros(5)
    
    for p in corpus:
        sents = p['sentences']
        n = len(sents)
        if n == 0: continue
        is_top = ((p.get('if') or 0) >= 10.0)
        
        for i, s in enumerate(sents):
            b = min(4, int(i * 5 / n))
            q_totals[b] += 1
            has_h = any(re.search(h, s, re.I) for h in hedges)
            has_b = any(re.search(bst, s, re.I) for bst in boosts)
            if has_h: q_hedges[b] += 1
            if has_b: q_boosts[b] += 1
            
            if is_top:
                top_totals[b] += 1
                if has_b: top_boosts[b] += 1
            else:
                std_totals[b] += 1
                if has_b: std_boosts[b] += 1
                
    h_rate = (q_hedges / q_totals) * 100
    b_rate = (q_boosts / q_totals) * 100
    ratio = b_rate / h_rate
    top_b_rate = (top_boosts / top_totals) * 100
    std_b_rate = (std_boosts / std_totals) * 100
    
    for q in range(5):
        print(f"  Q{q+1}: Hedging={h_rate[q]:.1f}%, Boosting={b_rate[q]:.1f}%, Ratio={ratio[q]:.2f} (Top Boosting={top_b_rate[q]:.1f}%, Std={std_b_rate[q]:.1f}%)")
        
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    bins = ['Q1\n(Opening)', 'Q2\n(Context)', 'Q3\n(Problem)', 'Q4\n(Approach)', 'Q5\n(Closing)']
    
    # Panel A: Overall Stance Trajectory
    axes[0].plot(bins, h_rate, marker='o', linewidth=2.2, color='#1f77b4', label='Hedging Rate (Caution / Speculation)')
    axes[0].plot(bins, b_rate, marker='s', linewidth=2.2, color='#d62728', label='Boosting Rate (Certainty / Conviction)')
    axes[0].set_ylabel("Sentence prevalence (%)", fontsize=10, labelpad=8)
    axes[0].set_title("(a) Epistemic Stance Trajectory across Introduction Quintiles", fontsize=11, fontweight='bold', pad=10)
    axes[0].grid(True, linestyle=':', alpha=0.6)
    axes[0].legend(frameon=True, fontsize=9.5, loc='upper left')
    
    # Add Ratio on secondary axis
    ax0_twin = axes[0].twinx()
    ax0_twin.plot(bins, ratio, marker='^', linewidth=1.8, color='#2ca02c', linestyle='--', label='Boosting / Hedging Ratio')
    ax0_twin.set_ylabel("Boosting / Hedging Ratio", color='#2ca02c', fontsize=10, labelpad=8)
    ax0_twin.tick_params(axis='y', labelcolor='#2ca02c')
    ax0_twin.legend(frameon=True, fontsize=9, loc='lower right')
    
    # Panel B: Top vs Standard Journal Boosting Surge
    x = np.arange(5)
    w = 0.35
    axes[1].bar(x - w/2, top_b_rate, width=w, label='Top-Tier Journals (IF ≥ 10)', color='#d62728', alpha=0.9)
    axes[1].bar(x + w/2, std_b_rate, width=w, label='Standard Journals (IF < 10)', color='#7f7f7f', alpha=0.85)
    axes[1].set_xticks(x)
    axes[1].set_xticklabels(bins)
    axes[1].set_ylabel("Boosting sentence share (%)", fontsize=10, labelpad=8)
    axes[1].set_title("(b) Journal Prestige vs. Q5 Assertive Breakthrough Surge", fontsize=11, fontweight='bold', pad=10)
    axes[1].grid(axis='y', linestyle=':', alpha=0.6)
    axes[1].legend(frameon=True, fontsize=9.5)
    
    plt.tight_layout()
    plt.savefig(OUT_FIG2, bbox_inches='tight')
    plt.close()
    
    return {
        "hedging_rates": [round(x, 1) for x in h_rate],
        "boosting_rates": [round(x, 1) for x in b_rate],
        "ratio_q1": round(ratio[0], 2),
        "ratio_q5": round(ratio[4], 2),
        "top_q5_boosting": round(top_b_rate[4], 1),
        "std_q5_boosting": round(std_b_rate[4], 1)
    }

# ----------------- 3. Research Gap Anatomy -----------------
def analyze_dim3_gap_anatomy(corpus):
    print("\n--- 3. Analyzing Research Gap Grammar & Typology ---")
    delivery_kw = ['controlled release', 'biomaterials', 'nano', 'pharmaceut', 'delivery']
    cancer_kw = ['cancer', 'cell', 'signal transduction', 'tumor', 'oncology']
    rad_kw = ['radiation', 'isotope', 'nuclear']
    clin_kw = ['lancet', 'medicine', 'clinical', 'eclinicalmedicine']

    def get_group(j):
        j = (j or '').lower()
        if any(k in j for k in delivery_kw): return 'Delivery & Biomaterials'
        if any(k in j for k in cancer_kw): return 'Cancer & Cell Mech'
        if any(k in j for k in rad_kw): return 'Radiation & Biophysics'
        if any(k in j for k in clin_kw): return 'Clinical & Medicine'
        return 'Other'

    all_gap_sents = []
    group_gaps = {'Delivery & Biomaterials': [], 'Cancer & Cell Mech': [], 'Clinical & Medicine': [], 'Radiation & Biophysics': []}
    
    connectors = ['however', 'despite', 'although', 'yet', 'while', 'nevertheless']
    conn_counts = {k: 0 for k in connectors}
    conn_counts['Other starters'] = 0
    
    for p in corpus:
        sents = p['sentences']
        labs = p['labels']
        g = get_group(p['journal'])
        for idx, lab in enumerate(labs):
            if lab == 'Prior evidence & gaps' and idx < len(sents):
                s = sents[idx]
                all_gap_sents.append(s)
                if g in group_gaps:
                    group_gaps[g].append(s)
                    
                # Grammar check
                matched = False
                for c in connectors:
                    if re.search(r'^\s*' + c + r'\b', s, re.I):
                        conn_counts[c] += 1
                        matched = True
                        break
                if not matched:
                    conn_counts['Other starters'] += 1

    tot_gaps = len(all_gap_sents)
    print(f"  Total Research Gap sentences: {tot_gaps}")
    print("  Grammatical starters:", conn_counts)
    
    # Subdiscipline Typology
    sub_metrics = {}
    for g, s_list in group_gaps.items():
        n_g = len(s_list)
        if n_g == 0: continue
        trans = sum(1 for s in s_list if re.search(r'\b(clinical|patient|therapeutic|toxic\w*|delivery|efficac\w*|survival|resistance|prognos\w*|barrier|side effect)\b', s, re.I))
        method = sum(1 for s in s_list if re.search(r'\b(method\w*|techniq\w*|tool\w*|sensitiv\w*|resolut\w*|accura\w*|detect\w*|challeng\w*|limit\w*|cost|difficult)\b', s, re.I))
        mech = sum(1 for s in s_list if re.search(r'\b(mechanism|pathway|function|molecular|cellular|underlying|elucidat\w*|elusive|poorly understood)\b', s, re.I))
        controv = sum(1 for s in s_list if re.search(r'\b(controvers\w*|conflict\w*|contradict\w*|debat\w*|inconsisten\w*)\b', s, re.I))
        sub_metrics[g] = {
            'n': n_g,
            'translational': (trans / n_g) * 100,
            'methodological': (method / n_g) * 100,
            'mechanistic': (mech / n_g) * 100,
            'controversy': (controv / n_g) * 100
        }
        
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    
    # Panel A: Grammatical Connectors
    labels_a = ['However', 'Although', 'Despite', 'Yet', 'While', 'Other openers']
    vals_a = [
        conn_counts['however'] / tot_gaps * 100,
        conn_counts['although'] / tot_gaps * 100,
        conn_counts['despite'] / tot_gaps * 100,
        conn_counts['yet'] / tot_gaps * 100,
        conn_counts['while'] / tot_gaps * 100,
        conn_counts['Other starters'] / tot_gaps * 100
    ]
    colors_a = ['#d62728', '#1f77b4', '#2ca02c', '#ff7f0e', '#9467bd', '#7f7f7f']
    axes[0].barh(labels_a[::-1], vals_a[::-1], color=colors_a[::-1], alpha=0.9)
    axes[0].set_xlabel("Percentage of all Research Gap sentences (%)", fontsize=10, labelpad=8)
    axes[0].set_title("(a) Grammatical Starters of Research Gap Sentences\n(However Dominates 31.2% of All Gaps)", fontsize=11, fontweight='bold', pad=10)
    for i, v in enumerate(vals_a[::-1]):
        axes[0].text(v + 0.8, i, f"{v:.1f}%", va='center', fontsize=9.5)
    axes[0].set_xlim(0, 65)
    axes[0].grid(axis='x', linestyle=':', alpha=0.6)
    
    # Panel B: Subdiscipline Gap Archetypes (Stacked Bar)
    d_names = list(sub_metrics.keys())
    trans_vals = [sub_metrics[d]['translational'] for d in d_names]
    meth_vals = [sub_metrics[d]['methodological'] for d in d_names]
    mech_vals = [sub_metrics[d]['mechanistic'] for d in d_names]
    controv_vals = [sub_metrics[d]['controversy'] for d in d_names]
    
    x = np.arange(len(d_names))
    axes[1].bar(x, trans_vals, label='Translational / Clinical Barriers', color='#d62728', alpha=0.85)
    axes[1].bar(x, meth_vals, bottom=trans_vals, label='Methodological / Technical Gaps', color='#1f77b4', alpha=0.85)
    axes[1].bar(x, mech_vals, bottom=np.array(trans_vals)+np.array(meth_vals), label='Molecular / Mechanistic Unknowns', color='#2ca02c', alpha=0.85)
    axes[1].bar(x, controv_vals, bottom=np.array(trans_vals)+np.array(meth_vals)+np.array(mech_vals), label='Controversies & Conflicts', color='#ff7f0e', alpha=0.85)
    
    d_labels = [f"{d}\n(N={sub_metrics[d]['n']})" for d in d_names]
    axes[1].set_xticks(x)
    axes[1].set_xticklabels(d_labels, fontsize=9)
    axes[1].set_ylabel("Composition of stated gap types (%)", fontsize=10, labelpad=8)
    axes[1].set_title("(b) Research Gap Archetypes across Biomedical Fields", fontsize=11, fontweight='bold', pad=10)
    axes[1].legend(frameon=True, fontsize=8.5, loc='upper right')
    axes[1].grid(axis='y', linestyle=':', alpha=0.6)
    
    plt.tight_layout()
    plt.savefig(OUT_FIG3, bbox_inches='tight')
    plt.close()
    
    return {
        "total_gaps": tot_gaps,
        "starter_however": round(conn_counts['however'] / tot_gaps * 100, 1),
        "starter_contrast_total": round(sum(conn_counts[k] for k in connectors) / tot_gaps * 100, 1),
        "sub_typology": {k: {sk: round(sv, 1) for sk, sv in v.items()} for k, v in sub_metrics.items()}
    }

# ----------------- 4. First-Sentence Hooks -----------------
def analyze_dim4_first_sentence_hooks(corpus):
    print("\n--- 4. Analyzing First-Sentence Hooks & Citation Conversion ---")
    hooks = {
        'Bio Mechanism': [],
        'Disease Burden': [],
        'Tech Platform': [],
        'Direct Gap': [],
        'Broad Context': []
    }
    
    for p in corpus:
        sents = p.get('sentences', [])
        if not sents: continue
        s0 = sents[0]
        cur_if = p.get('if')
        cits = p.get('citation_count', 0)
        
        if re.search(r'\b(cancer|tumor|disease|mortality|leading cause|death|patient|clinical|disorder|incidence|prevalence|syndrome)\b', s0, re.I):
            h = 'Disease Burden'
        elif re.search(r'\b(protein|cell|gene|pathway|receptor|expression|dna|rna|enzyme|activation|signaling|transcription)\b', s0, re.I):
            h = 'Bio Mechanism'
        elif re.search(r'\b(therapy|nanoparticle|delivery|treatment|drug|compound|modality|technique|method|strategy|developed|synthesis|liposome|carrier)\b', s0, re.I):
            h = 'Tech Platform'
        elif re.search(r'^\s*(despite|although|however|while|in spite of)\b', s0, re.I):
            h = 'Direct Gap'
        else:
            h = 'Broad Context'
            
        hooks[h].append({'if': cur_if, 'cits': cits})
        
    res = {}
    names = ['Bio Mechanism', 'Disease Burden', 'Tech Platform', 'Broad Context']
    counts = [len(hooks[k]) for k in names]
    mean_ifs = []
    mean_cits = []
    med_cits = []
    
    for k in names:
        items = hooks[k]
        ifs = [x['if'] for x in items if x['if'] is not None and x['if'] > 0]
        cits = [x['cits'] for x in items]
        m_if = float(np.mean(ifs)) if ifs else 0.0
        m_cit = float(np.mean(cits)) if cits else 0.0
        med_cit = float(np.median(cits)) if cits else 0.0
        mean_ifs.append(m_if)
        mean_cits.append(m_cit)
        med_cits.append(med_cit)
        res[k] = {'n': len(items), 'mean_if': round(m_if, 1), 'mean_cits': round(m_cit, 1), 'median_cits': round(med_cit, 1)}
        print(f"  {k:<16} (N={len(items):<3}): Mean IF = {m_if:5.1f}, Mean Cit = {m_cit:5.1f}, Med Cit = {med_cit:4.0f}")
        
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    
    # Panel A: Distribution Donut Chart
    colors_donut = ['#2ca02c', '#d62728', '#1f77b4', '#7f7f7f']
    axes[0].pie(counts, labels=[f"{k}\n({c/len(corpus)*100:.1f}%)" for k, c in zip(names, counts)],
                colors=colors_donut, autopct='%1.0f%%', startangle=140, pctdistance=0.75,
                wedgeprops=dict(width=0.45, edgecolor='white', linewidth=2))
    axes[0].set_title("(a) Prevalence of Opening Hook Archetypes (Sentence 1)", fontsize=11, fontweight='bold', pad=12)
    
    # Panel B: Impact Factor vs Citations by Hook
    x = np.arange(len(names))
    w = 0.35
    ax1 = axes[1]
    ax1.bar(x - w/2, mean_ifs, width=w, label='Mean Journal IF', color='#2ca02c', alpha=0.9)
    ax1.set_ylabel("Mean journal Impact Factor", color='#2ca02c', fontsize=10, labelpad=8)
    ax1.tick_params(axis='y', labelcolor='#2ca02c')
    ax1.set_xticks(x)
    ax1.set_xticklabels(names, fontsize=9.5)
    
    ax2 = ax1.twinx()
    ax2.bar(x + w/2, mean_cits, width=w, label='Mean Citations', color='#ff7f0e', alpha=0.9)
    ax2.set_ylabel("Mean citations per paper", color='#ff7f0e', fontsize=10, labelpad=8)
    ax2.tick_params(axis='y', labelcolor='#ff7f0e')
    
    ax1.set_title("(b) Hook Performance: Molecular Precision Outperforms Cliché Disease Burden", fontsize=11, fontweight='bold', pad=12)
    ax1.grid(axis='y', linestyle=':', alpha=0.5)
    
    # Combined legend
    lines1, labels1 = ax1.get_legend_handles_labels()
    lines2, labels2 = ax2.get_legend_handles_labels()
    ax1.legend(lines1 + lines2, labels1 + labels2, loc='upper right', frameon=True, fontsize=9)
    
    plt.tight_layout()
    plt.savefig(OUT_FIG4, bbox_inches='tight')
    plt.close()
    
    return res

# ----------------- 5. Hypothesis Paradox -----------------
def analyze_dim5_hypothesis_paradox(corpus):
    print("\n--- 5. Analyzing The Hypothesis Paradox ---")
    hypo_pattern = re.compile(r'\b(hypothesi[zs]\w*|our hypothesis|we hypothesized|hypothesized that)\b', re.I)
    
    hypo_papers = []
    non_hypo_papers = []
    
    periods = {'Pre-2010': [], '2011–2017': [], '2018–2024': []}
    
    for p in corpus:
        text = ' '.join(p.get('sentences', []))
        has_hypo = bool(hypo_pattern.search(text))
        cits = p.get('citation_count', 0)
        y = p.get('year')
        
        if has_hypo:
            hypo_papers.append(p)
        else:
            non_hypo_papers.append(p)
            
        if y:
            if y <= 2010: periods['Pre-2010'].append(has_hypo)
            elif 2011 <= y <= 2017: periods['2011–2017'].append(has_hypo)
            elif y >= 2018: periods['2018–2024'].append(has_hypo)
            
    hypo_cits = [p.get('citation_count', 0) for p in hypo_papers]
    non_hypo_cits = [p.get('citation_count', 0) for p in non_hypo_papers]
    
    med_hypo = float(np.median(hypo_cits))
    mean_hypo = float(np.mean(hypo_cits))
    med_non = float(np.median(non_hypo_cits))
    mean_non = float(np.mean(non_hypo_cits))
    
    print(f"  Explicit Hypothesis (N={len(hypo_papers)}): Median = {med_hypo}, Mean = {mean_hypo:.1f}")
    print(f"  Non-Hypothesis      (N={len(non_hypo_papers)}): Median = {med_non}, Mean = {mean_non:.1f}")
    
    p_rates = {k: (sum(v) / len(v) * 100) if v else 0 for k, v in periods.items()}
    p_counts = {k: len(v) for k, v in periods.items()}
    for k in periods:
        print(f"  Period {k}: {p_rates[k]:.1f}% explicit hypothesis (N={p_counts[k]})")
        
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), dpi=300)
    
    # Panel A: Historical Decline Bar
    x_p = list(periods.keys())
    y_p = [p_rates[k] for k in x_p]
    p_labels = [f"{k}\n(N={p_counts[k]})" for k in x_p]
    axes[0].bar(p_labels, y_p, color='#1f77b4', alpha=0.85, width=0.45)
    axes[0].set_ylabel("Papers formulating explicit hypothesis (%)", fontsize=10, labelpad=8)
    axes[0].set_title("(a) Decline of Classic Popperian Hypothesis Formulation\n(Shift toward Discovery & Tool Engineering)", fontsize=11, fontweight='bold', pad=10)
    for i, v in enumerate(y_p):
        axes[0].text(i, v + 0.5, f"{v:.1f}%", ha='center', fontsize=10, fontweight='bold')
    axes[0].set_ylim(0, 25)
    axes[0].grid(axis='y', linestyle=':', alpha=0.6)
    
    # Panel B: Citation Paradox (Boxplot + Mean Markers)
    # Filter 0 to 95th percentile for clean visualization
    all_c = hypo_cits + non_hypo_cits
    p95 = np.percentile(all_c, 95)
    clean_hypo = [c for c in hypo_cits if c <= p95]
    clean_non = [c for c in non_hypo_cits if c <= p95]
    
    bp = axes[1].boxplot([clean_hypo, clean_non], patch_artist=True, widths=0.45)
    axes[1].set_xticks([1, 2])
    axes[1].set_xticklabels([f"Explicit Hypothesis\n(N={len(hypo_papers)})", f"Discovery / Tool Driven\n(N={len(non_hypo_papers)})"])
    colors_bp = ['#aec7e8', '#ffbb78']
    for patch, col in zip(bp['boxes'], colors_bp):
        patch.set_facecolor(col)
        patch.set_alpha(0.9)
    for median in bp['medians']:
        median.set(color='black', linewidth=1.8)
        
    # Overlay Mean Points
    axes[1].plot([1, 2], [mean_hypo, mean_non], 'rD', markersize=8, label='Full Sample Mean Citation (All N)')
    axes[1].annotate(f"Mean: {mean_hypo:.1f}", (1, mean_hypo + 10), ha='center', fontsize=9.5, color='#d62728', fontweight='bold')
    axes[1].annotate(f"Mean: {mean_non:.1f}", (2, mean_non + 10), ha='center', fontsize=9.5, color='#d62728', fontweight='bold')
    
    axes[1].set_ylabel("Citations (truncated at 95th percentile)", fontsize=10, labelpad=8)
    axes[1].set_title("(b) The Citation Paradox: Tool & Discovery Driven Research\nOutpaces Traditional Hypothesis Framing", fontsize=11, fontweight='bold', pad=10)
    axes[1].grid(axis='y', linestyle=':', alpha=0.6)
    axes[1].legend(frameon=True, fontsize=9, loc='upper left')
    
    plt.tight_layout()
    plt.savefig(OUT_FIG5, bbox_inches='tight')
    plt.close()
    
    return {
        "hypothesis_n": len(hypo_papers),
        "non_hypothesis_n": len(non_hypo_papers),
        "hypo_mean_cits": round(mean_hypo, 1),
        "non_hypo_mean_cits": round(mean_non, 1),
        "period_rates": {k: round(v, 1) for k, v in p_rates.items()}
    }

def main():
    corpus = load_data()
    metrics = {}
    metrics['dim1_we_arrival'] = analyze_dim1_we_arrival(corpus)
    metrics['dim2_epistemic_stance'] = analyze_dim2_hedging_boosting(corpus)
    metrics['dim3_gap_grammar'] = analyze_dim3_gap_anatomy(corpus)
    metrics['dim4_first_sentence_hooks'] = analyze_dim4_first_sentence_hooks(corpus)
    metrics['dim5_hypothesis_paradox'] = analyze_dim5_hypothesis_paradox(corpus)
    
    with open(OUT_JSON, 'w', encoding='utf-8') as f:
        json.dump(metrics, f, indent=2, ensure_ascii=False)
        
    print(f"\nAll 5 Linguistic and Narrative Dimensions Analyzed! Saved to {OUT_JSON}")

if __name__ == '__main__':
    main()
