#!/usr/bin/env bash
set -euo pipefail
python3 -m unittest discover -s tools/tests -p 'test_man.py'
python3 -m unittest discover -s tools/tests -p 'test_keyboard_consumer.py'
python3 -m unittest discover -s tools/tests -p 'test_init_config.py'
python3 -m unittest discover -s tools/tests -p 'test_pager.py'
