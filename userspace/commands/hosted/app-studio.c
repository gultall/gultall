/* The IDE runs the installed workspace only. A project path is data, never
 * a module specifier. Run delegates compilation and execution to children. */
#include "rad_project.h"
#include "qjs_app.h"
#include "qjs_window.h"
#include "studio_run.h"
#include "studio_preview.h"
#include "studio_analysis.h"

static JSValue home(JSContext *ctx, JSValueConst self) {
    const char *path = getenv("HOME");
    return JS_NewString(ctx, path && *path ? path : "/home/user");
}

/* Validate every project-relative parent, including directories created
 * since the last scan. Reject empty components and any traversal. */
static int check_parents(char *path, size_t prefix) {
    char *part = path + prefix;
    for (;;) {
        char *next = strchr(part, '/');
        if (next) *next = 0;
        if (!*part || !strcmp(part, ".") || !strcmp(part, "..")) {
            errno = EINVAL;
            return -1;
        }
        if (!next) return 0;
        struct stat st;
        if (lstat(path, &st)) return -1;
        if (!S_ISDIR(st.st_mode)) {
            errno = ENOTDIR;
            return -1;
        }
        *next = '/';
        part = next + 1;
    }
}

static int unchanged(int64_t file, gultall_fs_metadata target, const char *previous, size_t size) {
    if (target.bytes != size) {
        errno = ESTALE;
        return -1;
    }
    char block[8192];
    struct native_stream stream = {file, 0};
    while (stream.offset < size) {
        size_t at = stream.offset;
        size_t count = size - at < sizeof(block) ? size - at : sizeof(block);
        ssize_t n = native_transfer(&stream, block, count, false);
        if (n < 0) return -1;
        if (!n || memcmp(previous + at, block, n)) {
            errno = ESTALE;
            return -1;
        }
    }
    return 0;
}

/* Null previous means exclusive creation. Null replacement means remove
 * the matching object. Compare against the editor's snapshot, then use
 * handle identity for publication. As with patch, this is a per-file
 * transaction and cannot exclude concurrent writes to the same inode. */
static int save_source(char *path, size_t prefix, const char *previous,
                       size_t previous_size, const char *text, size_t size) {
    if (check_parents(path, prefix)) return -1;
    gultall_fs_metadata source, target;
    int64_t old = -1, stage = -1;
    int rc = -1;
    char *temp = NULL;
    if (previous) {
        old = native_open(path, GULTALL_FS_REGULAR | GULTALL_FS_NOFOLLOW,
                          GULTALL_FS_READ | GULTALL_FS_WRITE | GULTALL_FS_METADATA);
        if (old < 0 || native_stat(old, &target) ||
            unchanged(old, target, previous, previous_size)) goto done;
        if (!text) {
            gultall_fs_remove_handle_desc remove = {sizeof(remove), 3, 0,
                                                    (uintptr_t)path, strlen(path), old};
            rc = native_status(gultall_fs_remove((uintptr_t)&remove));
            goto done;
        }
    } else if (!text) {
        errno = EINVAL;
        goto done;
    }
    int parent = (int)(strrchr(path, '/') - path + 1);
    if (asprintf(&temp, "%.*s.studio-%" PRIx64, parent, path, gultall_monotonic_time()) < 0) {
        temp = NULL;
        goto done;
    }
    const unsigned char policy[] = {1 | 2 | 8, 0, 0, 0};
    stage = native_open_acl(temp, GULTALL_FS_CREATE | GULTALL_FS_STAGE,
                            GULTALL_FS_WRITE | GULTALL_FS_METADATA, policy, sizeof(policy));
    if (stage < 0 || native_stat(stage, &source) ||
        transfer(stage, (void *)text, size, true)) goto done;
    rc = native_publish(temp, source, path, previous ? &target : NULL);
done:;
    int error = errno;
    if (stage >= 0) {
        if (rc) native_remove(stage);
        gultall_handle_close(stage);
    }
    if (old >= 0) gultall_handle_close(old);
    free(temp);
    errno = error;
    return rc;
}

static const char *save_bytes(JSContext *ctx, size_t *size, JSValueConst value) {
    return JS_IsString(value) ? JS_ToCStringLen(ctx, size, value)
        : (const char *)JS_GetArrayBuffer(ctx, size, value);
}

static JSValue save(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    size_t n, m, before = 0, after = 0;
    const char *root = JS_ToCStringLen(ctx, &n, args[0]);
    const char *relative = root ? JS_ToCStringLen(ctx, &m, args[1]) : NULL;
    const char *previous = NULL, *text = NULL;
    JSValue result = JS_EXCEPTION;
    if (!relative) goto done;
    if (!n || strlen(root) != n || strlen(relative) != m) {
        result = JS_ThrowTypeError(ctx, "invalid source path");
        goto done;
    }
    if (!JS_IsNull(args[2]) && !(previous = save_bytes(ctx, &before, args[2]))) goto done;
    if (!JS_IsNull(args[3]) && !(text = save_bytes(ctx, &after, args[3]))) goto done;
    /* Refuse generations or source files too large to read back. */
    if (after > 64 * 1024 * 1024) {
        result = JS_ThrowRangeError(ctx, "%s exceeds 64 MiB", relative);
        goto done;
    }
    char *path;
    if (asprintf(&path, "%s/%s", root, relative) < 0) {
        result = JS_ThrowOutOfMemory(ctx);
        goto done;
    }
    result = save_source(path, n + 1, previous, before, text, after)
        ? failure(ctx, relative) : JS_UNDEFINED;
    free(path);
done:
    if (JS_IsString(args[3])) JS_FreeCString(ctx, text);
    if (JS_IsString(args[2])) JS_FreeCString(ctx, previous);
    JS_FreeCString(ctx, relative);
    JS_FreeCString(ctx, root);
    return result;
}

