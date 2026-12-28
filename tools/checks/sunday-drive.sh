#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition=2024 --test tools/tests/native/sunday_drive_test.rs -o build/sunday-drive-test
build/sunday-drive-test
