#!/usr/bin/env bash
set -euo pipefail
python3 tests/kernel/check_compositor.py
python3 tests/kernel/check_graphics_input.py
