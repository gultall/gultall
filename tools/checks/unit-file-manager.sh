#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
python3 tools/test.py find-window
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib userspace/applications/file_manager/file_manager.rs -o build/ui-test/file-manager-test
build/ui-test/file-manager-test
rustc --edition=2024 --test userspace/libraries/document_open_wire.rs -o build/ui-test/document-open-wire-test
build/ui-test/document-open-wire-test
