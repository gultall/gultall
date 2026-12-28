#!/usr/bin/env bash
set -euo pipefail
python3 tools/gultall.py build --fixture "${1:---firmware-desktop}"
