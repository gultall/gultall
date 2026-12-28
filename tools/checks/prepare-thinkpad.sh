#!/usr/bin/env bash
set -euo pipefail
python3 tests/hardware/check_prepare_thinkpad.py --output "${1:-build/thinkpad-hardware}"
