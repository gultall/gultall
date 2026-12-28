#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
clang -DGULTALL_SYSCALL_TEST -g -fsanitize=address,undefined -Wall -Wextra -Werror tools/tests/native/shell_unit.c userspace/commands/shell/lexer.c userspace/commands/shell/parser.c userspace/commands/shell/expand.c -o build/shell_unit
ASAN_OPTIONS=detect_leaks=0 build/shell_unit
