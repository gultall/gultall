#!/usr/bin/env bash
set -euo pipefail
python3 tests/kernel/check_graphics_faults.py
python3 tests/kernel/check_graphics_input.py
python3 tests/kernel/check_graphics.py
python3 tests/kernel/check_graphics.py --no-build --text-only
