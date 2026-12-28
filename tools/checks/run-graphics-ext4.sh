#!/usr/bin/env bash
set -euo pipefail
GULTALL_EXT4_DISK=00:07.0 python3 tools/gultall.py build --fixture
python3 tools/gultall.py run --fixture --graphics --cpus "${2:-4}" --ram "${3:-4G}" --display "${4:-auto}" --ext4-image "$1"
