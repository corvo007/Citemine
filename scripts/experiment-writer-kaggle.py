"""Push one writing replay to Kaggle (GPU T4 x2) as a script kernel that mounts the private data set.

The kernel inlines scripts/experiment-writer-container.sh, runs it with the given settings, keeps every
output under /kaggle/working/out, and always exits 0 so the version ends COMPLETE (lesson #83).
Plan: docs/plans/2026-12-06-small-model-writing-and-inference-test.md.

Usage: python3 scripts/experiment-writer-kaggle.py <workDir> TAG=... QUERY_ID=... ENGINE=llamacpp MODEL=... \
         SERVED=... BASE_MODEL=... MAX_LEN=... [SERVER_ARGS=...]
Then: kaggle kernels push -p <workDir>
"""

import json
import sys
from pathlib import Path

DATASET = "oscarlong/citemine-writer-data"
work = Path(sys.argv[1])
settings = dict(arg.split("=", 1) for arg in sys.argv[2:])
for required in ("TAG", "QUERY_ID", "ENGINE", "MODEL", "SERVED", "BASE_MODEL", "MAX_LEN"):
    if required not in settings:
        sys.exit(f"missing {required}=")
settings.setdefault("SERVER_ARGS", "")
slug = f"citemine-writer-{settings['TAG']}".lower().replace(".", "-").replace("_", "-")
driver = (Path(__file__).parent / "experiment-writer-container.sh").read_text()

kernel = f'''import glob, os, subprocess, sys
driver = {driver!r}
open("/kaggle/working/driver.sh", "w").write(driver)
data_files = glob.glob("/kaggle/input/**/data.tar.zst", recursive=True)
if not data_files:
    print("data set not mounted"); sys.exit(0)
env = {{**os.environ, **{settings!r},
        "PKG_DIR": os.path.dirname(data_files[0]),
        "WORK": "/tmp/work",
        "OUT": "/kaggle/working/out"}}
code = subprocess.run(["bash", "/kaggle/working/driver.sh"], env=env).returncode
print("driver exit", code)
'''

work.mkdir(parents=True, exist_ok=True)
(work / "kernel.py").write_text(kernel)
(work / "kernel-metadata.json").write_text(
    json.dumps(
        {
            "id": f"oscarlong/{slug}",
            "title": slug,
            "code_file": "kernel.py",
            "language": "python",
            "kernel_type": "script",
            "is_private": True,
            "enable_gpu": True,
            "enable_internet": True,
            "machine_shape": "NvidiaTeslaT4",
            "dataset_sources": [DATASET],
            "competition_sources": [],
            "kernel_sources": [],
        },
        indent=2,
    )
)
print(f"kernel oscarlong/{slug} written to {work}")
