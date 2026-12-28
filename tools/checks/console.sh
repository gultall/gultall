#!/usr/bin/env bash
set -euo pipefail
python3 tests/kernel/check_console.py --cpus 1
python3 tests/kernel/check_console.py --cpus 4 --ps2 --no-build
python3 tests/kernel/check_console.py --normal --cpus 4
