#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
python3 tools/test.py usb-bot
rustc --edition 2024 --test --extern gultall_core=build/usb-bot-test/debug/libgultall_core.rlib -L dependency=build/usb-bot-test/debug/deps tools/tests/native/usb_uas_test.rs -o build/test-usb-uas
build/test-usb-uas
