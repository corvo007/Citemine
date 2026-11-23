#!/bin/bash
# Run MinerU 4 `basic` tier on every PDF in $1, one process per file, Markdown into $2; times into $2/times.json.
set -u
PDF_DIR=$1 OUT=$2 BIN=$(dirname "$0")/venv-mineru/bin/mineru-kit
mkdir -p "$OUT"
echo "{" > "$OUT/times.json.part"
first=1
for f in "$PDF_DIR"/*.pdf; do
  id=$(basename "$f" .pdf)
  [ -s "$OUT/$id.md" ] && continue
  t0=$(python3 -c 'import time; print(time.time())')
  "$BIN" parse "$f" -o "$OUT/$id.md" --tier basic > "$OUT/$id.log" 2>&1
  rc=$?
  t1=$(python3 -c 'import time; print(time.time())')
  secs=$(python3 -c "print(round($t1-$t0,1))")
  echo "$id rc=$rc ${secs}s"
  [ $first = 1 ] || echo "," >> "$OUT/times.json.part"
  echo "\"$id\": $secs" >> "$OUT/times.json.part"
  first=0
done
echo "}" >> "$OUT/times.json.part"
mv "$OUT/times.json.part" "$OUT/times.json"
