#!/usr/bin/env bash
set -euo pipefail
python3 tests/shell/check_environment.py --cpus 1
python3 tests/shell/check_environment.py --cpus 4 --no-build
