#!/usr/bin/env python3
"""Qualify production storage commands and the block ioctl ABI in a booted guest."""

import argparse
from pathlib import Path

import expected_version
import gultall
from tests.storage import check_repair
from tests.storage import check_gpt

VERSION = expected_version.LABEL


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", type=Path, default=gultall.BUILD / "gultall-system.img")
    parser.add_argument("--probe-image", type=Path, required=True,
                        help="image built with GULTALL_NVME_CONTROL_TESTS=1 and GULTALL_REPAIR_TESTS=1")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="kvm")
    args = parser.parse_args()
    output, image, probe = args.output.resolve(), args.image.resolve(), args.probe_image.resolve()

    check_gpt.run(output / "gpt", image, args.accel, probe,
                     version=VERSION, require_ioctl=True)
    filesystem = output / "filesystem"
    filesystem.mkdir()
    check_repair.run_checks(filesystem, image, args.accel, version=VERSION)
    check_repair.run_abi_probe(filesystem, probe, args.accel, version=VERSION)


if __name__ == "__main__":
    main()
