#include <archive.h>

int readers(struct archive *a) {
#define ENABLE(kind) if (archive_read_support_##kind(a) != ARCHIVE_OK) return 1
    ENABLE(filter_bzip2);
    ENABLE(filter_compress);
    ENABLE(filter_gzip);
    ENABLE(filter_lzip);
    ENABLE(filter_lzma);
    ENABLE(filter_xz);
    ENABLE(filter_uu);
    ENABLE(filter_rpm);
    ENABLE(filter_lz4);
    ENABLE(filter_zstd);
    ENABLE(format_empty);
    ENABLE(format_ar);
    ENABLE(format_cpio);
    ENABLE(format_lha);
    ENABLE(format_mtree);
    ENABLE(format_tar);
    ENABLE(format_warc);
    ENABLE(format_7zip);
    ENABLE(format_cab);
    ENABLE(format_rar);
    ENABLE(format_rar5);
    ENABLE(format_iso9660);
    ENABLE(format_zip);
#undef ENABLE
    return 0;
}
