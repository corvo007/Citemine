#!/bin/bash
# Writing replay on a rented GPU (Colab / Kaggle): serve one candidate model locally and run
# scripts/resume-dr.ts --mode write against it, with the data built by experiment-writer-data.py.
# Plan: docs/plans/2026-12-06-small-model-writing-and-inference-test.md.
#
# Environment:
#   PKG_DIR      the data set: data.tar.zst, pkg/pkg/ (experiment-writer-bundle.mjs output), events-*.json, local-api-key.txt
#   WORK         scratch folder with room for the data and model weights
#   OUT          folder kept after the run (Kaggle: under /kaggle/working)
#   QUERY_ID     checkpointed run to replay;  TAG  label for this replay
#   ENGINE       vllm | llamacpp
#   MODEL        vllm: Hugging Face repo;  llamacpp: repo:quant for llama-server -hf
#   SERVED       model name CiteMine sends;  BASE_MODEL  id in model_capabilities.json
#   MAX_LEN      served context length (also written as the model's context window)
#   SERVER_ARGS  extra server flags (tool and reasoning parsers, etc.)
#   VLLM_SPEC    uv pip install arguments for vLLM (default: vllm)
#   REPLAY_SECONDS  stop the replay after this long (default 0: no limit), for timed throughput runs
#   KAGGLE_DATASET  (Colab) download PKG_DIR from this private Kaggle dataset when it is missing
set -euo pipefail
mkdir -p "$OUT" "$WORK" "$PKG_DIR"
log() { echo "$(date -u +%H:%M:%S) $*" | tee -a "$OUT/status.log"; }
trap 'log "failed at line $LINENO"' ERR
if [ ! -f "$PKG_DIR/data.tar.zst" ] && [ -n "${KAGGLE_DATASET:-}" ]; then
  log "fetch $KAGGLE_DATASET"
  pip install -q kaggle >"$OUT/fetch.log" 2>&1
  kaggle datasets download "$KAGGLE_DATASET" -p "$PKG_DIR" --unzip >>"$OUT/fetch.log" 2>&1
fi
KEY=$(cat "$PKG_DIR/local-api-key.txt")

log "hardware"
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader >"$OUT/hw.txt"
{ nproc; free -g | head -2; df -h "$WORK" | tail -1; } >>"$OUT/hw.txt"

log "node"
if ! node --version 2>/dev/null | grep -q '^v2[2-9]'; then
  NODE_TAR=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -o 'node-v[0-9.]*-linux-x64.tar.xz' | head -1)
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/$NODE_TAR" | tar -xJ -C "$WORK"
  export PATH="$WORK/${NODE_TAR%.tar.xz}/bin:$PATH"
fi
node --version >>"$OUT/hw.txt"

log "code"
# Kaggle unpacks pkg.tar.gz on upload into pkg/pkg/; macOS tar adds ._* attribute files, dropped here.
rm -rf "$WORK/pkg" && cp -r "$PKG_DIR/pkg/pkg" "$WORK/pkg" && find "$WORK/pkg" -name '._*' -delete
(cd "$WORK/pkg" && npm install --omit=dev --no-audit --no-fund >"$OUT/npm.log" 2>&1)

log "data"
command -v zstd >/dev/null || apt-get install -y -qq zstd >/dev/null
rm -rf "$WORK/data" && zstd -dc "$PKG_DIR/data.tar.zst" | tar -xf - -C "$WORK" && find "$WORK/data" -name '._*' -delete

log "server: $ENGINE $MODEL"
if [ "$ENGINE" = vllm ]; then
  # VLLM_SPEC may carry index flags, e.g. "-U vllm --torch-backend=auto --extra-index-url https://wheels.vllm.ai/nightly".
  # shellcheck disable=SC2086
  pip install -q uv && uv pip install --system -q ${VLLM_SPEC:-vllm} >"$OUT/pip.log" 2>&1
  python -c "import vllm; print('vllm', vllm.__version__)" >>"$OUT/hw.txt"
  # A model with a vision tower warms up its image encoder at startup, which this text-only replay
  # never uses; MM_LIMIT ('{"image":0,"video":0}') skips it. Kept out of SERVER_ARGS: that is split
  # on spaces without quote removal, and this value carries JSON quotes.
  MM_ARGS=()
  [ -n "${MM_LIMIT:-}" ] && MM_ARGS=(--limit-mm-per-prompt "$MM_LIMIT")
  # shellcheck disable=SC2086
  setsid nohup vllm serve "$MODEL" --host 127.0.0.1 --port 8000 --api-key "$KEY" --served-model-name "$SERVED" \
    --max-model-len "$MAX_LEN" --enable-prefix-caching --enable-auto-tool-choice "${MM_ARGS[@]}" $SERVER_ARGS \
    >"$OUT/server.log" 2>&1 &
