#!/usr/bin/env bash
set -euo pipefail
python3 tests/kernel/check_virtio_keyboard.py --cpus 1
python3 tests/kernel/check_virtio_keyboard.py --cpus 4 --no-build
