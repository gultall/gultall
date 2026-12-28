#!/usr/bin/env bash
set -euo pipefail
unset GULTALL_PERF_PROFILE GULTALL_PERF_KERNEL_BENCH; case "$1" in \
    normal) ;; \
    trace) export GULTALL_PERF_PROFILE=1 ;; \
    kernel) export GULTALL_PERF_KERNEL_BENCH=1 ;; \
    *) printf 'Expected normal, trace or kernel\n' >&2; exit 2 ;; \
esac; python3 tools/gultall.py build --system --system-image "$2"
