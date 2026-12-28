#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition 2024 --crate-type=rlib --crate-name gultall_syscall userspace/libraries/gultall.rs -o build/libgultall_shell_host_syscall.rlib
rustc --edition 2024 --crate-type=rlib --crate-name gultall_settings --extern gultall_syscall=build/libgultall_shell_host_syscall.rlib userspace/libraries/settings.rs -o build/libgultall_shell_host_settings.rlib
clang -fPIC -c userspace/commands/error_text.c -o build/shell_host_error_text.o
rustc --edition 2024 --test -C link-arg=build/shell_host_error_text.o --extern gultall_syscall=build/libgultall_shell_host_syscall.rlib --extern gultall_settings=build/libgultall_shell_host_settings.rlib -L dependency=build userspace/commands/shell/shell.rs -o build/shell_rust_test
build/shell_rust_test
