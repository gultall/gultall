#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
clang -std=c17 -Wall -Wextra -Werror -fsanitize=address,undefined -ffunction-sections -fdata-sections -Wl,--gc-sections tools/tests/native/pointerdemo_unit.c -o build/pointerdemo-unit
ASAN_OPTIONS=detect_leaks=0 build/pointerdemo-unit
cargo test -p gultall-core input::tests
