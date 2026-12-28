"""Guest checks use the host's version input, never the guest's own report.

For an image built elsewhere set GULTALL_VERSION_CONFIG to its original
version.jsonc. Snapshot the input before starting any guest scenarios.
"""
import os
from pathlib import Path

import gultall


CONFIG = Path(os.environ.get("GULTALL_VERSION_CONFIG", gultall.ROOT / "config/version.jsonc"))
RAW = CONFIG.read_bytes() if CONFIG.exists() else b""
LABEL = gultall.version_label(RAW) or "Version unknown"
RELEASE = gultall.kernel_release(LABEL)
