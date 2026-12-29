"""Decode selected samples from the pinned libarchive test suite."""
import binascii
import bz2
import gzip
import io
import lzma
import tarfile

SAMPLES = {
    "ar": "ar.ar",
    "cab": "cab_2.cab",
    "cpio": "cpio_bin_le.cpio",
    "iso": "iso_joliet_rockridge.iso.Z",
    "lha": "lha_lh6.lzh",
    "rar": "rar_compress_normal.rar",
    "rar5": "rar5_compressed.rar",
    "rpm": "cpio_svr4_gzip_rpm.rpm",
    "warc": "warc.warc",
    "zip64": "zip_zip64a.zip",
    "7lzma": "7zip_lzma1.7z",
    "7lzma2": "7zip_lzma2.7z",
    "7zstd": "7zip_zstd.7z",
    "7bz": "7zip_bzip2.7z",
    "7def": "7zip_deflate.7z",
    "zipbz": "zip_bzip2.zipx",
    "ziplzma": "zip_lzma.zipx",
    "zipxz": "zip_xz_multi.zipx",
    "zipzstd": "zip_zstd.zipx",
    "zipppmd": "zip_ppmd8.zipx",
    "bz": "compat_bzip2_1.tbz",
    "xz": "compat_xz_1.txz",
    "zstd": "compat_zstd_1.tar.zst",
    "lz4": "compat_lz4_1.tar.lz4",
    "lzip": "compat_lzip_1.tlz",
    "lzma": "compat_lzma_1.tlz",
}


def samples(base, out):
    tests = base / "libarchive-3.8.12/libarchive/test"
    for name, sample in SAMPLES.items():
        prefix = "test_" if sample.startswith("compat_") else "test_read_format_"
        lines = (tests / (prefix + sample + ".uu")).read_bytes().splitlines()
        start = next(i for i, line in enumerate(lines) if line.startswith(b"begin "))
        data = b"".join(binascii.a2b_uu(line) for line in lines[start + 1:lines.index(b"end")])
        (out / name).write_bytes(data)
    (out / "mtree").write_bytes(b"#mtree\n./sample type=file size=0\n")
    (out / "uu").write_bytes((tests / "test_read_format_ar.ar.uu").read_bytes())
    payload = b"abcd" * 20000
    (out / "empty").write_bytes(b"")
    (out / "rawgz").write_bytes(gzip.compress(payload, mtime=0))
    (out / "rawxz").write_bytes(lzma.compress(payload))
    (out / "rawbz").write_bytes(bz2.compress(payload))
    for name, variant in [("pax", tarfile.PAX_FORMAT), ("gnu", tarfile.GNU_FORMAT)]:
        with tarfile.open(out / name, "w", format=variant) as tar:
            info = tarfile.TarInfo("dir/" + "long" * 40)
            info.size = len(payload)
            tar.addfile(info, io.BytesIO(payload))
    extra = ["mtree", "uu", "empty", "rawgz", "rawxz", "rawbz", "pax", "gnu"]
    return [out / name for name in [*SAMPLES, *extra]]
