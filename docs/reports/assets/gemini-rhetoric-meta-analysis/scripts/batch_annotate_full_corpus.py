import sqlite3
import json
import urllib.request
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
INPUT_FILE = os.path.join(SCRATCH_DIR, 'introductions_all.json')
EXISTING_ANNOTATED_FILE = os.path.join(SCRATCH_DIR, 'annotated_32b_300.json')
OUTPUT_FILE = os.path.join(SCRATCH_DIR, 'annotated_full_corpus.json')
DB_PATH = './data/app.db'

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
    conn = sqlite3.connect(DB_PATH)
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
            with urllib.request.urlopen(req, timeout=35) as resp:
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

OFFLINE_DB = os.path.join(SCRATCH_DIR, 'meta_analysis.db')

def insert_to_db(annotated):
    print(f"Writing annotations to isolated offline database `{OFFLINE_DB}`...")
    conn = sqlite3.connect(OFFLINE_DB)
    cursor = conn.cursor()
    
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS `paper_discourse_annotations` (
        `id` TEXT PRIMARY KEY NOT NULL,
        `work_id` TEXT NOT NULL,
        `sentence_index` INTEGER NOT NULL,
        `quintile` TEXT NOT NULL,
        `rhetorical_role` TEXT NOT NULL,
        `content` TEXT NOT NULL,
        `created_at` TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (`work_id`) REFERENCES `works`(`id`) ON DELETE CASCADE
    );
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS `idx_pda_work` ON `paper_discourse_annotations` (`work_id`);")
    cursor.execute("CREATE INDEX IF NOT EXISTS `idx_pda_role` ON `paper_discourse_annotations` (`rhetorical_role`);")
    cursor.execute("CREATE INDEX IF NOT EXISTS `idx_pda_quintile` ON `paper_discourse_annotations` (`quintile`);")
    
    # Clean previous
    cursor.execute("DELETE FROM `paper_discourse_annotations`;")
    
    rows = []
    for p in annotated:
        w_id = p['work_id']
        sents = p['sentences']
        labs = p['labels']
        n = len(sents)
        for idx, (s, lab) in enumerate(zip(sents, labs)):
            b_idx = min(4, int(idx * 5 / n)) + 1
            q = f"Q{b_idx}"
            row_id = f"pda-{w_id[:12]}-{idx:03d}"
            rows.append((row_id, w_id, idx, q, lab, s))
            
    cursor.executemany("""
    INSERT OR REPLACE INTO `paper_discourse_annotations`
    (id, work_id, sentence_index, quintile, rhetorical_role, content)
    VALUES (?, ?, ?, ?, ?, ?);
    """, rows)
    
    conn.commit()
    conn.close()
    print(f"Successfully inserted {len(rows)} sentences into SQLite `paper_discourse_annotations`!")

def main():
    api_key = get_api_key()
    with open(INPUT_FILE, 'r', encoding='utf-8') as f:
        all_papers = json.load(f)
        
    print(f"Total papers to process: {len(all_papers)}")
    
    # Load existing valid annotations
    existing_map = {}
    if os.path.exists(EXISTING_ANNOTATED_FILE):
        with open(EXISTING_ANNOTATED_FILE, 'r', encoding='utf-8') as f:
            exist_data = json.load(f)
            for p in exist_data:
                if not all(lab == "Other/unclear" for lab in p.get('labels', [])):
                    existing_map[p['work_id']] = p['labels']
        print(f"Loaded {len(existing_map)} previously completed papers from cache.")
        
    papers_to_run = [p for p in all_papers if p['work_id'] not in existing_map]
    print(f"Remaining papers to annotate: {len(papers_to_run)}")
    
    start_time = time.time()
    results = dict(existing_map)
    completed = 0
    success = len(existing_map)
    
    if papers_to_run:
        with ThreadPoolExecutor(max_workers=12) as executor:
            future_to_work = {executor.submit(classify_one, p, api_key): p for p in papers_to_run}
            for future in as_completed(future_to_work):
                work_id, labels, ok = future.result()
                results[work_id] = labels
                if ok:
                    success += 1
                completed += 1
                if completed % 50 == 0 or completed == len(papers_to_run):
                    elapsed = time.time() - start_time
                    rate = completed / max(1, elapsed)
                    print(f"[{completed}/{len(papers_to_run)}] done in {elapsed:.1f}s ({success} total valid, {rate:.2f} papers/s)")
                    
    annotated = []
    for p in all_papers:
        p_ann = dict(p)
        p_ann['labels'] = results.get(p['work_id'], ["Other/unclear"] * len(p['sentences']))
        annotated.append(p_ann)
        
    with open(OUTPUT_FILE, 'w', encoding='utf-8') as f:
        json.dump(annotated, f, indent=2, ensure_ascii=False)
        
    print(f"\nAll {len(annotated)} papers annotated and saved to {OUTPUT_FILE}!")
    
    # Insert to DB
    insert_to_db(annotated)

if __name__ == '__main__':
    main()
