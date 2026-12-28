#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
clang -DGULTALL_SYSCALL_TEST -g -fsanitize=address,undefined -Wall -Wextra -Werror tools/tests/native/shell_prompt_unit.c userspace/commands/shell/prompt.c -o build/shell_prompt_unit
ASAN_OPTIONS=detect_leaks=0 build/shell_prompt_unit
