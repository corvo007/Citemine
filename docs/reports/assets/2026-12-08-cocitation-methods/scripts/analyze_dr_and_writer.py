from __future__ import annotations

import collections
import json
import re
import sqlite3
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[5]
DB_PATH = REPO_ROOT / "data" / "app.db"
OUT_PATH = Path(__file__).resolve().parents[1] / "results" / "prod-ablation" / "dr-and-writer-stats.json"
DAEMON_LOG = Path("/private/tmp/claude-501/s/189576029245/scratchpad/recall/daemon.log")


def open_ro_db(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(f"file:{path}?immutable=1", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def extract_tool_from_event(ev_data: dict) -> list[tuple[str, dict]]:
    tool = ev_data.get("tool")
    detail_raw = ev_data.get("detail")
    detail: dict = {}
    if isinstance(detail_raw, str):
        try:
            detail = json.loads(detail_raw)
        except Exception:
            detail = {}
    elif isinstance(detail_raw, dict):
        detail = detail_raw

    out: list[tuple[str, dict]] = []
    if tool == "batch_execute":
        for call in detail.get("calls") or []:
            if isinstance(call, dict) and call.get("tool"):
                out.append((str(call["tool"]), call.get("arguments") or {}))
    elif isinstance(tool, str):
        out.append((tool, detail))
    return out


def analyze_dr_discovery_attribution(conn: sqlite3.Connection) -> dict:
    runs = conn.execute(
        """
        SELECT id, question, library_id, created_at, completed_at, "references"
        FROM queries
        WHERE search_mode = 'deep_research' AND status = 'done'
        ORDER BY created_at ASC
        """
    ).fetchall()

    per_run = []
    totals = collections.Counter()
    # Direct agent-level trace for find_similar and get_references -> ingest_papers -> cited
    find_similar_cases = []
    get_references_agents_with_ingest = 0
    get_references_agents_total = 0

    for r in runs:
        qid = r["id"]
        lib_id = r["library_id"]
        events = conn.execute(
            "SELECT seq, event_type, data, created_at FROM dr_events WHERE query_id = ? ORDER BY seq ASC",
            (qid,),
        ).fetchall()

        tool_counts = collections.Counter()
        by_agent: dict[str, list[dict]] = collections.defaultdict(list)
        for ev in events:
            if ev["event_type"] not in ("dr_agent_tool", "dr_agent_tool_result", "dr_agent_text", "dr_todo_update", "dr_agent_done"):
                continue
            try:
                d = json.loads(ev["data"])
            except Exception:
                continue
            aid = d.get("agentId") or ""
            by_agent[aid].append({"seq": ev["seq"], "type": ev["event_type"], "ts": ev["created_at"], "data": d})
            if ev["event_type"] == "dr_agent_tool" and "tool" in d and "detail" in d:
                # Note batch_execute emits outer batch_execute + flattened child dr_agent_tool rows
                if d.get("tool") == "batch_execute":
                    tool_counts["batch_execute"] += 1
                else:
                    tool_counts[d.get("tool")] += 1

        has_online = tool_counts["search_online"] > 0
        if not has_online:
            continue

        refs_json = json.loads(r["references"] or "[]")
        cited_papers = {
            x["paperId"]
            for x in refs_json
            if isinstance(x, dict) and x.get("kind") == "paper" and x.get("paperId")
        }

        # Works added to this DR library with creation time & candidate attribution heuristics
        lib_works = []
        if lib_id:
            lib_works = conn.execute(
                """
                SELECT w.id, w.title, w.doi, w.sources, w.created_at, lw.added_at
                FROM library_works lw
                JOIN works w ON w.id = lw.work_id
                WHERE lw.library_id = ?
                """,
                (lib_id,),
            ).fetchall()

        lib_work_map = {w["id"]: dict(w) for w in lib_works}
        new_during_run = {
            wid for wid, w in lib_work_map.items() if w["created_at"] >= r["created_at"]
        }
        cited_new = cited_papers & new_during_run
        cited_preexisting = cited_papers - new_during_run

        # Agent-level inspection of find_similar and get_references
        run_fs_agents = []
        run_gr_agents = []
        for aid, evs in by_agent.items():
            tools_called = [e["data"].get("tool") for e in evs if e["type"] == "dr_agent_tool" and "detail" in e["data"]]
            has_fs = "find_similar" in tools_called
            has_gr = "get_references" in tools_called
            has_ingest = "ingest_papers" in tools_called
            has_so = "search_online" in tools_called

            # Collect work IDs mentioned in agent's todo outputs / text
            mentioned_ids: set[str] = set()
            for e in evs:
                blob = json.dumps(e["data"], ensure_ascii=False)
                for m in re.findall(r"(?:online-[0-9]+-[0-9a-z]+-[0-9a-z]+|bnct[0-9]+-PMC[0-9]+)", blob):
                    mentioned_ids.add(m)

            mentioned_cited = sorted(mentioned_ids & cited_new)

            if has_fs:
                fs_notes = []
                for e in evs:
                    if e["type"] == "dr_todo_update":
                        out_txt = json.dumps(e["data"].get("item", {}).get("output") or {}, ensure_ascii=False)
                        if out_txt != "{}":
                            fs_notes.append(out_txt[:220])
                case = {
                    "queryId": qid,
                    "agentId": aid,
                    "alsoCalledSearchOnline": has_so,
                    "calledIngestPapers": has_ingest,
                    "mentionedNewCitedIds": mentioned_cited,
                    "todoOutputs": fs_notes[:4],
                }
                run_fs_agents.append(case)
                find_similar_cases.append(case)

            if has_gr:
                get_references_agents_total += 1
                if has_ingest:
                    get_references_agents_with_ingest += 1
                run_gr_agents.append(
                    {
                        "agentId": aid,
                        "alsoCalledSearchOnline": has_so,
                        "calledIngestPapers": has_ingest,
                        "mentionedNewCitedCount": len(mentioned_cited),
                    }
                )

        # Exclusive structural upper/lower bound for works in this run:
        # An agent that ONLY called get_references + ingest_papers (no search_online, no find_similar) gives strict exclusive get_references!
        strict_excl_gr_cited = set()
        strict_excl_so_cited = set()
        for aid, evs in by_agent.items():
            tools_called = {e["data"].get("tool") for e in evs if e["type"] == "dr_agent_tool" and "detail" in e["data"]}
            if not ("ingest_papers" in tools_called or "search_online" in tools_called):
                continue
            blob = json.dumps([e["data"] for e in evs], ensure_ascii=False)
            mentioned = set(re.findall(r"(?:online-[0-9]+-[0-9a-z]+-[0-9a-z]+|bnct[0-9]+-PMC[0-9]+)", blob)) & cited_new
            if "get_references" in tools_called and "search_online" not in tools_called and "find_similar" not in tools_called:
                strict_excl_gr_cited |= mentioned
            if "search_online" in tools_called and "get_references" not in tools_called and "find_similar" not in tools_called:
                strict_excl_so_cited |= mentioned

        totals["cited_total"] += len(cited_papers)
        totals["cited_preexisting"] += len(cited_preexisting)
        totals["cited_newly_ingested"] += len(cited_new)
        totals["cited_in_strict_so_only_agents"] += len(strict_excl_so_cited)
        totals["cited_in_strict_gr_only_agents"] += len(strict_excl_gr_cited)

        per_run.append(
            {
                "queryId": qid,
                "question": r["question"][:80],
                "citedTotal": len(cited_papers),
                "citedNew": len(cited_new),
                "citedPreExisting": len(cited_preexisting),
                "searchOnlineCalls": tool_counts["search_online"],
                "getReferencesCalls": tool_counts["get_references"],
                "findSimilarCalls": tool_counts["find_similar"],
                "ingestPapersCalls": tool_counts["ingest_papers"],
                "fsAgents": run_fs_agents,
                "grAgentsCount": len(run_gr_agents),
                "grAgentsWithIngest": sum(1 for x in run_gr_agents if x["calledIngestPapers"]),
            }
        )

    return {
        "completedRunsWithSearchOnline": len(per_run),
        "totals": dict(totals),
        "findSimilarAllCases": find_similar_cases,
        "getReferencesAgentsSummary": {
            "totalAgentsCallingGetReferences": get_references_agents_total,
            "agentsAlsoCallingIngestPapers": get_references_agents_with_ingest,
        },
        "perRun": per_run,
    }


def analyze_revision_failures_and_feedback(conn: sqlite3.Connection) -> dict:
    feedback_rows = conn.execute(
        """
        SELECT e.query_id, q.question, e.data, e.created_at
        FROM dr_events e
        JOIN queries q ON q.id = e.query_id
        WHERE e.event_type = 'dr_review_feedback' AND e.created_at >= '2026-11-15'
        ORDER BY e.created_at ASC
        """
    ).fetchall()

    by_query: dict[str, list] = collections.defaultdict(list)
    for row in feedback_rows:
        by_query[row["query_id"]].append(row)

    total_required = 0
    total_advisory = 0
    cross_section_issues = 0
    distinct_sections_per_run = []
    max_edit_scope_counts = collections.Counter()
    cross_terms_re = re.compile(
        r"redundan|duplicat|overlap|repeat|contradict|inconsisten|cross-section|other section|already covered|elsewhere|"
        r"merge|consolidat|move to|section \d|§\s*\d|"
        r"重复|冗余|重叠|矛盾|不一致|已在前文|已在第|其他章节|前后|合并|跨章",
        re.I,
    )

    for qid, rows in by_query.items():
        sec_set = set()
        for row in rows:
            try:
                d = json.loads(row["data"])
            except Exception:
                continue
            for iss in d.get("issues") or []:
                if not isinstance(iss, dict):
                    continue
                ob = iss.get("obligation") or "unknown"
                if ob == "required":
                    total_required += 1
                    max_edit_scope_counts[iss.get("maxEditScope") or "unknown"] += 1
                    txt = " ".join(
                        str(iss.get(k) or "")
                        for k in ("problem", "fix", "evidenceGap", "section", "paragraphAnchor")
                    )
                    aff = iss.get("affectedSections") or []
                    if aff or cross_terms_re.search(txt):
                        cross_section_issues += 1
                    if iss.get("section"):
                        sec_set.add(str(iss["section"]))
                    for s2 in aff:
                        sec_set.add(str(s2))
                elif ob == "advisory":
                    total_advisory += 1
        if sec_set:
            distinct_sections_per_run.append(len(sec_set))

    # All revision_discarded across dr_events
    discarded = []
    for row in conn.execute(
        """
        SELECT e.query_id, q.question, e.created_at, e.data
        FROM dr_events e
        LEFT JOIN queries q ON q.id = e.query_id
        WHERE e.event_type = 'dr_progress' AND e.data LIKE '%revision_discarded%'
        ORDER BY e.id ASC
        """
    ).fetchall():
        d = json.loads(row["data"])
        discarded.append(
            {
                "queryId": row["query_id"],
                "question": (row["question"] or "")[:60],
                "createdAt": row["created_at"],
                "reason": d.get("reason"),
            }
        )

    # All dr_revision_done across replay-fenceless-protac-zh and dr-test-1796218457345
    revision_rounds = {}
    for qid in ("replay-fenceless-protac-zh", "dr-test-1796218457345"):
        rounds = []
        for row in conn.execute(
            "SELECT seq, created_at, data FROM dr_events WHERE query_id = ? AND event_type = 'dr_revision_done' ORDER BY seq ASC",
            (qid,),
        ).fetchall():
            d = json.loads(row["data"])
            disp = d.get("dispositions") or []
            status_cnt = collections.Counter(x.get("status") for x in disp if isinstance(x, dict))
            rounds.append(
                {
                    "seq": row["seq"],
                    "createdAt": row["created_at"],
                    "round": d.get("round"),
                    "dispositionCounts": dict(status_cnt),
                }
            )
        revision_rounds[qid] = rounds

    daemon_lines = []
    if DAEMON_LOG.exists():
        for line in DAEMON_LOG.read_text(errors="replace").splitlines():
            if any(k in line for k in ("Revision output discarded", "Phase 6", "revision (prose)", "revision done", "preSummary", "WriterCitation")):
                daemon_lines.append(line.strip())

    return {
        "feedbackRunCountSince2026_11_15": len(by_query),
        "totalRequiredIssues": total_required,
        "totalAdvisoryIssues": total_advisory,
        "requiredMaxEditScopes": dict(max_edit_scope_counts),
        "crossSectionRedundancyOrMultiSectionIssues": cross_section_issues,
        "crossSectionShare": round(cross_section_issues / total_required, 4) if total_required else 0,
        "distinctAffectedSectionsPerRun": distinct_sections_per_run,
        "avgDistinctAffectedSections": round(sum(distinct_sections_per_run) / len(distinct_sections_per_run), 2)
        if distinct_sections_per_run
        else 0,
        "allRevisionDiscardedEventsInDb": discarded,
        "revisionRoundsForKeyRuns": revision_rounds,
        "daemonLog1208CuproptosisRevisionLines": daemon_lines,
    }


def analyze_writer_validation_rates(conn: sqlite3.Connection) -> dict:
    done_runs = conn.execute(
        """
        SELECT id, question, created_at, completed_at
        FROM queries
        WHERE search_mode = 'deep_research' AND status = 'done' AND created_at >= '2026-11-24'
        ORDER BY created_at ASC
        """
    ).fetchall()

    agent_done_counts = collections.Counter()
    subsection_done_counts = collections.Counter()
    writer_step_stats = []

    for r in done_runs:
        qid = r["id"]
        rows = conn.execute(
            """
            SELECT seq, event_type, data, created_at
            FROM dr_events
            WHERE query_id = ? AND event_type IN ('dr_agent_done', 'dr_writing_section', 'dr_critical_error')
            ORDER BY seq ASC
            """,
            (qid,),
        ).fetchall()
        for row in rows:
            try:
                d = json.loads(row["data"])
            except Exception:
                continue
            aid = d.get("agentId") or ""
            if row["event_type"] == "dr_agent_done":
                if re.match(r"^writer-section-\d+$", aid):
                    agent_done_counts[(qid, aid)] += 1
                    stats = d.get("stats") or {}
                    writer_step_stats.append(
                        {
                            "queryId": qid,
                            "agentId": aid,
                            "steps": stats.get("steps"),
                            "durationMs": stats.get("totalDurationMs"),
                        }
                    )
                elif aid.startswith("writer-section-"):
                    subsection_done_counts[(qid, aid)] += 1

    total_unique_sections = len(agent_done_counts)
    multi_done_sections = {f"{qid}:{aid}": cnt for (qid, aid), cnt in agent_done_counts.items() if cnt > 1}
    total_unique_subs = len(subsection_done_counts)
    multi_done_subs = {f"{qid}:{aid}": cnt for (qid, aid), cnt in subsection_done_counts.items() if cnt > 1}

    # Scan trace files generated since 2026-11-24
    trace_dir = REPO_ROOT / "data" / "traces"
    trace_pattern_counts = collections.Counter()
    trace_files_since_nov24 = 0
    if trace_dir.exists():
        for p in sorted(trace_dir.glob("*.trace.json")):
            if p.stat().st_mtime >= 1795478400 or "1795" in p.name or "1796" in p.name:
                trace_files_since_nov24 += 1
                txt = p.read_text(errors="replace")
                for pat in ("WriterCitationInvariantError", "preSummaryValidator", "missingCitation", "section_retry", "subsection"):
                    c = txt.count(pat)
                    if c:
                        trace_pattern_counts[pat] += c

    return {
        "doneRunsSince2026_11_24": len(done_runs),
        "uniqueWriterSectionAgents": total_unique_sections,
        "multiDoneSectionCount": len(multi_done_sections),
        "multiDoneShare": round(len(multi_done_sections) / total_unique_sections, 4) if total_unique_sections else 0,
        "multiDoneSections": multi_done_sections,
        "uniqueWriterSubAgents": total_unique_subs,
        "multiDoneSubAgents": multi_done_subs,
        "traceFilesRecent": trace_files_since_nov24,
        "tracePatternCounts": dict(trace_pattern_counts),
    }


def main() -> None:
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = open_ro_db(DB_PATH)
    result = {
        "drDiscoveryAttribution": analyze_dr_discovery_attribution(conn),
        "revisionFailureArchaeology": analyze_revision_failures_and_feedback(conn),
        "writerValidationRates": analyze_writer_validation_rates(conn),
    }
    OUT_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print("=== D1c DR DISCOVERY ATTRIBUTION ===")
    d1c = result["drDiscoveryAttribution"]
    print("Completed DR runs with search_online > 0:", d1c["completedRunsWithSearchOnline"])
    print("Totals:", d1c["totals"])
    print("find_similar cases across done DR runs:", len(d1c["findSimilarAllCases"]))
    for c in d1c["findSimilarAllCases"]:
        print(" ", c)
    print("get_references summary:", d1c["getReferencesAgentsSummary"])
    print("\n=== D2 REVISION FEEDBACK & ARCHAEOLOGY ===")
    rev = result["revisionFailureArchaeology"]
    print(
        f"Runs={rev['feedbackRunCountSince2026_11_15']}, Required={rev['totalRequiredIssues']}, CrossSection={rev['crossSectionRedundancyOrMultiSectionIssues']} ({rev['crossSectionShare']*100:.1f}%), AvgAffectedSections={rev['avgDistinctAffectedSections']}"
    )
    print("DB revision_discarded events:", len(rev["allRevisionDiscardedEventsInDb"]))
    for x in rev["allRevisionDiscardedEventsInDb"]:
        print(" ", x)
    print("daemon.log revision lines:", len(rev["daemonLog1208CuproptosisRevisionLines"]))
    print("\n=== D3 WRITER VALIDATION RATES ===")
    w = result["writerValidationRates"]
    print(
        f"DoneRuns={w['doneRunsSince2026_11_24']}, UniqueSectionAgents={w['uniqueWriterSectionAgents']}, MultiDone={w['multiDoneSectionCount']} ({w['multiDoneShare']*100:.1f}%), SubAgents={w['uniqueWriterSubAgents']}, MultiDoneSub={len(w['multiDoneSubAgents'])}"
    )
    print(f"Saved to {OUT_PATH}")


if __name__ == "__main__":
    main()
