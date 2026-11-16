import sqlite3
import json
import re
import os

SCRATCH_DIR = '/Users/oscarlong/.gemini/antigravity/brain/33ae4c9c-d8ca-4e98-b4e7-f6a0750a5a83/scratch'
DB_PATH = './data/app.db'

def split_sents(text):
    abbrevs = {'e.g.': 'eg_temp', 'i.e.': 'ie_temp', 'et al.': 'et_al_temp', 'Fig.': 'fig_temp', 'Ref.': 'ref_temp', 'vs.': 'vs_temp'}
    t = text
    for k, v in abbrevs.items(): t = re.sub(re.escape(k), v, t, flags=re.IGNORECASE)
    raw = re.split(r'(?<=[.!?])\s+(?=[A-Z0-9])', t)
    res = []
    for s in raw:
        s = s.strip()
        for k, v in abbrevs.items(): s = re.sub(re.escape(v), k, s, flags=re.IGNORECASE)
        if len(s) >= 20 and not s.startswith('|'):
            res.append(s)
    return res

def main():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    
    # 1. Abstracts (100 papers)
    c.execute("""
        SELECT id, title, journal, year, citation_count, impact_factor, abstract 
        FROM works 
        WHERE abstract IS NOT NULL AND length(abstract) > 150 
        ORDER BY id ASC
        LIMIT 150
    """)
    abstracts = []
    for wid, title, journal, year, cits, cur_if, ab in c.fetchall():
        sents = split_sents(ab)
        if 5 <= len(sents) <= 15:
            abstracts.append({
                'work_id': wid, 'title': title, 'journal': journal, 'year': year,
                'citation_count': cits or 0, 'impact_factor': cur_if,
                'sentences': sents
            })
        if len(abstracts) >= 100: break
    
    out_abs = os.path.join(SCRATCH_DIR, 'sample_abstracts_100.json')
    with open(out_abs, 'w', encoding='utf-8') as f:
        json.dump(abstracts, f, indent=2, ensure_ascii=False)
    print(f"Saved {len(abstracts)} abstracts to {out_abs}")

    # 2. Results (50 papers)
    c.execute("""
        SELECT w.id, w.title, w.journal, w.year, w.citation_count, w.impact_factor, group_concat(rv.content, '\n\n')
        FROM works w
        JOIN retrieval_views rv ON rv.work_id = w.id
        WHERE rv.content LIKE '% > %Results%'
        GROUP BY w.id
        HAVING count(rv.id) >= 1
        ORDER BY w.id ASC
        LIMIT 100
    """)
    results_list = []
    for wid, title, journal, year, cits, cur_if, full_c in c.fetchall():
        paragraphs = []
        for chunk in full_c.split('\n\n'):
            m = re.search(r'>\s*[^:\n]+:\s*(.*)', chunk, re.DOTALL)
            p_text = (m.group(1) if m else chunk).strip()
            if len(p_text) > 40 and not p_text.startswith('|'):
                paragraphs.append(p_text)
        sents = split_sents(' '.join(paragraphs))
        if 15 <= len(sents) <= 50:
            results_list.append({
                'work_id': wid, 'title': title, 'journal': journal, 'year': year,
                'citation_count': cits or 0, 'impact_factor': cur_if,
                'sentences': sents
            })
        if len(results_list) >= 50: break
        
    out_res = os.path.join(SCRATCH_DIR, 'sample_results_50.json')
    with open(out_res, 'w', encoding='utf-8') as f:
        json.dump(results_list, f, indent=2, ensure_ascii=False)
    print(f"Saved {len(results_list)} results sections to {out_res}")

    # 3. Discussions (50 papers)
    c.execute("""
        SELECT w.id, w.title, w.journal, w.year, w.citation_count, w.impact_factor, group_concat(rv.content, '\n\n')
        FROM works w
        JOIN retrieval_views rv ON rv.work_id = w.id
        WHERE rv.content LIKE '% > %Discussion%' OR rv.content LIKE '% > %Limitations%'
        GROUP BY w.id
        HAVING count(rv.id) >= 1
        ORDER BY w.id ASC
        LIMIT 100
    """)
    disc_list = []
    for wid, title, journal, year, cits, cur_if, full_c in c.fetchall():
        paragraphs = []
        for chunk in full_c.split('\n\n'):
            m = re.search(r'>\s*[^:\n]+:\s*(.*)', chunk, re.DOTALL)
            p_text = (m.group(1) if m else chunk).strip()
            if len(p_text) > 40 and not p_text.startswith('|'):
                paragraphs.append(p_text)
        sents = split_sents(' '.join(paragraphs))
        if 15 <= len(sents) <= 50:
            disc_list.append({
                'work_id': wid, 'title': title, 'journal': journal, 'year': year,
                'citation_count': cits or 0, 'impact_factor': cur_if,
                'sentences': sents
            })
        if len(disc_list) >= 50: break

    out_disc = os.path.join(SCRATCH_DIR, 'sample_discussions_50.json')
    with open(out_disc, 'w', encoding='utf-8') as f:
        json.dump(disc_list, f, indent=2, ensure_ascii=False)
    print(f"Saved {len(disc_list)} discussion sections to {out_disc}")

    conn.close()

if __name__ == '__main__':
    main()
