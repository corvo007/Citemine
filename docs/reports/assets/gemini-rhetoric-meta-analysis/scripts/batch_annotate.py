import sqlite3
import json
import urllib.request
import os
import time

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
INPUT_FILE = os.path.join(SCRATCH_DIR, 'introductions_sample.json')
OUTPUT_FILE = os.path.join(SCRATCH_DIR, 'annotated_introductions.json')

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

SYSTEM_PROMPT = """You are an expert in scientific discourse analysis and scientific writing rhetoric (Swales CARS model).
Your task is to classify every sentence of an academic paper's Introduction section into one of the following 8 categories:

1. Broad context: High-level background, global disease burden, societal/medical challenges, textbook-level principles.
2. Specific context: Field-specific background, molecular pathways, specific targets, biological mechanisms known in literature.
3. Prior evidence & gaps: Previous studies' findings, conflicting evidence, research gaps, limitations of existing drugs/approaches, unmet needs (often signaled by However, Although, Yet, Despite, remain elusive).
4. Objective: The specific purpose, hypothesis, aim, or rationale of the present study (e.g., 'Here, we sought to determine...', 'We hypothesized that...').
5. Data & methods: Summary of experimental models, materials, cohorts, assays, or methodology employed in this study.
6. Findings & significance: Key findings, conclusions, novel mechanisms revealed in this work, or broader translational implications (e.g., 'We found that...', 'Our results demonstrate...', 'This study provides a framework...').
7. Roadmap: Outline of the paper structure (e.g., 'Section 2 outlines the synthesis, Section 3 evaluates in vivo efficacy...').
8. Other/unclear: Meta-information, data availability, acknowledgments, or unclassifiable text.

CRITICAL INSTRUCTION:
Return ONLY a valid JSON object with a single key "labels", which is an array of strings exactly matching one of the 8 category names.
The length of "labels" MUST EXACTLY match the number of input sentences."""

def get_api_key():
    conn = sqlite3.connect('./data/app.db')
    cursor = conn.cursor()
    cursor.execute("SELECT json_extract(payload, '$.llmProviders[0].apiKey') FROM settings;")
    row = cursor.fetchone()
    conn.close()
    return row[0]

def classify_introduction(api_key, paper):
    sentences = paper['sentences']
    n_sents = len(sentences)
    
    numbered_text = "\n".join([f"[{i+1}] {s}" for i, s in enumerate(sentences)])
    user_prompt = f"Title: {paper['title']}\nJournal: {paper['journal']}\n\nIntroduction sentences ({n_sents} sentences total):\n{numbered_text}\n\nClassify each of the {n_sents} sentences into one of the 8 categories. Return JSON with 'labels': [category1, category2, ...]."

    payload = {
        "model": "Qwen/Qwen2.5-7B-Instruct",
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt}
        ],
        "temperature": 0.1,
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
    
    max_retries = 3
    for attempt in range(max_retries):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = json.loads(resp.read().decode('utf-8'))
                content = data['choices'][0]['message']['content'].strip()
                res_obj = json.loads(content)
                labels = res_obj.get('labels', [])
                
                # Check valid categories
                cleaned_labels = []
                for lab in labels:
                    matched = None
                    for cat in CATEGORIES:
                        if cat.lower() in lab.lower() or lab.lower() in cat.lower():
                            matched = cat
                            break
                    cleaned_labels.append(matched if matched else "Other/unclear")
                    
                if len(cleaned_labels) == n_sents:
                    return cleaned_labels
                elif len(cleaned_labels) < n_sents:
                    # Pad with Other/unclear
                    cleaned_labels.extend(["Other/unclear"] * (n_sents - len(cleaned_labels)))
                    return cleaned_labels
                else:
                    return cleaned_labels[:n_sents]
        except Exception as e:
            time.sleep(1 + attempt * 2)
            if attempt == max_retries - 1:
                print(f"Error classifying {paper['work_id']}: {e}")
                return ["Other/unclear"] * n_sents

def main():
    api_key = get_api_key()
    with open(INPUT_FILE, 'r', encoding='utf-8') as f:
        papers = json.load(f)
        
    print(f"Starting annotation for {len(papers)} papers...")
    annotated = []
    
    for idx, p in enumerate(papers):
        print(f"[{idx+1}/{len(papers)}] Annotating: {p['title'][:60]}... ({p['sentence_count']} sents)")
        labels = classify_introduction(api_key, p)
        p_annotated = dict(p)
        p_annotated['labels'] = labels
        annotated.append(p_annotated)
        time.sleep(0.2)
        
    with open(OUTPUT_FILE, 'w', encoding='utf-8') as f:
        json.dump(annotated, f, indent=2, ensure_ascii=False)
        
    print(f"\nSuccessfully annotated all {len(annotated)} papers. Saved to {OUTPUT_FILE}")

if __name__ == '__main__':
    main()
