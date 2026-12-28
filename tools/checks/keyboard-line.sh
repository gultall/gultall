#!/usr/bin/env bash
set -euo pipefail
python3 tests/kernel/check_keyboard_line.py --cpus 1
python3 tests/kernel/check_keyboard_line.py --cpus 4 --no-build
