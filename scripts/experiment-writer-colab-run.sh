#!/bin/bash
# Run one writing replay on a Colab GPU from this Mac: wait for a runtime, start the replay detached,
# watch it, download the outputs and release the runtime (idle runtimes burn compute units).
# Plan: docs/plans/2026-12-06-small-model-writing-and-inference-test.md.
#
# Usage: scripts/experiment-writer-colab-run.sh <GPU> <localOutDir> TAG=... QUERY_ID=... ENGINE=vllm MODEL=... \
#          SERVED=... BASE_MODEL=... MAX_LEN=... [SERVER_ARGS=...] [VLLM_SPEC=...] [REPLAY_SECONDS=...]
set -uo pipefail
GPU=$1
LOCAL_OUT=$2
shift 2
export PATH="$HOME/.local/bin:$PATH"
HERE=$(cd "$(dirname "$0")" && pwd)
TAG=""
ENV_ARGS=()
for kv in "$@"; do
  ENV_ARGS+=(--env "$kv")
  [ "${kv%%=*}" = TAG ] && TAG=${kv#*=}
done
[ -n "$TAG" ] || { echo "TAG= is required"; exit 2; }
NAME="w-$TAG"
mkdir -p "$LOCAL_OUT"
log() { echo "$(date +%H:%M:%S) $*" | tee -a "$LOCAL_OUT/colab-run.log"; }
# Run Python read from stdin on the runtime (exec only takes a file).
remote() {
  local f
  f=$(mktemp -t colab-exec).py
  cat >"$f"
  colab exec -s "$NAME" -f "$f" </dev/null 2>&1
  rm -f "$f" "${f%.py}"
}

# 1. A runtime: retry every 10 minutes for up to 3 hours.
for attempt in $(seq 1 18); do
  out=$(COLAB_CLI_REQUEST_TIMEOUT=600 timeout 900 colab new -s "$NAME" --gpu "$GPU" </dev/null 2>&1 | tail -1)
  log "attempt $attempt: $out"
  echo "$out" | grep -q READY && break
  colab stop -s "$NAME" </dev/null >/dev/null 2>&1
  [ "$attempt" -eq 18 ] && { log "no $GPU runtime after 18 attempts"; exit 1; }
  sleep 600
done

# 2. Start the replay. The Kaggle token goes up as a file, so it never appears in exec history.
echo 'import os; os.makedirs("/root/.kaggle", exist_ok=True)' | remote >/dev/null
colab upload -s "$NAME" "$HOME/.kaggle/access_token" /root/.kaggle/access_token </dev/null >/dev/null 2>&1
colab upload -s "$NAME" "$HERE/experiment-writer-container.sh" /content/experiment-writer-container.sh </dev/null >/dev/null 2>&1
colab exec -s "$NAME" -f "$HERE/experiment-writer-colab.py" "${ENV_ARGS[@]}" </dev/null 2>&1 | tail -2 | tee -a "$LOCAL_OUT/colab-run.log"

# 3. Watch every 5 minutes for up to 8 hours. Stop when the driver logs its end, when nothing has
#    grown for 30 minutes, or when the runtime cannot be reached three times in a row.
PROBE="import os,subprocess
o='/content/out/$TAG'
size=lambda f: os.path.getsize(f) if os.path.exists(f) else 0
tail=subprocess.run(['tail','-1',o+'/status.log'],capture_output=True,text=True).stdout.strip()
print('STATUS',tail,'|',size(o+'/fetch.log'),size(o+'/pip.log'),size(o+'/server.log'),size(o+'/replay.log'))"
last=""
stalled=0
unreachable=0
for _ in $(seq 1 96); do
  sleep 300
  line=$(echo "$PROBE" | remote | grep '^STATUS' | tail -1)
  if [ -z "$line" ]; then
    unreachable=$((unreachable + 1))
    log "runtime unreachable ($unreachable)"
    [ "$unreachable" -ge 3 ] && break
    continue
  fi
  unreachable=0
  log "$line"
  echo "$line" | grep -qE "[0-9] done \||server exited|never became ready|failed at line" && break
  if [ "$line" = "$last" ]; then stalled=$((stalled + 1)); else stalled=0; fi
  [ "$stalled" -ge 6 ] && { log "no progress for 30 minutes"; break; }
  last=$line
done

# 4. Bring the outputs home and release the runtime.
echo "import subprocess; subprocess.run(['tar','-czf','/content/out-$TAG.tgz','-C','/content/out','$TAG'])" | remote >/dev/null
colab download -s "$NAME" "/content/out-$TAG.tgz" "$LOCAL_OUT/out.tgz" </dev/null >/dev/null 2>&1 &&
  tar -xzf "$LOCAL_OUT/out.tgz" -C "$LOCAL_OUT" && log "outputs in $LOCAL_OUT/$TAG"
colab stop -s "$NAME" </dev/null 2>&1 | tail -1 | tee -a "$LOCAL_OUT/colab-run.log"
colab usage </dev/null 2>&1 | head -1 | tee -a "$LOCAL_OUT/colab-run.log"
