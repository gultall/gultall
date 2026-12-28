#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
clang -DGULTALL_SYSCALL_TEST -DGULTALL_GENERATED_COMMAND -Dpayload_main=utility_main -c userspace/commands/write.c -o build/write_errors.o
clang -DGULTALL_SYSCALL_TEST -Wall -Wextra -Werror tools/tests/native/command_errors.c userspace/commands/error_text.c build/write_errors.o -o build/write_errors
build/write_errors
clang -DGULTALL_SYSCALL_TEST -DGULTALL_GENERATED_COMMAND -Dpayload_main=utility_main -c userspace/commands/cp.c -o build/cp_errors.o
clang -DGULTALL_SYSCALL_TEST -DTEST_COPY -Wall -Wextra -Werror tools/tests/native/command_errors.c userspace/commands/error_text.c build/cp_errors.o -o build/cp_errors
build/cp_errors
