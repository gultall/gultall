#ifndef GULTALL_RAD_PROJECT_H
#define GULTALL_RAD_PROJECT_H

/* Shared by the command line and the installed App Studio workspace.
 * These operations are not exposed to user application modules. */
#include "launch.h"
#include "native_file.h"
#include "quickjs-libc.h"
#include <cpuid.h>
#include <immintrin.h>
#include <inttypes.h>
#include <strings.h>
#include <sys/stat.h>

static JSValue failure(JSContext *ctx, const char *path) {
    return JS_ThrowInternalError(ctx, "%s: %s", path, strerror(errno));
}

/* Use the same native source and retry bound as password::uuid. QuickJS's
 * clock-seeded Math.random can repeat across separate guest processes. */
__attribute__((target("rdrnd")))
static bool fill_id(unsigned long long words[2]) {
    for (int i = 0; i < 2; i++) {
        int tries = 10;
        while (!_rdrand64_step(&words[i]))
            if (!--tries) return false;
    }
    return true;
}

static JSValue random_id(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    unsigned a, b, c, d;
    unsigned long long words[2];
    if (!__get_cpuid(1, &a, &b, &c, &d) || !(c & bit_RDRND) || !fill_id(words))
        return JS_ThrowInternalError(ctx, "cannot generate UUID: RDRAND unavailable");
    return JS_NewArrayBufferCopy(ctx, (const uint8_t *)words, sizeof(words));
}

static JSValue utf8(JSContext *ctx, const char *data, size_t size, const char *path) {
    JSValue text = JS_NewStringLen(ctx, data, size);
    if (JS_IsException(text)) return text;
    size_t n;
    const char *check = JS_ToCStringLen(ctx, &n, text);
    if (!check || n != size || memcmp(check, data, size)) {
        JS_FreeValue(ctx, text);
        text = check ? JS_ThrowSyntaxError(ctx, "%s: invalid UTF-8", path) : JS_EXCEPTION;
    }
    JS_FreeCString(ctx, check);
    return text;
}

static int transfer(uint64_t handle, void *bytes, size_t size, bool writing) {
    struct native_stream stream = {handle, 0};
    while (stream.offset < size) {
        ssize_t n = native_transfer(&stream, (char *)bytes + stream.offset,
                                    size - stream.offset, writing);
        if (n <= 0) {
            if (!n) errno = EIO;
            return -1;
        }
    }
    return 0;
}

static JSValue snapshot(JSContext *ctx, uint64_t directory, const char *leaf,
                        const char *path, bool binary, JSValue callback, bool execute) {
    gultall_fs_open_child_desc open = {
        {sizeof(open), 4, GULTALL_FS_REGULAR | GULTALL_FS_NOFOLLOW,
         (uintptr_t)leaf, strlen(leaf), GULTALL_FS_READ | GULTALL_FS_METADATA}, directory};
    int64_t file = native_status(gultall_fs_open((uintptr_t)&open));
    if (file < 0) return failure(ctx, path);
    gultall_fs_metadata info;
    JSValue result;
    gultall_fs_quarantine_desc check = {sizeof(check), 1, GULTALL_QUARANTINE_HANDLE,
                                        GULTALL_QUARANTINE_QUERY, file, 0};
    if (execute && gultall_fs_quarantine(&check))
        result = JS_ThrowInternalError(ctx, "%s: quarantine check denied", path);
    else if (native_stat(file, &info)) result = failure(ctx, path);
    else if (info.bytes > 64 * 1024 * 1024)
        result = JS_ThrowRangeError(ctx, "%s exceeds 64 MiB", path);
    else {
        char *data = malloc(info.bytes + 1);
        if (!data) result = JS_ThrowOutOfMemory(ctx);
        else if (transfer(file, data, info.bytes, false)) result = failure(ctx, path);
        else {
            JSValue args[] = {utf8(ctx, path, strlen(path), path), binary
                ? JS_NewArrayBufferCopy(ctx, (uint8_t *)data, info.bytes)
                : utf8(ctx, data, info.bytes, path)};
            result = JS_IsException(args[0]) || JS_IsException(args[1]) ? JS_EXCEPTION
                : JS_Call(ctx, callback, JS_UNDEFINED, 2, args);
            JS_FreeValue(ctx, args[0]);
            JS_FreeValue(ctx, args[1]);
        }
        free(data);
    }
    gultall_handle_close(file);
    return result;
}

static bool ends(const char *path, const char *suffix) {
    size_t n = strlen(path), m = strlen(suffix);
    return n >= m && !strcmp(path + n - m, suffix);
}

/* Retain parents while walking. V6 directory opens follow links, so verify
 * the result against the enumerated directory before using it. V4 file
 * opens reject links atomically. Bound native recursion on the 2 MiB stack. */
