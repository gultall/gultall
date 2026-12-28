/* mlibc opens regular files. Use the native streaming interface to sample
 * /sys/processes on each marker flushed by the compiler probe. */
#include <gultall/gultall.h>
#include <stdio.h>

static int snapshot(void) {
    static const char path[] = "/sys/processes";
    gultall_fs_open_desc open = {sizeof(open), 1, 0, (uintptr_t)path, sizeof(path)-1, GULTALL_FS_READ};
    int64_t handle = gultall_fs_open((uintptr_t)&open);
    if (handle < 0) return 1;
    char buf[2048];
    gultall_fs_io_desc io = {sizeof(io), 1, 0, handle, (uintptr_t)buf, sizeof(buf), 0};
    int64_t count;
    while ((count = gultall_fs_read((uintptr_t)&io)) > 0)
        if (fwrite(buf, 1, count, stdout) != (size_t)count) break;
    return gultall_handle_close(handle) != 0 || count != 0;
}

int main(void) {
    putchar('[');
    for (int i = 0; i < 4; ++i) {
        if (getchar() != '+') return 1;
        if (i) putchar(',');
        if (snapshot()) return 2;
    }
    if (getchar() != '!' || getchar() != EOF || ferror(stdin)) return 3;
    putchar(']');
    return fflush(stdout) != 0 || ferror(stdout);
}
