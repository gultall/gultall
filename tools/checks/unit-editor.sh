#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
python3 tools/test.py ui
rustc --edition=2024 --test userspace/libraries/text.rs -o build/ui-test/text-raster-test
build/ui-test/text-raster-test
rustc --edition=2024 --crate-type=rlib --crate-name unicode_segmentation vendor/unicode-segmentation/src/lib.rs -o build/ui-test/libunicode_segmentation.rlib
clang -std=c11 -fPIC -Wall -Wextra -Werror -DMD4C_HOST_TEST -c userspace/libraries/markdown_preview/parser.c -o build/ui-test/markdown-preview-parser.o
python3 tools/editor_oniguruma.py build/ui-test
clang -std=c11 -Wall -Wextra -Werror -Ibuild/ui-test/oniguruma-6.9.10/src tools/tests/native/editor_oniguruma_alloc_test.c build/ui-test/libeditor_oniguruma.a -Wl,--wrap=malloc,--wrap=calloc,--wrap=realloc,--wrap=free -o build/ui-test/editor-oniguruma-alloc-test
build/ui-test/editor-oniguruma-alloc-test
rustc --edition=2024 --test -L native=build/ui-test -l static=editor_oniguruma -C link-arg=build/ui-test/markdown-preview-parser.o -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib --extern unicode_segmentation=build/ui-test/libunicode_segmentation.rlib userspace/applications/editor/editor.rs -o build/ui-test/editor-test
build/ui-test/editor-test
