/* The compiler host runs only the installed build modules. The registered
 * runner starts separately, after the compiler and its snapshots are gone. */
#include "launch.h"
#include "native_file.h"
#include "quickjs-libc.h"
#include <cpuid.h>
#include <immintrin.h>
#include <inttypes.h>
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

static JSValue encode(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    size_t size;
    const char *text = JS_ToCStringLen(ctx, &size, args[0]);
    if (!text) return JS_EXCEPTION;
    JSValue bytes = JS_NewArrayBufferCopy(ctx, (const uint8_t *)text, size);
    JS_FreeCString(ctx, text);
    return bytes;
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
                        const char *path, bool binary, JSValue callback) {
    gultall_fs_open_child_desc open = {
        {sizeof(open), 4, GULTALL_FS_REGULAR | GULTALL_FS_NOFOLLOW,
         (uintptr_t)leaf, strlen(leaf), GULTALL_FS_READ | GULTALL_FS_METADATA}, directory};
    int64_t file = native_status(gultall_fs_open((uintptr_t)&open));
    if (file < 0) return failure(ctx, path);
    gultall_fs_metadata info;
    JSValue result;
    if (native_stat(file, &info)) result = failure(ctx, path);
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
                    const char *prefix, JSValue callback, unsigned depth) {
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
            if (child < 0 || native_stat(child, &info)) value = failure(ctx, path);
            else if (info.instance != parent.instance || info.inode != entry.inode)
                value = JS_ThrowInternalError(ctx, "%s: changed directory", path);
            else value = walk(ctx, info, child, path, callback, depth + 1);
            if (child >= 0) gultall_handle_close(child);
        } else if (entry.kind != GULTALL_FS_FILE_KIND) {
            value = JS_ThrowInternalError(ctx, "%s: expected regular file or directory", path);
        } else if (asset || !strcmp(path, "project.json") || ends(path, ".ts")
                   || ends(path, ".form.json") || ends(path, ".control.json")) {
            value = snapshot(ctx, dir, leaf, path, asset, callback);
        }
        free(path);
        if (JS_IsException(value)) return value;
        JS_FreeValue(ctx, value);
    }
}

