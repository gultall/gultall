"""Shared host paths, process invocation and parallelism limits."""
import os
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / "build"
SYSTEM_IMAGE = BUILD / "gultall-system.img"
FIXTURE_IMAGE = "gultall-fixture.img"
FIXTURE_PORT = "0a.0"
LEGACY_DESKTOP_FIXTURES = ROOT / "tools/fixtures/desktop"
FIRMWARE = Path(os.environ.get("GULTALL_OVMF", "/usr/share/edk2/ovmf/OVMF_CODE.fd"))

def call(args, **kwargs):
    subprocess.run(list(map(str, args)), cwd=ROOT, check=True, **kwargs)

def available_cpus():
    return len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count() or 1


def build_jobs():
    jobs = int(os.environ.get("GULTALL_BUILD_JOBS", min(8, available_cpus())))
    if jobs < 1:
        raise ValueError("GULTALL_BUILD_JOBS must be positive")
    return jobs


def native_jobs():
    if "GULTALL_BUILD_JOBS" in os.environ:
        return build_jobs()
    # Allow 2 GiB per C++ compilation and reserve 4 GiB for linking.
    try:
        memory = next(int(line.split()[1]) * 1024 for line in Path("/proc/meminfo").read_text().splitlines()
                      if line.startswith("MemAvailable:"))
    except (OSError, StopIteration, ValueError):
        return build_jobs()
    cgroup = Path("/sys/fs/cgroup")
    try:
        limit = int((cgroup / "memory.max").read_text())
        memory = min(memory, limit - int((cgroup / "memory.current").read_text()))
    except (OSError, ValueError):
        pass
    return max(1, min(available_cpus(), (memory - (4 << 30)) // (2 << 30)))
