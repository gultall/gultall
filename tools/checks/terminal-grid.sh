#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition=2024 --test tools/tests/native/terminal_grid_test.rs -o build/terminal-grid-test
build/terminal-grid-test
