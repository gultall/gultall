#!/usr/bin/env bash
set -euo pipefail
mkdir -p build
rustc --edition=2024 --crate-type=rlib --crate-name gultall_syscall userspace/libraries/gultall.rs -o build/libgultall_card_test.rlib
rustc --edition=2024 --crate-type=rlib --crate-name gultall_text userspace/libraries/text.rs -o build/libgultall_card_text.rlib
rustc --edition=2024 --test --extern gultall_syscall=build/libgultall_card_test.rlib --extern gultall_text=build/libgultall_card_text.rlib tools/tests/native/card_games_test.rs -o build/card-games-test
build/card-games-test
