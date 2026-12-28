#!/usr/bin/env bash
set -euo pipefail
cargo test --locked --manifest-path userspace/applications/pdf_viewer/renderer/Cargo.toml --target-dir build/host-pdf --release
