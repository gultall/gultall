#!/usr/bin/env bash
set -euo pipefail
python3 tests/hardware/check_thinkpad_hardware.py --root "${1:-build/thinkpad-hardware}"
