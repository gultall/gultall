#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition 2024 --test kernel/src/drivers/display/panel_backlight/policy.rs -o build/test-m44-panel
build/test-m44-panel
