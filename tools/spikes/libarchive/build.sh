#!/usr/bin/env bash
set -eu
here=$(realpath "$(dirname "$0")")
cd "$here/../../.."
root=$PWD
sysroot=$(python3 -c 'import json,pathlib; print(pathlib.Path(json.load(open("build/gzip.elf.build.json"))["key"][0][-1]).parents[1])')
bash tools/archive_reader.sh "$sysroot" "$root/build/archive-spike/probe.elf" "$here/probe.c" "$here/readers.c"
