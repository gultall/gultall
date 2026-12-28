#!/usr/bin/env bash
# Install the x86-64 Linux host tools. Run as your normal login user.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ $(uname -m) != x86_64 || $EUID == 0 ]]; then
    echo 'Use a regular user with sudo on x86-64 Linux.' >&2
    exit 1
fi
. /etc/os-release
common=(git just python3 clang llvm lld meson ninja-build cmake make m4 patch bison
        mtools e2fsprogs binutils gzip tar unzip ca-certificates perl)
case "$ID:$VERSION_ID" in
    fedora:45)
        if ! command -v curl >/dev/null; then sudo dnf install -y curl-minimal; fi
        sudo dnf install -y "${common[@]}" xz python3-pillow gcc-c++ qemu-system-x86 edk2-ovmf tzdata
        ;;
    ubuntu:26.04|ubuntu:26.10)
        sudo apt-get update
        sudo apt-get -o DPkg::Lock::Timeout=300 install -y --no-install-recommends \
            "${common[@]}" curl xz-utils python3-pil python3-venv libclang-rt-dev build-essential \
            qemu-system-x86 qemu-system-gui ovmf tzdata
        if [[ $VERSION_ID == 26.04 ]]; then
            # Use the wheel that includes FreeType 2.14.3 for the terminal masks.
            if [[ ! -x build/venv/bin/python3 ]]; then python3 -m venv build/venv; fi
            build/venv/bin/python3 -m pip install --only-binary=:all: Pillow==12.3.0
        fi
        ;;
    *) echo "Unsupported host $PRETTY_NAME" >&2; exit 1 ;;
esac
source tools/setup/env.sh
if ! command -v rustup >/dev/null; then
    installer=$(mktemp)
    trap 'rm -f "$installer"' EXIT
    curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs -o "$installer"
    sh "$installer" -y --profile minimal --default-toolchain none
fi
rustup toolchain install --profile minimal --no-self-update
rustc --version
cargo clippy --version
mkdir -p build
python3 tools/generate_terminal_font.py build
echo "Run source tools/setup/env.sh in your shell before building."
