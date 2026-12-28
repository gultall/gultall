#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition 2024 --test kernel/src/firmware/smbios/table.rs -o build/m43d-parser
build/m43d-parser
