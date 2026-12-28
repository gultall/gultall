#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition=2024 --crate-type=rlib --crate-name gultall_syscall userspace/libraries/gultall.rs -o build/libgultall_calculator_test_syscall.rlib
rustc --edition=2024 --crate-type=rlib --crate-name gultall_text userspace/libraries/text.rs -o build/libgultall_calculator_test_text.rlib
rustc --edition=2024 --test --extern gultall_syscall=build/libgultall_calculator_test_syscall.rlib --extern gultall_text=build/libgultall_calculator_test_text.rlib userspace/applications/calculator/calculator.rs -o build/calculator-test
build/calculator-test
