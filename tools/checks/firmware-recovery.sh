#!/usr/bin/env bash
set -euo pipefail
python3 tests/kernel/check_seats.py --mode recovery --cpus "${1:-4}"
