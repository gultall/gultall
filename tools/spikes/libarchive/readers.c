#include <archive.h>
#include <archive_entry.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <zlib.h>

int readers(struct archive *a);

static int scan(const char *path, unsigned *count, unsigned *sum) {
    int fd = open(path, O_RDONLY);
    if (fd < 0) {
        perror(path);
        return 1;
    }
    struct archive *a = archive_read_new();
    int status = 1;
    // Raw accepts arbitrary bytes. Only enable it for explicit stream tests.
    if (!a || readers(a) ||
        (!strncmp(path, "/raw", 4) && archive_read_support_format_raw(a) != ARCHIVE_OK) ||
        archive_read_open_fd(a, fd, 16384) != ARCHIVE_OK)
        goto done;
    int rc;
    struct archive_entry *entry;
    while ((rc = archive_read_next_header(a, &entry)) == ARCHIVE_OK) {
        const char *name = archive_entry_pathname(entry);
        if (!name) goto done;
        ++*count;
        *sum = crc32(*sum, (const unsigned char *)name, strlen(name) + 1);
        unsigned char buf[4096];
        ssize_t n;
        while ((n = archive_read_data(a, buf, sizeof(buf))) > 0)
            *sum = crc32(*sum, buf, n);
        if (n < 0) goto done;
    }
    status = rc != ARCHIVE_EOF;
done:
    if (status) {
        const char *error = a ? archive_error_string(a) : NULL;
        printf("%s: %s\n", path, error ? error : "scan error");
    }
    archive_read_free(a);
    close(fd);
    return status;
}

// Entry counts and CRC32 over successive NUL-terminated paths and payloads,
// recorded with host libarchive 3.8.9 except ar and uu. For those use the three
// payloads in upstream test_read_format_ar.c (3.8.12 hides the name table).
static const struct {
    const char *path;
    unsigned count, sum;
} cases[] = {
    {"/7bz", 1, 0xc519067f},
    {"/7def", 1, 0xc519067f},
    {"/7lzma", 1, 0xc519067f},
    {"/7lzma2", 1, 0xc519067f},
    {"/7zstd", 5, 0x2f3239a6},
    {"/ar", 3, 0x5594ac9c},
    {"/bz", 6, 0xec78d134},
    {"/cab", 4, 0xaa4a4b62},
    {"/cpio", 1, 0x94e632e4},
    {"/iso", 5, 0x515f4669},
    {"/lha", 6, 0x7a58b10c},
    {"/lz4", 6, 0xec78d134},
    {"/lzip", 6, 0xec78d134},
    {"/lzma", 6, 0xec78d134},
    {"/mtree", 1, 0xc19e95ea},
    {"/rar", 6, 0xfbb89d46},
    {"/rar5", 1, 0x5bf3fa2a},
    {"/rpm", 3, 0x9070d64a},
    {"/uu", 3, 0x5594ac9c},
    {"/warc", 2, 0x8ce5b153},
    {"/xz", 6, 0xec78d134},
    {"/zip64", 1, 0x4da1cf08},
    {"/zipbz", 1, 0x464cbef6},
    {"/ziplzma", 1, 0x464cbef6},
    {"/zipppmd", 1, 0x464cbef6},
    {"/zipxz", 3, 0xecb530fa},
    {"/zipzstd", 1, 0x464cbef6},
    {"/zstd", 6, 0xec78d134},
    // Generated samples with known payloads.
    {"/empty", 0, 0},
    {"/rawgz", 1, 0xf6303fc7},
    {"/rawxz", 1, 0xf6303fc7},
    {"/rawbz", 1, 0xf6303fc7},
    {"/pax", 1, 0xf8bab5ab},
    {"/gnu", 1, 0xf8bab5ab},
};

int check_readers(void) {
    unsigned failures = 0;
    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); ++i) {
        unsigned count = 0, sum = 0;
        if (scan(cases[i].path, &count, &sum) ||
            count != cases[i].count || sum != cases[i].sum) {
            printf("FAIL %s %u %08x\n", cases[i].path, count, sum);
            ++failures;
        }
    }
    printf("%u failures in %zu samples\n", failures, sizeof(cases) / sizeof(cases[0]));
    return failures != 0;
}
