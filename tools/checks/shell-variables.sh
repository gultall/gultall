#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
clang -DGULTALL_SYSCALL_TEST -g -fsanitize=address,undefined -Wall -Wextra -Werror tools/tests/native/shell_variables_unit.c userspace/commands/shell/{lexer,parser,expand,execute,variables,export,unset,cd,help,exit}.c -o build/shell_variables_unit
ASAN_OPTIONS=detect_leaks=0 build/shell_variables_unit
