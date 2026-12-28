#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition 2024 --test tools/tests/native/board_games_test.rs -o build/board-games-test
build/board-games-test