static JSValue scan(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    const char *root = JS_ToCString(ctx, args[0]);
    if (!root) return JS_EXCEPTION;
    int64_t dir = native_open(root, GULTALL_FS_DIRECTORY | GULTALL_FS_HOSTED_CURSOR,
                             GULTALL_FS_ENUMERATE | GULTALL_FS_METADATA);
    gultall_fs_metadata info;
    JSValue value = (dir < 0 || native_stat(dir, &info)) ? failure(ctx, root)
        : walk(ctx, info, dir, "", args[1], 0);
    if (dir >= 0) gultall_handle_close(dir);
    JS_FreeCString(ctx, root);
    return value;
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

/* Match the fixed prefix emitted by pack(). Never replace another project,
 * an unrelated file, a symbolic link or a quarantined executable. */
static int owned(int64_t file, const char *id, bool custom) {
    char marker[128], data[sizeof(marker) + 16];
    int n = snprintf(marker, sizeof(marker), "{\"producer\":\"rad\",\"custom\":%s,\"manifest\":{\"id\":\"%s\"",
                     custom ? "true" : "false", id);
    if (n < 0 || n >= sizeof(marker) || transfer(file, data, n + 16, false)
        || memcmp(data, "GULTAPP!\1\0\0\0", 12) || memcmp(data + 16, marker, n)) {
        errno = EEXIST;
        return -1;
    }
    gultall_fs_quarantine_desc check = {sizeof(check), 1, GULTALL_QUARANTINE_HANDLE,
                                        GULTALL_QUARANTINE_QUERY, file, 0};
    if (gultall_fs_quarantine(&check)) {
        errno = EACCES;
        return -1;
    }
    return 0;
}

static JSValue publish(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    const char *path = JS_ToCString(ctx, args[0]);
    const char *id = path ? JS_ToCString(ctx, args[1]) : NULL;
    JSValue result = JS_EXCEPTION;
    int64_t old = -1, stage = -1;
    char *temp = NULL;
    gultall_fs_metadata target, source;
    bool custom = argc > 3 && JS_ToBool(ctx, args[3]);
    if (!id) goto done;
    old = native_open(path, GULTALL_FS_REGULAR | GULTALL_FS_NOFOLLOW,
                      GULTALL_FS_READ | GULTALL_FS_METADATA);
    if (old < 0 ? errno != ENOENT : (native_stat(old, &target) || owned(old, id, custom)))
        goto failed;
    if (JS_IsNull(args[2])) {
        gultall_fs_remove_handle_desc request = {sizeof(request), 3, 0,
                                                 (uintptr_t)path, strlen(path), old};
        if (old >= 0 && native_status(gultall_fs_remove((uintptr_t)&request))) goto failed;
    } else {
        uint32_t count;
        if (length(ctx, args[2], &count)) goto done;
        const char *slash = strrchr(path, '/');
        if (asprintf(&temp, "%.*s.rad-%" PRIx64, slash ? (int)(slash-path+1) : 0,
                     path, gultall_monotonic_time()) < 0) {
            temp = NULL;
            goto failed;
        }
        const unsigned char policy[] = {1|2|4|8, 0, 0, 0};
        stage = native_open_acl(temp, GULTALL_FS_CREATE | GULTALL_FS_STAGE,
                                GULTALL_FS_WRITE | GULTALL_FS_METADATA, policy, sizeof(policy));
        if (stage < 0 || native_stat(stage, &source)) goto failed;
        struct native_stream stream = {stage, 0};
        for (uint32_t i = 0; i < count; i++) {
            JSValue chunk = JS_GetPropertyUint32(ctx, args[2], i);
            if (JS_IsException(chunk)) goto done;
            size_t size;
            uint8_t *bytes = JS_GetArrayBuffer(ctx, &size, chunk);
            if (!bytes && JS_HasException(ctx)) {
                JS_FreeValue(ctx, chunk);
                goto done;
            }
            while (size) {
                ssize_t n = native_transfer(&stream, bytes, size, true);
                if (n <= 0) {
                    JS_FreeValue(ctx, chunk);
                    if (!n) errno = EIO;
                    goto failed;
                }
                bytes += n;
                size -= n;
            }
            JS_FreeValue(ctx, chunk);
        }
        if (native_publish(temp, source, path, old >= 0 ? &target : NULL)) goto failed;
    }
    result = JS_UNDEFINED;
    goto done;
failed:
    result = failure(ctx, path);
done:
    if (stage >= 0) {
        if (JS_IsException(result)) native_remove(stage);
        gultall_handle_close(stage);
    }
    if (old >= 0) gultall_handle_close(old);
    free(temp);
    JS_FreeCString(ctx, id);
    JS_FreeCString(ctx, path);
    return result;
}

static char **child;

static JSValue launch(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    uint32_t count;
    if (length(ctx, args[1], &count)) return JS_EXCEPTION;
    child = calloc((size_t)count + 2, sizeof(*child));
    if (!child) return JS_ThrowOutOfMemory(ctx);
    for (size_t i = 0; i <= count; i++) {
        const char *arg = i ? item(ctx, args[1], i-1) : JS_ToCString(ctx, args[0]);
        if (!arg) return JS_EXCEPTION;
        child[i] = strdup(arg);
        JS_FreeCString(ctx, arg);
        if (!child[i]) return JS_ThrowOutOfMemory(ctx);
    }
    return JS_UNDEFINED;
}

static int spawn(char **command) {
    int status;
    int error = run_command(command, &status);
    if (error) {
        fprintf(stderr, "rad: %s: %s\n", command[0], strerror(error));
        return 1;
    }
    return command_status(status);
}

static int run(JSContext *ctx, int argc, char **argv) {
    static const JSCFunctionListEntry methods[] = {
        JS_CFUNC_DEF("randomIdBytes", 0, random_id),
        JS_CFUNC_DEF("scan", 2, scan), JS_CFUNC_DEF("create", 2, create),
        JS_CFUNC_DEF("directory", 2, directory), JS_CFUNC_DEF("publish", 4, publish),
        JS_CFUNC_DEF("encode", 1, encode), JS_CFUNC_DEF("launch", 2, launch),
    };
    JSValue api = JS_NewObject(ctx);
    if (JS_IsException(api) ||
        JS_SetPropertyFunctionList(ctx, api, methods, sizeof(methods)/sizeof(*methods)) < 0) {
        JS_FreeValue(ctx, api);
        return 1;
    }
    JSValue global = JS_GetGlobalObject(ctx);
    int rc = JS_SetPropertyStr(ctx, global, "Rad", api);
    JS_FreeValue(ctx, global);
    if (rc < 0) return 1;
    js_std_add_helpers(ctx, argc, argv);
    static const char source[] = "import '/usr/share/rad/cli.mjs';";
    JSValue result = JS_Eval(ctx, source, sizeof(source)-1, "<rad>", JS_EVAL_TYPE_MODULE);
    if (!JS_IsException(result)) result = js_std_await(ctx, result);
    if (JS_IsException(result)) {
        js_std_dump_error(ctx);
        return 1;
    }
    JS_FreeValue(ctx, result);
    return 0;
}

int main(int argc, char **argv) {
    if (argc == 3 && !strcmp(argv[1], "open")) {
        char *ide[] = {"/bin/app-studio", argv[2], NULL};
        if (access(ide[0], F_OK)) {
            fprintf(stderr, "rad: App Studio is not installed. Choose Open Contents to browse.\n");
            return 1;
        }
        return spawn(ide);
    }
    JSRuntime *rt = JS_NewRuntime();
    if (!rt) return 1;
    JS_SetMaxStackSize(rt, 1024 * 1024);
    js_std_init_handlers(rt);
    JS_SetModuleLoaderFunc2(rt, NULL, js_module_loader, js_module_check_attributes, NULL);
    JSContext *ctx = JS_NewContext(rt);
    int status = ctx && js_init_module_std(ctx, "std") ? run(ctx, argc, argv) : 1;
    js_std_free_handlers(rt);
    if (ctx) JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    if (fflush(stdout) || ferror(stdout)) status = 1;
    if (child) {
        if (!status) status = spawn(child);
        for (size_t i = 0; child[i]; i++) free(child[i]);
        free(child);
    }
    return status;
}
