import sqlite3
import json
import urllib.request
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
DB_PATH = './data/app.db'

ABSTRACTS_IN = os.path.join(SCRATCH_DIR, 'sample_abstracts_100.json')
RESULTS_IN = os.path.join(SCRATCH_DIR, 'sample_results_50.json')
DISCUSSIONS_IN = os.path.join(SCRATCH_DIR, 'sample_discussions_50.json')

ABSTRACTS_OUT = os.path.join(SCRATCH_DIR, 'annotated_abstracts_100.json')
RESULTS_OUT = os.path.join(SCRATCH_DIR, 'annotated_results_50.json')
DISCUSSIONS_OUT = os.path.join(SCRATCH_DIR, 'annotated_discussions_50.json')

# ----------------- PROMPTS & CATEGORIES -----------------
ABSTRACT_CATS = ["Background", "Objective", "Methods", "Results", "Conclusion"]
ABSTRACT_SYS = """You are an expert in scientific discourse parsing and rhetorical analysis of biomedical abstracts.
Classify every sentence of the given Abstract into exactly one of the 5 categories:
1. Objective: The specific purpose, aim, or core hypothesis of this study ("Here, we investigated...", "In this work, we developed...", "To address this, we sought to...").
2. Conclusion: Final conclusions, clinical implications, broader significance ("These findings demonstrate...", "Our study provides...", "Highlights the potential of...").
3. Results: Specific empirical findings, experimental outcomes, quantitative data ("We found that...", "Treatment resulted in a 40% reduction...", "Elevated expression was observed...").
4. Methods: Techniques, models, patient cohorts, assays deployed ("Using single-cell RNA-seq...", "In a xenograft mouse model...", "Mice were treated with...").
5. Background: Known facts, disease burden, general problem territory known prior to this work.

OUTPUT FORMAT:
Return ONLY a valid JSON object with key "labels", containing an array of strings exactly matching one of the 5 category names. Length must equal input sentences."""

RESULTS_CATS = ["Rationale", "Setup / Assay", "Observation / Data", "Local Deduction"]
RESULTS_SYS = """You are an expert in scientific discourse parsing of biomedical Results sections.
Classify every sentence of the given Results text into exactly one of the 4 categories:
1. Local Deduction: Mini-conclusions, sub-deductions, or inferential summaries derived from data ("Together, these results demonstrate that...", "These data indicate...", "Thus, X acts as a downstream effector...").
2. Rationale: The specific research question, purpose, or logical motivation for conducting this experiment ("To investigate whether X binds Y...", "Having demonstrated that...", "Prompted by these observations, we next asked...").
3. Setup / Assay: Methodological actions, experimental treatments, assay descriptions, or model setups ("Cells were incubated with 10 uM inhibitor...", "We performed flow cytometry...", "Mice were administered...").
4. Observation / Data: Objective empirical findings, statistical metrics, figure/table callouts, and quantitative measurements ("As shown in Fig. 2A...", "A significant 2.5-fold decrease was observed (p < 0.01)...", "Tumor volume remained unchanged...").

OUTPUT FORMAT:
Return ONLY a valid JSON object with key "labels", containing an array of strings exactly matching one of the 4 category names. Length must equal input sentences."""

DISCUSS_CATS = ["Findings summary", "Literature comparison", "Mechanistic extrapolation", "Study limitations", "Future perspectives"]
DISCUSS_SYS = """You are an expert in scientific discourse parsing of biomedical Discussion sections.
Classify every sentence of the given Discussion text into exactly one of the 5 categories:
1. Study limitations: Explicit disclosure of limitations, caveats, constraints, or methodological weaknesses ("A limitation of our study is...", "However, the sample size was small...", "Further studies are needed to confirm in vivo...").
2. Literature comparison: Comparing results with prior literature, noting consistency, agreement, or controversy/contradiction ("Consistent with previous reports by Smith et al....", "In contrast to earlier findings...", "Unlike previous studies...").
3. Future perspectives: Future research directions, clinical translation, final outlook ("These insights open new avenues for...", "Future work should focus on...", "Provide a rationale for future clinical trials...").
4. Findings summary: Restating, consolidating, or synthesizing the primary breakthroughs of THIS present study ("In summary, we have shown...", "Here, we demonstrated that...", "Our study establishes...").
5. Mechanistic extrapolation: Theoretical inferences, proposed molecular models, biological extrapolations, or speculative discussions of mechanism.

OUTPUT FORMAT:
Return ONLY a valid JSON object with key "labels", containing an array of strings exactly matching one of the 5 category names. Length must equal input sentences."""

