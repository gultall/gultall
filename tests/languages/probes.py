"""Check the selected system volume before starting an interactive guest."""
from pathlib import Path
import subprocess
import tempfile

import disk_layout
from build.common import BUILD


def require_probe(image, name):
    with image.open("rb") as stream:
        _, system = disk_layout.system_partitions(disk_layout.read_layout(stream))
    BUILD.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=BUILD) as scratch:
        volume = disk_layout.extract_partition(image, system, Path(scratch) / "system.ext4")
        result = subprocess.run(["debugfs", "-R", f"stat /tests/{name}", volume],
                                capture_output=True, check=True)
        if b"Type: regular" not in result.stdout:
            raise SystemExit(f"{image} lacks /tests/{name}. Build a probe image with "
                             "'just build --profile test' and pass build/gultall-test.img.")
