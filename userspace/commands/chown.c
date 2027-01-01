#include "common.h"
#include "stdin.h"

static unsigned char acl[GULTALL_ACL_MAX_BYTES];

static bool confirm(const char *path, const char *name) {
    if (gultall_stdin_is_console() != 1) return false;
    /* A runas child inherits streams but does not own the launching job. */
    int64_t terminal = gultall_hosted_capture_stream(1);
    if (terminal < 0) return false;
    bool visible = gultall_hosted_stream_kind(terminal) == 3;
    gultall_handle_close(terminal);
    if (!visible) return false;
    if (!text("Reclaim folder and all regular files and subfolders for ") || !text(name) ||
        !text("\n") || !text(path) || !text("\nPartial changes survive errors. Type reclaim to proceed: ") ||
        !flush()) return false;
    const char word[] = "reclaim";
    unsigned i = 0;
    bool valid = true;
    for (;;) {
        unsigned char ch;
        if (command_stdin(&ch, 1) != 1 || ch == 27) return false;
        if (ch == '\r' || ch == '\n') return text("\n") && flush() && valid && i == sizeof word - 1;
        if (i >= sizeof word - 1 || ch != word[i]) valid = false;
        else ++i;
    }
}

static int64_t transfer(const char *path, const char *name, bool recovery) {
    uint64_t n = user_strlen(name);
    int64_t h;
    if (recovery) {
        /* Require an absolute, already resolved path. Pin it across confirmation. */
        if (*path != '/') return -22;
        h = open_path(path, GULTALL_FS_DIRECTORY | GULTALL_FS_NOFOLLOW, 0);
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
    if (recovery) {
        uint64_t len = user_strlen(path);
        result = len > sizeof acl - n - 1 ? -36 : 0;
        for (uint64_t i = 0; result >= 0 && i < len; ++i)
            if ((unsigned char)path[i] < 32 || path[i] == 127) result = -22;
        if (result >= 0 && !confirm(path, name)) result = -125;
        command_stdin_close();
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

int payload_main(const gultall_startup *s) {
    const char **args = (void *)s->argv;
    bool recovery = s->argc > 1 && (user_equal(args[1], "-R") ||
        user_equal(args[1], "--recurse") || user_equal(args[1], "--reclaim"));
    int64_t first = recovery ? 2 : operands(s->argc, args);
    if (first < 0 || (uint64_t)first + 1 >= s->argc || (recovery && s->argc != 4))
        return usage("chown [--] USER PATH... | chown -R|--recurse USER /mnt/VOLUME/FOLDER");
    const char *name = args[first];
    if (!*name || user_strlen(name) > GULTALL_ACL_OWNER_NAME_MAX) return usage("chown USER PATH...");
    for (const unsigned char *p = (const unsigned char *)name; *p; ++p)
        if (*p < 32 || *p == 127) return usage("chown USER PATH...");
    if (recovery) {
        gultall_login_desc self = {.size = sizeof self, .version = 1, .operation = GULTALL_LOGIN_SELF_ACCOUNT};
        if (gultall_login_control(&self) != GULTALL_LOGIN_ADMINISTRATOR_ACCOUNT)
            return error("chown", "use runas Administrator chown -R", -13);
    }
    int status = 0;
    for (uint64_t i = first + 1; i < s->argc; ++i) {
        int64_t result = transfer(args[i], name, recovery);
        if (result < 0) status = error("chown", args[i], result);
    }
    return status;
}
