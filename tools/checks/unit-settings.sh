#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition=2024 --crate-type=rlib --crate-name gultall_syscall userspace/libraries/gultall.rs -o build/libgultall_settings_test_syscall.rlib
rustc --edition=2024 --test --extern gultall_syscall=build/libgultall_settings_test_syscall.rlib userspace/libraries/settings.rs -o build/settings-test
build/settings-test