else
  if [ ! -x "$WORK/llama.cpp/build/bin/llama-server" ]; then
    git clone -q --depth 1 https://github.com/ggml-org/llama.cpp "$WORK/llama.cpp"
    cmake -S "$WORK/llama.cpp" -B "$WORK/llama.cpp/build" -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=75 \
      -DLLAMA_CURL=ON >"$OUT/build.log" 2>&1
    cmake --build "$WORK/llama.cpp/build" --target llama-server -j "$(nproc)" >>"$OUT/build.log" 2>&1
  fi
  # shellcheck disable=SC2086
  setsid nohup "$WORK/llama.cpp/build/bin/llama-server" -hf "$MODEL" --host 127.0.0.1 --port 8000 --api-key "$KEY" \
    --alias "$SERVED" -c "$MAX_LEN" --jinja --metrics $SERVER_ARGS >"$OUT/server.log" 2>&1 &
fi
SERVER_PID=$!

# Weights download and load can take a while; give up after 60 minutes or when the server exits.
for _ in $(seq 1 360); do
  curl -sf -H "Authorization: Bearer $KEY" http://127.0.0.1:8000/v1/models >/dev/null && break
  kill -0 "$SERVER_PID" 2>/dev/null || { log "server exited, see server.log"; exit 1; }
  sleep 10
done
curl -sf -H "Authorization: Bearer $KEY" http://127.0.0.1:8000/v1/models >/dev/null || { log "server never became ready"; exit 1; }
log "server ready"

log "settings: $SERVED as $BASE_MODEL, context $MAX_LEN"
python3 - "$WORK/data" "$SERVED" "$BASE_MODEL" "$MAX_LEN" <<'EOF'
import json, sqlite3, sys
data, served, base, max_len = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
db = sqlite3.connect(f"{data}/app.db")
payload = json.loads(db.execute("select payload from settings where id = 1").fetchone()[0])
entry = payload["llmProviders"][0]["models"][0]
entry.update({"name": served, "model": served, "baseModel": base})
db.execute("update settings set payload = ? where id = 1", (json.dumps(payload, ensure_ascii=False),))
db.commit()
# Compaction triggers at 80% of the known window, so the window must be what is actually served.
caps_path = f"{data}/model_capabilities.json"
caps = json.load(open(caps_path))
matches = [m for m in caps["data"] if m.get("id") == base]
if not matches:
    sys.exit(f"{base} is not in model_capabilities.json")
matches[0]["context_length"] = max_len
json.dump(caps, open(caps_path, "w"))
EOF

# The events file only names the run; for a checkpoint packed without one, build it from the database.
EVENTS="$PKG_DIR/events-$QUERY_ID.json"
if [ ! -f "$EVENTS" ]; then
  EVENTS="$WORK/events-$QUERY_ID.json"
  python3 - "$WORK/data/app.db" "$QUERY_ID" "$EVENTS" <<'EOF'
import json, sqlite3, sys
db_path, query_id, events_path = sys.argv[1:]
row = sqlite3.connect(db_path).execute(
    "select q.question, c.data, c.stage from queries q join dr_checkpoints c on c.query_id = q.id where q.id = ?",
    (query_id,),
).fetchone()
if row is None or row[2] != "writing":
    sys.exit(f"{query_id}: no writing-stage checkpoint")
events = {"events": [], "queryId": query_id, "libraryId": json.loads(row[1])["libraryId"], "question": row[0]}
open(events_path, "w").write(json.dumps(events, ensure_ascii=False))
EOF
fi

log "replay $QUERY_ID as replay-$TAG"
start=$(date +%s)
set +e
(cd "$WORK/pkg" && CITEMINE_DATA_DIR="$WORK/data" TRACE=1 timeout "${REPLAY_SECONDS:-0}" node resume-dr.mjs \
  --events "$EVENTS" --query-id "$QUERY_ID" --mode write --output-query-id "replay-$TAG" \
  >"$OUT/replay.log" 2>&1)
code=$?
set -e
log "replay exit $code after $(($(date +%s) - start)) s"

curl -s -H "Authorization: Bearer $KEY" http://127.0.0.1:8000/metrics >"$OUT/server-metrics.txt" || true
python3 - "$WORK/data/app.db" "replay-$TAG" "$OUT" <<'EOF'
import json, sqlite3, sys
db_path, query_id, out = sys.argv[1:]
row = sqlite3.connect(db_path).execute(
    "select answer, status, cost, duration, timings, error_message from queries where id = ?", (query_id,)
).fetchone()
if row is None:
    sys.exit(f"no query row {query_id}")
answer, status, cost, duration, timings, error = row
open(f"{out}/report.md", "w").write(answer or "")
json.dump({"status": status, "cost": cost, "duration": duration, "timings": timings, "error": error},
          open(f"{out}/meta.json", "w"), indent=2)
# A timed run stops mid-way: keep the sections already written and each finished agent's token counts.
db = sqlite3.connect(db_path)
for event_type, name in (("dr_writing_section", "sections"), ("dr_agent_done", "agents")):
    with open(f"{out}/{name}.jsonl", "w") as f:
        for (data,) in db.execute(
            "select data from dr_events where query_id = ? and event_type = ? order by seq", (query_id, event_type)
        ):
            f.write(data + "\n")
print(status, duration)
EOF
log "done"
