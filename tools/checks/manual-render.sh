#!/usr/bin/env bash
set -euo pipefail
python3 tests/shell/check_manual_render.py --cpus 1
python3 tests/shell/check_manual_render.py --cpus 4 --ps2 --no-build
