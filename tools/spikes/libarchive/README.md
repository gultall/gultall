# File Manager archive reader experiment (#30)

Run from the repository root after a normal `just build`. The script requires
CMake and curl. It locates Gultall's static mlibc through the gzip link
record and uses the repository's zlib. It downloads pinned source releases
into `build/archive-spike` and checks SHA-256 before unpacking. The spike
uses unmodified libarchive 3.8.12, XZ Utils 5.8.2 (liblzma), bzip2 1.0.8,
Zstandard 1.5.7 and LZ4 1.10.0. File Manager uses the same build script and reader registrations.

```sh
bash tools/spikes/libarchive/build.sh
PYTHONPATH=tools:. python3 tools/spikes/libarchive/guest.py
```

The guest test adds the executable and fixtures to a disposable copy of
`build/gultall-system.img`. It boots QEMU with TCG, four vCPUs and 1 GiB
RAM, opens Terminal and checks for a success file written by the shell
only after the probe exits successfully. The printed output directory
holds the disk copy, partition snapshots and terminal screenshot.

Run `just test archives` separately after `just build` to exercise the
production File Manager in a disposable guest. It opens a ZIP, extracts
one nested file and then the entire archive, declines replacement, and
checks damaged and unsafe entries. The test reads the data volume back
and compares the extracted files and source archive byte for byte.

## Coverage

`probe.c` opens files through archive_read_open_fd. It checks stored and
Deflate data byte for byte, skips an entry on a second pass, requires a CRC
error on damaged input and verifies an 80,000-byte gzip-compressed tar
member after the error.

`readers.c` enables the readers together and checks entry counts and a
CRC32 over every pathname and payload in each sample. The first 28 cases
use host libarchive 3.8.9 reference values except AR and uuencoded AR,
which follow the three entries in the 3.8.12 AR test. The remaining six use
known generated content. See `fixtures.py` for the upstream sample names.

| Family | Cases |
| --- | --- |
| ZIP | ZIP64, ZIPX with Bzip2, LZMA, XZ, Zstandard and PPMd |
| 7-Zip | LZMA, LZMA2, Bzip2, Deflate and Zstandard |
| TAR | GNU and PAX long names, Bzip2, XZ, Zstandard, LZ4, Lzip and LZMA |
| Other containers | RAR, RAR5, CAB, LHA, AR, CPIO, ISO 9660 with Joliet and Rock Ridge, WARC, mtree |
| Wrappers | Unix compress around ISO, RPM around gzip and CPIO, uuencoded AR |
| Single streams | gzip, XZ, Bzip2 and an empty input control |

Only the explicit single-stream tests enable the raw reader, since it
accepts arbitrary data. XAR needs an XML backend. LZOP needs another
codec. External decompression programs are excluded.
