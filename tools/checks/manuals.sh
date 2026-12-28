#!/usr/bin/env bash
set -euo pipefail
python3 tests/shell/check_manuals.py --cpus 1
python3 tests/shell/check_manuals.py --cpus 4 --no-build
