#!/usr/bin/env bash
set -euo pipefail
python3 tools/gultall.py qualify --single --cpus 1 --ram 128
python3 tools/gultall.py qualify --single --cpus 4 --ram 128
