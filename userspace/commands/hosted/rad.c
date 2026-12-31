/* The compiler host runs only the installed build modules. The registered
 * runner starts separately, after the compiler and its snapshots are gone. */
#define GULTALL_RAD_CLI
#include "rad_project.h"

static JSValue encode(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    size_t size;
    const char *text = JS_ToCStringLen(ctx, &size, args[0]);
    if (!text) return JS_EXCEPTION;
    JSValue bytes = JS_NewArrayBufferCopy(ctx, (const uint8_t *)text, size);
    JS_FreeCString(ctx, text);
    return bytes;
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

/* One JSON line identifies the exact saved inputs and mapped lines.
 * The following binary package stays on anonymous pipes throughout. */
static JSValue session(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    uint32_t count;
    if (length(ctx, args[1], &count)) return JS_EXCEPTION;
    const char *json = JS_ToCString(ctx, args[0]);
    if (!json) return JS_EXCEPTION;
    int rc = puts(json);
    JS_FreeCString(ctx, json);
    if (rc < 0) return failure(ctx, "session");
    for (uint32_t i = 0; i < count; i++) {
        JSValue chunk = JS_GetPropertyUint32(ctx, args[1], i);
        size_t size;
        uint8_t *bytes = JS_GetArrayBuffer(ctx, &size, chunk);
        bool ok = bytes && fwrite(bytes, 1, size, stdout) == size;
        JS_FreeValue(ctx, chunk);
        if (!ok) return failure(ctx, "session");
    }
    return JS_UNDEFINED;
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
        JS_CFUNC_DEF("session", 2, session), JS_CFUNC_DEF("publish", 4, publish),
        JS_CFUNC_DEF("encode", 1, encode), JS_CFUNC_DEF("launch", 2, launch),
    };
    if (install_rad(ctx, methods, sizeof(methods)/sizeof(*methods)) < 0) return 1;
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
