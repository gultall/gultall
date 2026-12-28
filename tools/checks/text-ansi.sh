#!/usr/bin/env bash
set -euo pipefail
python3 tests/shell/check_text_ansi.py --cpus 1
python3 tests/shell/check_text_ansi.py --cpus 4 --ps2 --no-build
