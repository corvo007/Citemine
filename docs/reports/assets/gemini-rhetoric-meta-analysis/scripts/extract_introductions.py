import sqlite3
import json
import re
import os

DB_PATH = './data/app.db'
OUTPUT_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
os.makedirs(OUTPUT_DIR, exist_ok=True)
OUTPUT_FILE = os.path.join(OUTPUT_DIR, 'introductions_sample.json')

# Exclude non-biomedical journals
EXCLUDED_JOURNAL_KEYWORDS = [
    'psychology', 'sexual behavior', 'sociology', 'education', 'economics', 'management'
]

def split_into_sentences(text):
    # Clean citations like [1, 2], [1-3], 1, 2
    # Replace abbreviations to avoid false splits
    abbrevs = {
        'e.g.': 'eg_temp',
        'i.e.': 'ie_temp',
        'et al.': 'et_al_temp',
        'Fig.': 'fig_temp',
        'Ref.': 'ref_temp',
        'vs.': 'vs_temp',
        'ca.': 'ca_temp',
        'approx.': 'approx_temp',
        'Dr.': 'dr_temp',
        'Prof.': 'prof_temp'
    }
    t = text
    for k, v in abbrevs.items():
        t = re.sub(re.escape(k), v, t, flags=re.IGNORECASE)
    
    # Split by period/exclamation/question followed by space and capital letter or end of line
    raw_sentences = re.split(r'(?<=[.!?])\s+(?=[A-Z0-9])', t)
    
    sentences = []
    for s in raw_sentences:
        s = s.strip()
        # Restore abbreviations
        for k, v in abbrevs.items():
            s = re.sub(re.escape(v), k, s, flags=re.IGNORECASE)
        # Filter out headers, very short fragments (< 20 chars), or numeric lists
        if len(s) >= 25 and not s.endswith(':'):
            sentences.append(s)
    return sentences

def extract_introductions():
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    # Fetch works with journal and title
    cursor.execute("""
        SELECT w.id, w.title, w.journal, w.year, w.doi
        FROM works w
        WHERE w.journal IS NOT NULL AND w.title IS NOT NULL
        ORDER BY w.citation_count DESC, w.id ASC
    """)
    candidates = cursor.fetchall()
    
    selected_papers = []
    
    for work_id, title, journal, year, doi in candidates:
        if any(bad in journal.lower() for bad in EXCLUDED_JOURNAL_KEYWORDS):
            continue
            
        # Fetch retrieval views for this work that belong to Introduction
        cursor.execute("""
            SELECT content, page_num
            FROM retrieval_views
            WHERE work_id = ? AND (
                content LIKE '%> %Introduction:%' OR
                content LIKE '%> Introduction:%' OR
                content LIKE '%> 1. Introduction:%'
            )
            ORDER BY page_num ASC, id ASC
        """, (work_id,))
        rows = cursor.fetchall()
        
        if not rows:
            continue
            
        paragraphs = []
        for content, page_num in rows:
            # Strip the prefix: "Title > ...Introduction: "
            m = re.search(r'>\s*(?:\d+\.)?\s*Introduction\s*:\s*(.*)', content, flags=re.IGNORECASE | re.DOTALL)
            if m:
                p_text = m.group(1).strip()
            else:
                p_text = content.strip()
            if len(p_text) > 40:
                paragraphs.append(p_text)
                
        if not paragraphs:
            continue
            
        full_intro_text = "\n\n".join(paragraphs)
        sentences = split_into_sentences(full_intro_text)
        
        # Valid intro: 12 to 45 sentences
        if 12 <= len(sentences) <= 45:
            selected_papers.append({
                "work_id": work_id,
                "title": title,
                "journal": journal,
                "year": year,
                "doi": doi,
                "sentence_count": len(sentences),
                "sentences": sentences
            })
            if len(selected_papers) >= 50:
                break
                
    conn.close()
    
    print(f"Extracted {len(selected_papers)} biomedical papers with complete introductions.")
    with open(OUTPUT_FILE, 'w', encoding='utf-8') as f:
        json.dump(selected_papers, f, indent=2, ensure_ascii=False)
    print(f"Saved to {OUTPUT_FILE}")

if __name__ == '__main__':
    extract_introductions()
