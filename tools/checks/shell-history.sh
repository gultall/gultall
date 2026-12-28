#!/usr/bin/env bash
set -euo pipefail
python3 tests/shell/check_shell.py --cpus 1 --history-only
python3 tests/shell/check_shell.py --cpus 4 --history-only --no-build
