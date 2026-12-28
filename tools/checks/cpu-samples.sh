#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition 2024 --test kernel/src/diagnostics/system_reports/cpu_samples.rs -o build/test-cpu-samples
build/test-cpu-samples
