#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition 2024 --crate-type=rlib --crate-name gultall_syscall userspace/libraries/gultall.rs -o build/libgultall_greeter_test_syscall.rlib
rustc --edition 2024 --crate-type=rlib --crate-name gultall_text userspace/libraries/text.rs -o build/libgultall_greeter_test_text.rlib
rustc --edition 2024 --crate-type=rlib --crate-name gultall_settings --extern gultall_syscall=build/libgultall_greeter_test_syscall.rlib userspace/libraries/settings.rs -o build/libgultall_greeter_test_settings.rlib
rustc --edition 2024 --test --extern gultall_settings=build/libgultall_greeter_test_settings.rlib --extern gultall_syscall=build/libgultall_greeter_test_syscall.rlib --extern gultall_text=build/libgultall_greeter_test_text.rlib userspace/desktop/greeter/greeter.rs -o build/greeter-input-test
build/greeter-input-test
