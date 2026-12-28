# Build the bootable GPT disk. Rebuilding initializes fresh volumes.
[positional-arguments]
build *options:
    python3 tools/gultall.py build "$@"

# Build the standard system disk.
build-system: build

# Boot a disk with the interactive QEMU launcher.
[positional-arguments]
run cpu="4" ram="4G" display="auto":
    python3 tools/gultall.py run --cpus "$1" --ram "$2" --display "$3"

alias run-system := run

# Build and flash a whole USB disk after interactive confirmation.
[positional-arguments]
flash device:
    python3 tools/flash_gultall.py "$1"

# Flash an existing image after interactive confirmation.
[positional-arguments]
flash-image device image:
    python3 tools/flash_gultall.py "$1" --image "$2"

# Run host checks, or choose a suite with `just test --list`.
[positional-arguments]
test *args:
    python3 tools/test.py "$@"
