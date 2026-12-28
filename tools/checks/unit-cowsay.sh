#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition 2024 --test vendor/rust-cowsay/render.rs -o build/cowsay_test
build/cowsay_test
