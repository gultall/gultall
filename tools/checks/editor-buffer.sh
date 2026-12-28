#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition=2024 --crate-type=rlib --crate-name gultall_syscall userspace/libraries/gultall.rs -o build/libgultall_editor_test.rlib
rustc --edition=2024 --crate-type=rlib --crate-name unicode_segmentation vendor/unicode-segmentation/src/lib.rs -o build/libunicode_segmentation_test.rlib
rustc --edition=2024 --test --extern gultall_syscall=build/libgultall_editor_test.rlib --extern unicode_segmentation=build/libunicode_segmentation_test.rlib tools/tests/native/editor_buffer_test.rs -o build/editor-buffer-test
build/editor-buffer-test
