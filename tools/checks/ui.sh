#!/usr/bin/env bash
set -euo pipefail
mkdir -p build/ui-test
rustc --edition=2024 --crate-type=rlib --crate-name gultall_syscall userspace/libraries/gultall.rs -o build/ui-test/libgultall_syscall.rlib
rustc --edition=2024 --crate-type=rlib --crate-name gultall_text userspace/libraries/text.rs -o build/ui-test/libgultall_text.rlib
rustc --edition=2024 --crate-type=rlib --crate-name gultall_settings --cfg gultall_host_test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib userspace/libraries/settings.rs -o build/ui-test/libgultall_settings.rlib
rustc --edition=2024 --crate-type=rlib --crate-name gultall_ui --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib -L dependency=build/ui-test userspace/libraries/ui.rs -o build/ui-test/libgultall_ui.rlib
rustc --edition=2024 --test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib -L dependency=build/ui-test --extern gultall_settings=build/ui-test/libgultall_settings.rlib userspace/libraries/ui.rs -o build/ui-test/dialog-tests
build/ui-test/dialog-tests
rustc --edition=2024 --test --cfg ui_shared --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib -L dependency=build/ui-test --extern gultall_settings=build/ui-test/libgultall_settings.rlib userspace/libraries/ui.rs -o build/ui-test/shared-dialog-tests
build/ui-test/shared-dialog-tests
