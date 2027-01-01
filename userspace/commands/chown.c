#include "common.h"

static unsigned char acl[GULTALL_ACL_MAX_BYTES];

static int64_t transfer(const char *path, const char *name, bool recursive) {
    uint64_t n = user_strlen(name);
    int64_t h;
    if (recursive) {
        /* Keep the no-follow handle and the route check for recursive walks. */
        if (*path != '/') return -22;
        h = open_path(path, GULTALL_FS_DIRECTORY | GULTALL_FS_NOFOLLOW, 0);
        if (h == -20) h = open_path(path, GULTALL_FS_NOFOLLOW, 0);
    } else {
        h = open_path(path, 0, GULTALL_FS_METADATA);
        if (h == -21) h = open_path(path, GULTALL_FS_DIRECTORY, GULTALL_FS_METADATA);
        if (h == -13) {
            h = open_path(path, 0, 0);
            if (h == -21) h = open_path(path, GULTALL_FS_DIRECTORY, 0);
        }
    }
    if (h < 0) return h;
    gultall_fs_acl_desc req = {sizeof req, 1, GULTALL_ACL_HANDLE | GULTALL_ACL_TYPED,
        GULTALL_ACL_INSPECT, h, 0, PTR(acl), sizeof acl};
    int64_t result;
    if (recursive) {
        uint64_t len = user_strlen(path);
        /* Shell completion appends a slash. The kernel compares the
         * retained route without trailing directory separators. */
        while (len > 1 && path[len - 1] == '/') --len;
        result = len > sizeof acl - n - 1 ? -36 : 0;
        if (result >= 0) {
            memcpy(acl, name, n + 1);
            memcpy(acl + n + 1, path, len);
            req.operation = GULTALL_ACL_RECLAIM_TREE;
            req.bytes = n + 1 + len;
        }
    } else {
        result = gultall_fs_acl(&req);
        if (result >= 0 && result < 20) result = -5;
        req.operation = GULTALL_ACL_TRANSFER_OWNER;
        memcpy(acl + 20, name, n);
        req.buffer = PTR(acl + 4);
        req.bytes = 16 + n;
    }
    req.flags = GULTALL_ACL_HANDLE;
    if (result >= 0) result = gultall_fs_acl(&req);
    gultall_handle_close(h);
    return result;
}

static bool recurse_option(const char *arg) {
    return user_equal(arg, "-R") || user_equal(arg, "--recurse") || user_equal(arg, "--reclaim");
}

int payload_main(const gultall_startup *s) {
    const char **args = (void *)s->argv;
    const char *help = "chown [-R|--recurse] [--] USER PATH...";
    uint64_t first = 1;
    bool recursive = first < s->argc && recurse_option(args[first]);
    if (recursive) ++first;
    bool literal = first < s->argc && user_equal(args[first], "--");
    if (literal) ++first;
    if (first >= s->argc || (!literal && args[first][0] == '-')) return usage(help);
    const char *name = args[first++];
    if (!literal && !recursive && first < s->argc && recurse_option(args[first])) {
        recursive = true;
        ++first;
    }
    if (first >= s->argc || !*name || user_strlen(name) > GULTALL_ACL_OWNER_NAME_MAX)
        return usage(help);
    for (const unsigned char *p = (const unsigned char *)name; *p; ++p)
        if (*p < 32 || *p == 127) return usage(help);
    int status = 0;
    for (uint64_t i = first; i < s->argc; ++i) {
        int64_t result = transfer(args[i], name, recursive);
        if (result < 0) status = error("chown", args[i], result);
    }
    return status;
}
