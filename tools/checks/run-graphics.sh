#!/usr/bin/env bash
set -euo pipefail
python3 tools/gultall.py run --graphics --cpus "${1:-4}" --ram "${2:-4G}" --display "${3:-auto}"
