"""Start one writing replay on a Colab runtime, detached, so `colab exec` returns at once.

Driven by scripts/experiment-writer-colab-run.sh, which first uploads the Kaggle token to
/root/.kaggle/access_token and the driver to /content/experiment-writer-container.sh, then runs
  colab exec -s <name> -f scripts/experiment-writer-colab.py --env TAG=... --env QUERY_ID=... ...
Progress: /content/out/<TAG>/status.log. Plan: docs/plans/2026-12-06-small-model-writing-and-inference-test.md.
"""

import os
import subprocess
from pathlib import Path

PKG_DIR = Path("/content/pkgsrc")
DATASET = "oscarlong/citemine-writer-data"

# The data package is shared through a private Kaggle dataset; the driver downloads it once per
# runtime (KAGGLE_DATASET), in the detached process, since exec gives up after 30 s without output.
os.chmod("/root/.kaggle/access_token", 0o600)
tag = os.environ["TAG"]
env = {
    **os.environ,
    "PKG_DIR": str(PKG_DIR),
    "KAGGLE_DATASET": DATASET,
    "WORK": "/content/work",
    "OUT": f"/content/out/{tag}",
}
Path(env["OUT"]).mkdir(parents=True, exist_ok=True)
proc = subprocess.Popen(
    ["bash", "/content/experiment-writer-container.sh"],
    env=env,
    stdout=open(f"{env['OUT']}/driver.log", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
print(f"started {tag}: pid {proc.pid}, progress in {env['OUT']}/status.log")
