#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
python3 tools/test.py ui
gzip -dc vendor/wuffs/wuffs-v0.4.0-alpha.12.c.gz > build/ui-test/wuffs-v0.4.c
clang -c -fPIC -DGULTALL_IMAGE_HOST -I build/ui-test userspace/libraries/image_decode.c -o build/ui-test/paint-image-decode.o
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib -C link-arg=build/ui-test/paint-image-decode.o userspace/applications/paint/paint.rs -o build/ui-test/paint-test
build/ui-test/paint-test
