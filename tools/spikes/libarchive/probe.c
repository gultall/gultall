#include <archive.h>
#include <archive_entry.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

/* Verify the guest fixtures. Skip the first ZIP entry on the selection pass. */
static int check(const char *path, int select_second, int expect_damage) {
    int fd = open(path, O_RDONLY);
    if (fd < 0) {
        perror(path);
        return 1;
    }
    struct archive *a = archive_read_new();
    struct archive_entry *entry;
    int status = 1;
    if (!a || archive_read_support_filter_gzip(a) != ARCHIVE_OK ||
        archive_read_support_format_tar(a) != ARCHIVE_OK ||
        archive_read_support_format_zip(a) != ARCHIVE_OK ||
        archive_read_open_fd(a, fd, 16384) != ARCHIVE_OK)
        goto done;

    int count = 0, rc;
    int zip = strstr(path, ".zip") != NULL;
    while ((rc = archive_read_next_header(a, &entry)) == ARCHIVE_OK) {
        const char *name = archive_entry_pathname(entry);
        int first = zip && count == 0;
        if (!name || strcmp(name, first ? "first" : "dir/second")) goto done;
        ++count;
        if (first && select_second) {
            if (archive_read_data_skip(a) != ARCHIVE_OK) goto done;
            continue;
        }
        char buf[4096];
        ssize_t n;
        size_t total = 0;
        while ((n = archive_read_data(a, buf, sizeof(buf))) > 0) {
            for (ssize_t i = 0; i < n; ++i, ++total) {
                if (first && total >= 11) goto done;
                if (!expect_damage && buf[i] != (first ? "stored-data"[total] : "abcd"[total % 4]))
                    goto done;
            }
        }
        if (n < 0) {
            const char *error = archive_error_string(a);
            if (first && expect_damage && error && strstr(error, "CRC")) {
                puts("Rejected bad ZIP CRC");
                status = 0;
            }
            goto done;
        }
        if (total != (first ? 11 : 80000)) goto done;
        printf("%s %s %zu OK\n", archive_format_name(a), name, total);
    }
    status = expect_damage || rc != ARCHIVE_EOF || count != (zip ? 2 : 1);
done:
    if (status) {
        const char *error = a ? archive_error_string(a) : NULL;
        printf("FAIL %s: %s\n", path, error ? error : "fixture mismatch");
    }
    archive_read_free(a);
    close(fd);
    return status;
}

int check_readers(void);

int main(void) {
    int status = check("/ok.zip", 0, 0);
    status |= check("/ok.zip", 1, 0);
    status |= check("/bad.zip", 0, 1);
    status |= check("/ok.tgz", 0, 0);
    status |= check_readers();
    puts(status ? "FAIL" : "PASS");
    return status;
}
