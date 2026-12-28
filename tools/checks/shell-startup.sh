#!/usr/bin/env bash
set -euo pipefail
python3 tests/shell/check_shell.py --cpus 1 --startup-only
python3 tests/shell/check_shell.py --cpus 4 --startup-only --no-build
python3 tests/shell/check_shell.py --cpus 4 --startup-phase delay
python3 tests/shell/check_shell.py --cpus 4 --startup-phase failure
python3 tools/gultall.py build
