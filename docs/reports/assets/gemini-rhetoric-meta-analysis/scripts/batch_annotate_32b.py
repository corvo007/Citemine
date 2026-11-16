import sqlite3
import json
import urllib.request
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
INPUT_FILE = os.path.join(SCRATCH_DIR, 'introductions_sample_300.json')
OUTPUT_FILE = os.path.join(SCRATCH_DIR, 'annotated_32b_300.json')
SPOTCHECK_FILE = os.path.join(SCRATCH_DIR, 'spotcheck_validation_32b_300.txt')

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

SYSTEM_PROMPT = """You are an expert in scientific discourse parsing and rhetorical move analysis (Swales CARS model).
Your task is to classify every sentence of an academic paper's Introduction section into exactly one of the 8 categories.

CRITICAL PRIORITY HIERARCHY (Follow strictly in order):
1. Roadmap: Outlines paper structure ("In this review, we overview...", "Section 2 describes...").
2. Objective: The specific purpose, aim, or hypothesis of THIS present study ("Here, we investigated...", "The focus of the present study was to...", "We hypothesized that...", "We sought to...").
3. Findings & significance: What the CURRENT authors discovered or concluded ("We show that...", "We found that...", "Our results demonstrate...", "These data indicate...", "Unexpectedly, we discovered..."). EVEN IF specific genes or proteins are mentioned, if it reports the authors' own new findings, it MUST be 'Findings & significance', NEVER 'Specific context'!
4. Prior evidence & gaps: Research gaps, unsolved problems, limitations of prior work, or open questions ("However, the mechanism remains unknown", "Although X is effective, Y is poorly understood", "Whether Z occurs is not known", "Despite recent progress...").
5. Data & methods: Overview of experimental methods, models, datasets, or patient cohorts deployed ("Using a mouse model...", "By performing single-cell RNA-seq...", "We synthesized...").
6. Broad context: High-level global disease burden, public health statistics, textbook-level principles.
7. Specific context: Literature background on specific molecules, genes, pathways, or mechanisms known BEFORE this study.
8. Other/unclear: Meta-information, figure callouts, acknowledgments.

OUTPUT FORMAT:
Return ONLY a valid JSON object with a single key "labels", an array of strings exactly matching one of the 8 category names.
Length of "labels" MUST EXACTLY match the number of input sentences."""

def get_api_key():
    conn = sqlite3.connect('./data/app.db')
    cursor = conn.cursor()
    cursor.execute("SELECT json_extract(payload, '$.llmProviders[0].apiKey') FROM settings;")
    row = cursor.fetchone()
    conn.close()
    return row[0]

def classify_one(paper, api_key):
    sentences = paper['sentences']
    n_sents = len(sentences)
    numbered_text = "\n".join([f"[{i+1}] {s}" for i, s in enumerate(sentences)])
    user_prompt = f"Title: {paper['title']}\nJournal: {paper['journal']}\n\nIntroduction sentences ({n_sents} sentences total):\n{numbered_text}\n\nClassify each of the {n_sents} sentences into one of the 8 categories following the PRIORITY HIERARCHY. Return JSON with 'labels': [category1, category2, ...]."

    payload = {
        "model": "Qwen/Qwen2.5-32B-Instruct",
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt}
        ],
        "temperature": 0.0,
        "response_format": {"type": "json_object"}
    }
    
    req = urllib.request.Request(
        "https://api.siliconflow.cn/v1/chat/completions",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json"
        },
        data=json.dumps(payload).encode('utf-8')
    )
    
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = json.loads(resp.read().decode('utf-8'))
                content = data['choices'][0]['message']['content'].strip()
                res_obj = json.loads(content)
                labels = res_obj.get('labels', [])
                
                cleaned = []
                for lab in labels:
                    matched = None
                    for cat in CATEGORIES:
                        if cat.lower() in lab.lower() or lab.lower() in cat.lower():
                            matched = cat
                            break
                    cleaned.append(matched if matched else "Other/unclear")
                    
                if len(cleaned) == n_sents:
                    return paper['work_id'], cleaned, True
                elif len(cleaned) < n_sents:
                    cleaned.extend(["Other/unclear"] * (n_sents - len(cleaned)))
                    return paper['work_id'], cleaned, True
                else:
                    return paper['work_id'], cleaned[:n_sents], True
        except Exception as e:
            time.sleep(1 + attempt * 2)
            
    return paper['work_id'], ["Other/unclear"] * n_sents, False

def main():
    api_key = get_api_key()
    with open(INPUT_FILE, 'r', encoding='utf-8') as f:
        papers = json.load(f)
        
    print(f"Starting parallel annotation for ALL {len(papers)} papers using SiliconFlow Qwen2.5-32B-Instruct...")
    start_time = time.time()
    
    results = {}
    completed = 0
    success = 0
    
    # max_workers=8
    with ThreadPoolExecutor(max_workers=8) as executor:
        future_to_work = {executor.submit(classify_one, p, api_key): p for p in papers}
        for future in as_completed(future_to_work):
            work_id, labels, ok = future.result()
            results[work_id] = labels
            if ok:
                success += 1
            completed += 1
            if completed % 25 == 0 or completed == len(papers):
                elapsed = time.time() - start_time
                print(f"[{completed}/{len(papers)}] done in {elapsed:.1f}s ({success} succeeded, {completed/elapsed:.2f} papers/s)")
                
    annotated = []
    for p in papers:
        p_ann = dict(p)
        p_ann['labels'] = results.get(p['work_id'], ["Other/unclear"] * len(p['sentences']))
        annotated.append(p_ann)
        
    with open(OUTPUT_FILE, 'w', encoding='utf-8') as f:
        json.dump(annotated, f, indent=2, ensure_ascii=False)
        
    print(f"\nSuccessfully saved all {len(annotated)} annotated papers to {OUTPUT_FILE}")
    generate_spotcheck(annotated)

def generate_spotcheck(annotated):
    lines = []
    lines.append("=" * 80)
    lines.append("SILICONFLOW QWEN2.5-32B DISCOURSE ANNOTATION SPOT-CHECK VALIDATION (N=300)")
    lines.append("=" * 80)
    
    valid_papers = [p for p in annotated if not all(lab == 'Other/unclear' for lab in p['labels'])]
    step = max(1, len(valid_papers) // 5)
    picks = [valid_papers[i * step] for i in range(min(5, len(valid_papers)))]
    
    for idx, p in enumerate(picks):
        lines.append(f"\n--- Paper Sample {idx+1}: {p['title']} ---")
        lines.append(f"Journal: {p['journal']} | Year: {p['year']} | Sentences: {len(p['sentences'])}")
        lines.append("-" * 80)
        for s_idx, (s, lab) in enumerate(zip(p['sentences'], p['labels'])):
            lines.append(f"[{s_idx+1:02d}] [{lab:<23}] {s}")
        lines.append("-" * 80)
        
    with open(SPOTCHECK_FILE, 'w', encoding='utf-8') as f:
        f.write("\n".join(lines))
    print(f"Saved spot-check validation report to {SPOTCHECK_FILE}")

if __name__ == '__main__':
    main()
