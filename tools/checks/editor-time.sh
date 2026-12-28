#!/usr/bin/env bash
set -euo pipefail
python3 tests/boot/check_boot_time.py --editor-only "$@"