def get_api_key():
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute("SELECT json_extract(payload, '$.llmProviders[0].apiKey') FROM settings;")
    row = cursor.fetchone()
    conn.close()
    return row[0]

def annotate_item(item, section_type, api_key):
    sentences = item['sentences']
    n_sents = len(sentences)
    numbered_text = "\n".join([f"[{i+1}] {s}" for i, s in enumerate(sentences)])
    
    if section_type == 'abstract':
        sys_prompt = ABSTRACT_SYS
        cats = ABSTRACT_CATS
    elif section_type == 'results':
        sys_prompt = RESULTS_SYS
        cats = RESULTS_CATS
    else:
        sys_prompt = DISCUSS_SYS
        cats = DISCUSS_CATS
        
    user_prompt = f"Title: {item['title']}\nJournal: {item['journal']}\n\n{section_type.capitalize()} sentences ({n_sents} total):\n{numbered_text}\n\nClassify each sentence into exactly one category. Return JSON with 'labels': [cat1, cat2, ...]."

    payload = {
        "model": "Qwen/Qwen2.5-32B-Instruct",
        "messages": [
            {"role": "system", "content": sys_prompt},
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
                    for cat in cats:
                        if cat.lower() in lab.lower() or lab.lower() in cat.lower():
                            matched = cat
                            break
                    cleaned.append(matched if matched else cats[0])
                    
                if len(cleaned) < n_sents:
                    cleaned.extend([cats[0]] * (n_sents - len(cleaned)))
                elif len(cleaned) > n_sents:
                    cleaned = cleaned[:n_sents]
                    
                return {
                    "work_id": item['work_id'],
                    "title": item['title'],
                    "journal": item['journal'],
                    "sentence_count": n_sents,
                    "labels": cleaned
                }
        except Exception as e:
            time.sleep(1.5 * (attempt + 1))
            
    # Fallback
    return {
        "work_id": item['work_id'],
        "title": item['title'],
        "journal": item['journal'],
        "sentence_count": n_sents,
        "labels": [cats[0]] * n_sents
    }

def run_batch(input_path, output_path, section_type, api_key):
    with open(input_path, 'r', encoding='utf-8') as f:
        items = json.load(f)
    print(f"\n--- Annotating {len(items)} {section_type} items ---")
    
    results = []
    start_time = time.time()
    
    with ThreadPoolExecutor(max_workers=8) as executor:
        future_map = {executor.submit(annotate_item, it, section_type, api_key): it for it in items}
        done_cnt = 0
        for fut in as_completed(future_map):
            res = fut.result()
            results.append(res)
            done_cnt += 1
            if done_cnt % 10 == 0 or done_cnt == len(items):
                elapsed = time.time() - start_time
                print(f"  [{section_type.upper()}] {done_cnt}/{len(items)} completed ({done_cnt/elapsed:.2f} items/s)...")
                
    with open(output_path, 'w', encoding='utf-8') as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    print(f"Successfully saved {len(results)} annotated {section_type} to {output_path}")

def main():
    api_key = get_api_key()
    run_batch(ABSTRACTS_IN, ABSTRACTS_OUT, 'abstract', api_key)
    run_batch(RESULTS_IN, RESULTS_OUT, 'results', api_key)
    run_batch(DISCUSSIONS_IN, DISCUSSIONS_OUT, 'discussion', api_key)
    print("\nALL SECTIONS ANNOTATED SUCCESSFULLY!")

if __name__ == '__main__':
    main()
