import json, urllib.request, concurrent.futures as cf, os, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _paths import data_path
from topics_r import TOPICS_R as TOPICS

SEARCH_URL = os.environ.get("CITEMINE_SEARCH_URL", "http://127.0.0.1:3000/api/queries/search/online")


def one(q):
    body = json.dumps({"queries": [q], "maxResults": 50}).encode()
    req = urllib.request.Request(SEARCH_URL, data=body, headers={"Content-Type": "application/json"})
    try:
        return json.load(urllib.request.urlopen(req, timeout=300)).get("candidates", [])
    except Exception as e:
        print("ERR", q, e)
        return []


def call(name):
    seen = {}
    for q in TOPICS[name][0]:
        for rank, c in enumerate(one(q)):
            key = (c.get("doi") or c["title"]).lower()
            if key not in seen or rank < seen[key]["rank"]:
                seen[key] = {**c, "rank": rank}
    return name, list(seen.values())


if __name__ == "__main__":
    out_dir = data_path("pools_r_prod")
    os.makedirs(out_dir, exist_ok=True)
    with cf.ThreadPoolExecutor(3) as ex:
        for name, cs in ex.map(call, TOPICS):
            json.dump(cs, open(os.path.join(out_dir, f"{name}.json"), "w"))
            print(name, len(cs), "with doi", sum(1 for c in cs if c.get("doi")))