static JSValue walk(JSContext *ctx, gultall_fs_metadata parent, uint64_t dir,
                    const char *prefix, JSValue callback, unsigned depth, bool execute) {
    if (depth > 128) return JS_ThrowRangeError(ctx, "project nesting exceeds 128");
    gultall_fs_entry entry;
    char leaf[256];
    gultall_fs_enumerate_desc list = {sizeof(list), 1, 0, dir, 0,
        (uintptr_t)leaf, sizeof(leaf) - 1, (uintptr_t)&entry};
    for (;;) {
        int64_t rc = native_status(gultall_fs_enumerate((uintptr_t)&list));
        if (rc <= 0) return rc ? failure(ctx, prefix) : JS_UNDEFINED;
        list.cookie = entry.next_cookie;
        leaf[entry.name_bytes] = 0;
        if (!strcmp(leaf, ".") || !strcmp(leaf, "..")) continue;
        const char *suffix = strrchr(leaf, '.');
        bool asset = !strncmp(prefix, "assets/", 7);
        if (!asset && (leaf[0] == '.' || (!depth && !strcmp(leaf, "build")))) continue;
        char *path;
        bool folder = entry.kind == GULTALL_FS_DIRECTORY_KIND;
        if (asprintf(&path, "%s%s%s", prefix, leaf, folder ? "/" : "") < 0)
            return JS_ThrowOutOfMemory(ctx);
        JSValue value = JS_UNDEFINED;
        if (folder) {
            gultall_fs_open_hosted_desc request = {
                {sizeof(request), 6, GULTALL_FS_HOSTED_CURSOR | GULTALL_FS_DIRECTORY,
                 (uintptr_t)leaf, entry.name_bytes, GULTALL_FS_ENUMERATE | GULTALL_FS_METADATA}, dir};
            int64_t child = native_status(gultall_fs_open((uintptr_t)&request));
            gultall_fs_metadata info;
            gultall_fs_quarantine_desc check = {sizeof(check), 1, GULTALL_QUARANTINE_HANDLE,
                                                GULTALL_QUARANTINE_QUERY, child, 0};
            if (child < 0 || native_stat(child, &info)) value = failure(ctx, path);
            else if (execute && gultall_fs_quarantine(&check))
                value = JS_ThrowInternalError(ctx, "%s: quarantine check denied", path);
            else if (info.instance != parent.instance || info.inode != entry.inode)
                value = JS_ThrowInternalError(ctx, "%s: changed directory", path);
            else value = walk(ctx, info, child, path, callback, depth + 1, execute);
            if (child >= 0) gultall_handle_close(child);
        } else if (entry.kind != GULTALL_FS_FILE_KIND) {
            value = JS_ThrowInternalError(ctx, "%s: expected regular file or directory", path);
        } else if (asset || !strcmp(path, "project.json") || ends(path, ".ts")
                   || (!depth && suffix && !strcasecmp(suffix, ".studio"))
                   || ends(path, ".form.json") || ends(path, ".control.json")) {
            value = snapshot(ctx, dir, leaf, path, asset, callback, execute);
        }
        free(path);
        if (JS_IsException(value)) return value;
        JS_FreeValue(ctx, value);
    }
}

#ifdef GULTALL_RAD_CLI
/* Never check or build from a known incomplete App Studio generation. */
static bool incomplete(const char *root) {
    char *path;
    if (asprintf(&path, "%s/.studio-saving", root) < 0) return true;
    struct stat st;
    bool blocked = !lstat(path, &st) || errno != ENOENT;
    free(path);
    return blocked;
}
#endif

static JSValue scan(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    const char *root = JS_ToCString(ctx, args[0]);
    if (!root) return JS_EXCEPTION;
#ifdef GULTALL_RAD_CLI
    if (incomplete(root)) {
        JSValue value = JS_ThrowInternalError(ctx, "%s: incomplete save, reopen in App Studio", root);
        JS_FreeCString(ctx, root);
        return value;
    }
#endif
    int64_t dir = native_open(root, GULTALL_FS_DIRECTORY | GULTALL_FS_HOSTED_CURSOR,
                             GULTALL_FS_ENUMERATE | GULTALL_FS_METADATA);
    gultall_fs_metadata info;
    bool execute = argc > 2 && JS_ToBool(ctx, args[2]);
    gultall_fs_quarantine_desc check = {sizeof(check), 1, GULTALL_QUARANTINE_HANDLE,
                                        GULTALL_QUARANTINE_QUERY, dir, 0};
    JSValue value = (dir < 0 || native_stat(dir, &info)) ? failure(ctx, root)
        : execute && gultall_fs_quarantine(&check)
        ? JS_ThrowInternalError(ctx, "%s: quarantine check denied", root)
        : walk(ctx, info, dir, "", args[1], 0, execute);
#ifdef GULTALL_RAD_CLI
    if (!JS_IsException(value) && incomplete(root)) {
        JS_FreeValue(ctx, value);
        value = JS_ThrowInternalError(ctx, "%s: incomplete save, reopen in App Studio", root);
    }
#endif
    if (dir >= 0) gultall_handle_close(dir);
    JS_FreeCString(ctx, root);
    return value;
}

