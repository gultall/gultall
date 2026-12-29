// Private File Manager reader. fd 3 is the source. The parent alone chooses
// destinations. During extraction each header needs a skip/read reply before any data is sent.
#include <archive.h>
#include <archive_entry.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <sys/gultall.h>

int readers(struct archive *);

static int send_bytes(const void *data, size_t size) {
    const char *p = data;
    while (size) {
        ssize_t n = write(1, p, size);
        if (n <= 0) return -1;
        p += n;
        size -= n;
    }
    return 0;
}

// Batch the listing to avoid a pipe round trip for every header.
static unsigned char batch[16384];
static size_t used;
static int flush_batch(void) {
    if (send_bytes(batch, used)) return 1;
    used = 0;
    return 0;
}

static int stream(struct archive *a) {
    // Publish our native identity before reading any archive input so the
    // parent can interrupt even a blocked open, header scan or data skip.
    uint64_t pid = gultall_native_process_id();
    if (send_bytes(&pid, sizeof(pid))) return 1;
    unsigned char extract;
    if (read(0, &extract, 1) != 1) return 1;
    if (readers(a) || archive_read_open_fd(a, 3, 16384) != ARCHIVE_OK) return 1;
    struct archive_entry *entry;
    int rc;
    while ((rc = archive_read_next_header(a, &entry)) == ARCHIVE_OK) {
        const char *name = archive_entry_pathname(entry);
        if (!name || strlen(name) > 4096) return 1;
        uint32_t kind = archive_entry_filetype(entry) == AE_IFDIR ? 2 :
                        archive_entry_filetype(entry) == AE_IFREG ? 1 : 3;
        if (archive_entry_hardlink(entry) || archive_entry_symlink(entry) ||
            archive_entry_is_encrypted(entry)) kind = 3;
        uint32_t header[] = {kind, strlen(name)};
        uint64_t size = UINT64_MAX;
        if (archive_entry_size_is_set(entry) && archive_entry_size(entry) >= 0)
            size = archive_entry_size(entry);
        if (used + sizeof(header) + sizeof(size) + header[1] > sizeof(batch) && flush_batch()) return 1;
        memcpy(batch + used, header, sizeof(header));
        used += sizeof(header);
        memcpy(batch + used, &size, sizeof(size));
        used += sizeof(size);
        memcpy(batch + used, name, header[1]);
        used += header[1];
        unsigned char request = 0;
        if (extract && (flush_batch() || read(0, &request, 1) != 1)) return 1;
        if (!request) {
            if (archive_read_data_skip(a) != ARCHIVE_OK) return 1;
            continue;
        }
        if (kind != 1) return 1;
        static char buf[65536];
        for (;;) {
            ssize_t n = archive_read_data(a, buf, sizeof(buf));
            if (n < 0) return 1;
            uint32_t len = n;
            if (send_bytes(&len, sizeof(len)) || send_bytes(buf, len)) return 1;
            if (!len) break;
        }
    }
    const uint32_t end = 0;
    return rc != ARCHIVE_EOF || flush_batch() || send_bytes(&end, sizeof(end));
}

int main(void) {
    struct archive *a = archive_read_new();
    if (!a) return 1;
    int result = stream(a);
    archive_read_free(a);
    return result;
}
