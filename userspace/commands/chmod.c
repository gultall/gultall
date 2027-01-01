#include "common.h"

/* Match the hosted chmod adapter. Named access rules and defaults are untouched. */
static unsigned rights(unsigned octal) {
    return (octal >> 2) | (octal & 2) | ((octal & 1) << 2);
}

int payload_main(const gultall_startup *s) {
    const char **args = (void *)s->argv;
    int64_t first = operands(s->argc, args);
    if (first < 0 || (uint64_t)first + 1 >= s->argc) return usage("chmod [--] MODE PATH...");
    const char *mode = args[first];
    if (*mode == '0' && user_strlen(mode) == 4) ++mode;
    if (user_strlen(mode) != 3) return usage("chmod [--] MODE PATH...");
    for (unsigned i = 0; i < 3; ++i)
        if (mode[i] < '0' || mode[i] > '7') return usage("chmod [--] MODE PATH...");
    if (mode[1] != '0' && mode[1] != mode[2])
        return usage("chmod MODE PATH... (group digit must be 0 or match world)");
    unsigned char policy[] = {rights(mode[0] - '0') | 8,
                              rights(mode[2] - '0') | (mode[2] == '0' ? 0 : 8), 0, 0};
    int status = 0;
    for (uint64_t i = first + 1; i < s->argc; ++i) {
        gultall_fs_acl_desc req = {sizeof req, 1, GULTALL_ACL_TYPED, GULTALL_ACL_EDIT_ACCESS,
            PTR(args[i]), user_strlen(args[i]), PTR(policy), sizeof policy};
        int64_t result = gultall_fs_acl(&req);
        if (result < 0) status = error("chmod", args[i], result);
    }
    return status;
}
