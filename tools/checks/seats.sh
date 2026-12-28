#!/usr/bin/env bash
set -euo pipefail
python3 tests/kernel/check_seats.py --cpus 1
python3 tests/kernel/check_seats.py --cpus 4
