"""Time Agentero CLI commands: wall seconds (median of runs) and peak RSS via /usr/bin/time -l."""
import json, re, shutil, statistics, subprocess, sys, time

def run(args, runs=3):
    walls, rss, out = [], [], ""
    for _ in range(runs):
        t = time.perf_counter()
        p = subprocess.run(["/usr/bin/time", "-l", "agentero", *args], capture_output=True, text=True)
        walls.append(time.perf_counter() - t)
        m = re.search(r"(\d+)\s+maximum resident set size", p.stderr)
        rss.append(int(m.group(1)) / 1e6 if m else -1)
        out = p.stdout
        if p.returncode != 0:
            return {"error": p.stderr[-400:]}
    info = {"wall_s": round(statistics.median(walls), 3), "runs": [round(w, 3) for w in walls], "peak_rss_mb": round(max(rss), 1)}
    try:
        d = json.loads(out)
        if isinstance(d, dict) and "items" in d:
            info["items"] = len(d["items"]); info["has_next"] = bool(d.get("next_cursor"))
        elif isinstance(d, dict) and "counts" in d:
            info["counts"] = d["counts"]
        else:
            info["keys"] = list(d)[:6] if isinstance(d, dict) else type(d).__name__
    except Exception:
        info["stdout_head"] = out[:200]
    return info

if __name__ == "__main__":
    vault, cache_wiki = sys.argv[1], sys.argv[2]
    terms = sys.argv[3:]
    res = {}
    for q in terms:
        res[f"search '{q}'"] = run(["search", q, "--vault", vault, "--json", "--no-input", "--limit", "20"])
    shutil.rmtree(cache_wiki, ignore_errors=True)
    res["links check (cold cache)"] = run(["vault", "check", "--area", "links", "--vault", vault, "--json", "--no-input"], runs=1)
    res["links check (warm cache)"] = run(["vault", "check", "--area", "links", "--vault", vault, "--json", "--no-input"])
    for k, v in res.items():
        print(f"{k:<38} wall={v.get('wall_s')}s runs={v.get('runs')} rss={v.get('peak_rss_mb')}MB "
              f"items={v.get('items', '')} err={str(v.get('error', ''))[:120]}")
