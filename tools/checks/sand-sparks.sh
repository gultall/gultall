#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition 2024 --test -O tools/tests/native/sand_sparks_test.rs -o build/sand-sparks-test
build/sand-sparks-test