static JSValue regular_file(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    const char *path = JS_ToCString(ctx, args[0]);
    if (!path) return JS_EXCEPTION;
    struct stat info;
    JSValue result = lstat(path, &info) ? failure(ctx, path) : JS_NewBool(ctx, S_ISREG(info.st_mode));
    JS_FreeCString(ctx, path);
    return result;
}

static JSValue directory(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    const char *path = JS_ToCString(ctx, args[0]);
    if (!path) return JS_EXCEPTION;
    struct stat info;
    JSValue result = JS_TRUE;
    bool ensure = JS_ToBool(ctx, args[1]);
    if (ensure && mkdir(path, 0700) && errno != EEXIST)
        result = failure(ctx, path);
    else if (lstat(path, &info))
        result = !ensure && errno == ENOENT ? JS_FALSE : failure(ctx, path);
    else if (!S_ISDIR(info.st_mode))
        result = JS_ThrowInternalError(ctx, "%s: expected directory without symlink", path);
    JS_FreeCString(ctx, path);
    return result;
}

static int length(JSContext *ctx, JSValue array, uint32_t *count) {
    JSValue len = JS_GetPropertyStr(ctx, array, "length");
    int rc = JS_IsException(len) ? -1 : JS_ToUint32(ctx, count, len);
    JS_FreeValue(ctx, len);
    return rc;
}

static const char *item(JSContext *ctx, JSValue array, uint32_t index) {
    JSValue value = JS_GetPropertyUint32(ctx, array, index);
    const char *text = JS_IsException(value) ? NULL : JS_ToCString(ctx, value);
    JS_FreeValue(ctx, value);
    return text;
}

/* Only trusted template paths reach this function. Keep every new handle
 * until commit so rollback removes exactly the objects created here. */
static JSValue create(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    uint32_t count;
    if (length(ctx, args[1], &count)) return JS_EXCEPTION;
    int64_t *files = calloc(count, sizeof(*files));
    if (!files) return JS_ThrowOutOfMemory(ctx);
    const char *path = JS_ToCString(ctx, args[0]);
    JSValue result = JS_EXCEPTION;
    int64_t root = -1, forms = -1;
    if (!path) goto done;
    root = native_open(path, GULTALL_FS_CREATE | GULTALL_FS_DIRECTORY | GULTALL_FS_HOSTED_CURSOR, 0);
    if (root < 0) {
        result = failure(ctx, path);
        goto done;
    }
    for (uint32_t i = 0; i < count; i++) {
        JSValue pair = JS_GetPropertyUint32(ctx, args[1], i);
        if (JS_IsException(pair)) goto done;
        const char *name = item(ctx, pair, 0);
        const char *text = name ? item(ctx, pair, 1) : NULL;
        JS_FreeValue(ctx, pair);
        if (text) {
            bool nested = !strncmp(name, "forms/", 6);
            if (nested && forms < 0) forms = native_create_child(root, "forms", true);
            if (!nested || forms >= 0)
                files[i] = native_create_child(nested ? forms : root, name + (nested ? 6 : 0), false);
            if (files[i] <= 0 || transfer(files[i], (void *)text, strlen(text), true))
                result = failure(ctx, name);
            else result = JS_UNDEFINED;
        } else result = JS_EXCEPTION;
        JS_FreeCString(ctx, text);
        JS_FreeCString(ctx, name);
        if (JS_IsException(result)) goto done;
    }
done:
    for (uint32_t i = 0; i < count; i++) if (files[i] > 0) {
        if (JS_IsException(result)) native_remove(files[i]);
        gultall_handle_close(files[i]);
    }
    int64_t directories[] = {forms, root};
    for (int i = 0; i < 2; i++) if (directories[i] >= 0) {
        if (JS_IsException(result)) {
            gultall_fs_remove_handle_desc request = {
                sizeof(request), 3, GULTALL_FS_REMOVE_DIRECTORY, 0, 0, directories[i]};
            gultall_fs_remove((uintptr_t)&request);
        }
        gultall_handle_close(directories[i]);
    }
    JS_FreeCString(ctx, path);
    free(files);
    return result;
}

static int install_rad(JSContext *ctx, const JSCFunctionListEntry *extra, int count) {
    static const JSCFunctionListEntry methods[] = {
        JS_CFUNC_DEF("randomIdBytes", 0, random_id),
        JS_CFUNC_DEF("scan", 2, scan), JS_CFUNC_DEF("create", 2, create),
        JS_CFUNC_DEF("directory", 2, directory), JS_CFUNC_DEF("regularFile", 1, regular_file),
    };
    JSValue api = JS_NewObject(ctx);
    if (JS_IsException(api) ||
        JS_SetPropertyFunctionList(ctx, api, methods, sizeof(methods)/sizeof(*methods)) < 0 ||
        JS_SetPropertyFunctionList(ctx, api, extra, count) < 0) {
        JS_FreeValue(ctx, api);
        return -1;
    }
    JSValue global = JS_GetGlobalObject(ctx);
    int rc = JS_SetPropertyStr(ctx, global, "Rad", api);
    JS_FreeValue(ctx, global);
    return rc;
}

#endif
