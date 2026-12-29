#!/usr/bin/env bash
set -euo pipefail
root=$PWD
here=$root/userspace/libexec/archive
sysroot=$1
target=$2
shift 2
main=("$@")
mkdir -p build/archive-spike
script=$(realpath "$0")
cd build/archive-spike
# Keep the probe and system builds separate, including their entry points.
key=$(sha256sum "$script" "$here"/* "${main[@]}" "$root"/vendor/zlib/* "$sysroot/lib/libc.a" "$sysroot/lib/crt1.o" "$root/userspace/runtime/mlibc.ld" | sha256sum)
if [[ -f $target && -f $target.key && $(cat "$target.key") == "$key" && -f ../archive-notices ]]; then
    exit 0
fi
fetch() {
    local file=${1##*/}
    if ! test -f "$file"; then
        curl -fsSL "$1" -o "$file.part"
        mv "$file.part" "$file"
    fi
    echo "$2  $file" | sha256sum -c -
    tar -xf "$file"
}
fetch https://www.libarchive.org/downloads/libarchive-3.8.12.tar.gz \
    6f7a14d9988277aa115ef9b6c83a4aaae8e0ff0aa5861ed1e743dbd81f4d7454
fetch https://sourceware.org/pub/bzip2/bzip2-1.0.8.tar.gz \
    ab5a03176ee106d3f0fa90e381da478ddae405918153cca248e682cd0c4a2269
fetch https://github.com/tukaani-project/xz/releases/download/v5.8.2/xz-5.8.2.tar.gz \
    ce09c50a5962786b83e5da389c90dd2c15ecd0980a258dd01f70f9e7ce58a8f1
fetch https://github.com/facebook/zstd/releases/download/v1.5.7/zstd-1.5.7.tar.gz \
    eb33e51f49a15e023950cd7825ca74a4a2b43db8354825ac24fc1b7ee09e6fa3
fetch https://github.com/lz4/lz4/releases/download/v1.10.0/lz4-1.10.0.tar.gz \
    537512904744b35e232912055ccf8ec66d768639ff3abe5788d90d792ec5f48b

flags=(-target x86_64-none-elf -Os -fno-stack-protector -fno-pic -mno-red-zone
       -ffunction-sections -fdata-sections -fno-builtin -D_GNU_SOURCE -I"$sysroot/include")
cmake -S xz-5.8.2 -B xz-build -DCMAKE_SYSTEM_NAME=Generic -DCMAKE_C_COMPILER=clang \
    -DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY -DCMAKE_C_FLAGS="${flags[*]}" \
    -DXZ_THREADS=no -DXZ_NLS=OFF -DXZ_CLMUL_CRC=OFF -DXZ_ENCODERS= -DXZ_MICROLZMA_ENCODER=OFF -DBUILD_TESTING=OFF
cmake --build xz-build --target liblzma -j8
src=libarchive-3.8.12/libarchive
sources=(
    "$src"/archive_{acl,crc32,check_magic,cryptor,entry,entry_sparse,entry_xattr,hmac,options,ppmd7,ppmd8,rb,time}.c
    "$src"/archive_{read,read_add_passphrase,read_open_fd,string,string_sprintf,util,virtual}.c
    "$src"/archive_{blake2s_ref,blake2sp_ref,pack_dev,entry_copy_stat,entry_link_resolver}.c
    "$src"/archive_read_support_filter_{none,gzip,bzip2,xz,zstd,lz4,compress,uu,rpm}.c
    "$src"/archive_read_support_format_{zip,tar,ar,cpio,7zip,cab,iso9660,lha,rar,rar5,warc,mtree,raw,empty}.c
    "$root"/vendor/zlib/{adler32,crc32,inffast,inflate,inftrees,zutil}.c
    bzip2-1.0.8/{bzlib,crctable,decompress,huffman,randtable}.c
    zstd-1.5.7/lib/common/{debug,entropy_common,error_private,fse_decompress,xxhash,zstd_common}.c
    zstd-1.5.7/lib/decompress/*.c lz4-1.10.0/lib/lz4.c "${main[@]}" "$here/formats.c"
)
objects=("${sources[@]##*/}")
clang -c "${flags[@]}" -DZSTD_DISABLE_ASM -DZSTD_LEGACY_SUPPORT=0 -DHAVE_CONFIG_H \
    -I"$here" -I"$src" -I"$root/vendor/zlib" -Ibzip2-1.0.8 -Ixz-5.8.2/src/liblzma/api \
    -Izstd-1.5.7/lib -Ilz4-1.10.0/lib "${sources[@]}"
clang -c "${flags[@]}" -DHAVE_CONFIG_H -I"$here" "$src/xxhash.c" -o archive_xxhash.o
ld.lld --gc-sections -T "$root/userspace/runtime/mlibc.ld" -o "$target" "$sysroot/lib/crt1.o" \
    "${objects[@]/%.c/.o}" archive_xxhash.o xz-build/liblzma.a "$sysroot/lib/libc.a"
cat libarchive-3.8.12/COPYING bzip2-1.0.8/LICENSE xz-5.8.2/COPYING.0BSD zstd-1.5.7/LICENSE lz4-1.10.0/lib/LICENSE "$root/vendor/zlib/LICENSE" > ../archive-notices
# Keep notices for the individual compilation units as well as the release.
for unit in "$src"/*.h "${sources[@]}"; do
    if [[ $unit == "$src"/* ]]; then
        awk '/^[[:space:]]*#/ {exit} {print}' "$unit" >> ../archive-notices
    fi
done
echo "$key" > "$target.key"
