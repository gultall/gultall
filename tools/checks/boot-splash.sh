#!/usr/bin/env bash
set -euo pipefail
python3 tests/boot/check_boot_splash.py build/gultall-system.img "$@"
