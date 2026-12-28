#!/usr/bin/env bash
set -euo pipefail
python3 tests/hardware/check_thinkpad_leds.py
python3 tests/hardware/check_thinkpad_leds.py --no-build --mixed --cpus 4