/* Private IDE recovery records use the same no-follow and checked UTF-8
 * semantics as source files. Missing is distinct from unreadable. */
static JSValue record(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args, int binary) {
    const char *root = JS_ToCString(ctx, args[0]);
    const char *leaf = root ? JS_ToCString(ctx, args[1]) : NULL;
    JSValue result = JS_EXCEPTION;
    char *path = NULL;
    int64_t file = -1;
    char *bytes = NULL;
    if (!leaf) goto done;
    if (!*leaf || strchr(leaf, '/') || !strcmp(leaf, ".") || !strcmp(leaf, "..")) {
        result = JS_ThrowTypeError(ctx, "expected a recovery filename");
        goto done;
    }
    if (asprintf(&path, "%s/%s", root, leaf) < 0) {
        path = NULL;
        result = JS_ThrowOutOfMemory(ctx);
        goto done;
    }
    file = native_open(path, GULTALL_FS_REGULAR | GULTALL_FS_NOFOLLOW,
                       GULTALL_FS_READ | GULTALL_FS_METADATA);
    gultall_fs_metadata info;
    if (file < 0) result = errno == ENOENT ? JS_NULL : failure(ctx, path);
    else if (native_stat(file, &info)) result = failure(ctx, path);
    else if (info.bytes > 64 * 1024 * 1024)
        result = JS_ThrowRangeError(ctx, "recovery record exceeds 64 MiB");
    else if (!(bytes = malloc(info.bytes + 1))) result = JS_ThrowOutOfMemory(ctx);
    else if (transfer(file, bytes, info.bytes, false)) result = failure(ctx, path);
    else if (binary) result = JS_NewArrayBufferCopy(ctx, (uint8_t *)bytes, info.bytes);
    else result = utf8(ctx, bytes, info.bytes, path);
done:
    if (file >= 0) gultall_handle_close(file);
    free(bytes);
    free(path);
    JS_FreeCString(ctx, leaf);
    JS_FreeCString(ctx, root);
    return result;
}

static JSValue location(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    const char *path = JS_ToCString(ctx, args[0]);
    if (!path) return JS_EXCEPTION;
    char *absolute = realpath(path, NULL);
    JSValue result = absolute ? JS_NewString(ctx, absolute) : failure(ctx, path);
    free(absolute);
    JS_FreeCString(ctx, path);
    return result;
}

static JSValue project_identity(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    const char *path = JS_ToCString(ctx, args[0]);
    if (!path) return JS_EXCEPTION;
    int64_t dir = native_open(path, GULTALL_FS_DIRECTORY, GULTALL_FS_METADATA);
    gultall_fs_metadata info;
    JSValue result;
    if (dir < 0 || native_stat(dir, &info)) result = failure(ctx, path);
    else {
        char key[48];
        snprintf(key, sizeof(key), "%" PRIu64 ":%" PRIu64, info.instance, info.inode);
        result = JS_NewString(ctx, key);
    }
    if (dir >= 0) gultall_handle_close(dir);
    JS_FreeCString(ctx, path);
    return result;
}

static int run(JSContext *ctx, int argc, char **argv) {
    static const JSCFunctionListEntry methods[] = {
        JS_CGETSET_DEF("home", home, NULL),
        JS_CFUNC_MAGIC_DEF("record", 2, record, 0),
        JS_CFUNC_MAGIC_DEF("asset", 2, record, 1),
        JS_CFUNC_DEF("identity", 1, project_identity),
        JS_CFUNC_DEF("location", 1, location),
        JS_CFUNC_DEF("save", 4, save),
    };
    if (install_rad(ctx, methods, sizeof(methods)/sizeof(*methods)) < 0 ||
        install_studio_run(ctx) < 0 || qjs_window_init(ctx) < 0) return -1;
    js_std_add_helpers(ctx, argc, argv);
    static const char entry[] = "import '/usr/share/gultall/studio.js';";
    JSValue module = JS_Eval(ctx, entry, sizeof(entry)-1, "<app-studio>",
                             JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
    struct analysis_host analysis = {0};
    QJSAppHooks hooks = {.poll = qjs_window_poll, .preferences = qjs_window_preferences,
                         .opaque = &analysis, .request = studio_request};
    int status = JS_IsException(module) ? -1 : qjs_app_run(ctx, module, &hooks);
    studio_finish(true);
    free(pending_package);
    analysis_close(&analysis);
    qjs_window_destroy(ctx);
    return status;
}

int main(int argc, char **argv) {
    if (argc == 2 && !strcmp(argv[1], "--design-host")) return preview_child();
    if (argc > 2) {
        fprintf(stderr, "usage: app-studio [PROJECT]\n");
        return 1;
    }
    JSRuntime *rt = JS_NewRuntime();
    if (!rt) return 1;
    JS_SetMaxStackSize(rt, 1024 * 1024);
    js_std_init_handlers(rt);
    JS_SetModuleLoaderFunc2(rt, NULL, js_module_loader, js_module_check_attributes, NULL);
    JSContext *ctx = JS_NewContext(rt);
    int status = ctx && js_init_module_std(ctx, "std") ? run(ctx, argc, argv) : -1;
    if (ctx && status < 0) js_std_dump_error(ctx);
    js_std_free_handlers(rt);
    if (ctx) JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    return status < 0 ? 1 : status;
}
