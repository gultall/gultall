#!/usr/bin/env bash
set -euo pipefail
python3 tests/shell/check_shell.py --cpus 1
python3 tests/shell/check_shell.py --cpus 1 --startup-only --no-build
python3 tests/shell/check_shell.py --cpus 4 --startup-only --no-build
python3 tests/shell/check_shell.py --cpus 4 --no-build
python3 tests/shell/check_shell.py --cpus 1 --live-echo-only --no-build
python3 tests/shell/check_shell.py --cpus 4 --live-echo-only --no-build
python3 tests/shell/check_shell.py --cpus 1 --history-only --no-build
python3 tests/shell/check_shell.py --cpus 4 --history-only --no-build
python3 tests/shell/check_shell_clock.py
