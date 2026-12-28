#!/usr/bin/env bash
set -euo pipefail
python3 -m unittest discover -s tools/tests -p 'test_markdown.py'
python3 -m unittest discover -s tools/tests -p 'test_man.py'
python3 -m unittest discover -s tools/tests -p 'test_manual_render.py'
