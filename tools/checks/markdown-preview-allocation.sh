#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
clang -g -O1 -fsanitize=address,undefined -DMD4C_HOST_TEST -DMD4C_TEST_ALLOCATIONS userspace/libraries/markdown_preview/parser.c tools/tests/native/markdown_preview_alloc_test.c -o build/markdown-preview-allocation-test
build/markdown-preview-allocation-test
