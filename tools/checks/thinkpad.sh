#!/usr/bin/env bash
set -euo pipefail
python3 tests/hardware/check_thinkpad.py
python3 tests/hardware/check_thinkpad.py --no-build --mixed --cpus 4
