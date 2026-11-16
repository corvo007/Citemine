import sqlite3
import json
import re
import os

DB_PATH = './data/app.db'
OUTPUT_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
os.makedirs(OUTPUT_DIR, exist_ok=True)
OUTPUT_FILE = os.path.join(OUTPUT_DIR, 'introductions_all.json')

EXCLUDED_JOURNAL_KEYWORDS = [
    'psychology', 'sexual behavior', 'sociology', 'education', 'economics', 'management', 'philosophy', 'political'
]

def split_into_sentences(text):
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
    
    raw_sentences = re.split(r'(?<=[.!?])\s+(?=[A-Z0-9])', t)
    
    sentences = []
    for s in raw_sentences:
        s = s.strip()
        for k, v in abbrevs.items():
            s = re.sub(re.escape(v), k, s, flags=re.IGNORECASE)
        if len(s) >= 25 and not s.endswith(':'):
            sentences.append(s)
    return sentences

def extract_all():
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    cursor.execute("""
        SELECT w.id, w.title, w.journal, w.year, w.doi, w.citation_count
        FROM works w
        WHERE w.journal IS NOT NULL AND w.title IS NOT NULL
        ORDER BY w.id ASC
    """)
    candidates = cursor.fetchall()
    
    selected_papers = []
    
    for work_id, title, journal, year, doi, cit_count in candidates:
        if any(bad in journal.lower() for bad in EXCLUDED_JOURNAL_KEYWORDS):
            continue
            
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
        
        # Valid intro: between 10 and 50 sentences
        if 10 <= len(sentences) <= 50:
            selected_papers.append({
                "work_id": work_id,
                "title": title,
                "journal": journal,
                "year": year,
                "doi": doi,
                "citation_count": cit_count or 0,
                "sentence_count": len(sentences),
                "sentences": sentences
            })
                
    conn.close()
    
    print(f"Extracted {len(selected_papers)} valid papers with complete introductions across the full corpus.")
    with open(OUTPUT_FILE, 'w', encoding='utf-8') as f:
        json.dump(selected_papers, f, indent=2, ensure_ascii=False)
    print(f"Saved to {OUTPUT_FILE}")

if __name__ == '__main__':
    extract_all()
