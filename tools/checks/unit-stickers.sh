#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
python3 tools/test.py unit-paint
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib -C link-arg=build/ui-test/paint-image-decode.o userspace/applications/stickers/stickers.rs -o build/ui-test/stickers-test
build/ui-test/stickers-test
