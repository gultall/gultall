#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
CARGO_PROFILE_DEV_PANIC=unwind cargo build -p gultall-core --target-dir build/usb-bot-test
rustc --edition 2024 --test --extern gultall_core=build/usb-bot-test/debug/libgultall_core.rlib -L dependency=build/usb-bot-test/debug/deps tools/tests/native/usb_hub_ownership_test.rs -o build/test-usb-hub-ownership
build/test-usb-hub-ownership
