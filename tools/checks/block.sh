#!/usr/bin/env bash
set -euo pipefail
python3 tests/kernel/check_block.py
python3 tests/kernel/check_block.py --image build/gultall-fixture.img --cpus 4 --diskless
python3 tests/kernel/check_block_faults.py --image build/gultall-fixture.img
python3 tests/kernel/check_block.py --normal --cpus 4
