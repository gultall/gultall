#!/usr/bin/env bash
set -euo pipefail
python3 tests/boot/check_startup.py --cpus 1
python3 tests/boot/check_startup.py --cpus 4
