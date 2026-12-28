#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
clang -DGULTALL_SYSCALL_TEST -g -fsanitize=address,undefined -Wall -Wextra -Werror tools/tests/native/environment_unit.c -o build/environment_unit
ASAN_OPTIONS=detect_leaks=0 build/environment_unit
