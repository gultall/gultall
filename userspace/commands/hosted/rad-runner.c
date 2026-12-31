/* Registered App Studio launcher. argv[1] is display metadata only. */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>
#include <stdlib.h>
#include <string.h>
#include "gultall_format.h"
#include "quickjs-libc.h"
#include "qjs_app.h"
#include "qjs_window.h"
#include "qjs_debug.h"

/* A development launch receives a counted copy on the command pipe
 * before the debugger starts. Ordinary launches only read the kernel's
 * executable snapshot. Neither path reopens a name from the project. */
static char *snapshot;
static uint32_t snapshot_size;
static QJSAppDebug *debug;

static bool receive_bytes(void *data, size_t size) {
    char *out = data;
    while (size) {
        ssize_t n = read(3, out, size);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return false;
        out += n;
        size -= n;
    }
    return true;
}

static int64_t package_read(uint64_t offset, void *out, size_t size) {
    if (!snapshot) return gultall_format_read(offset, out, size);
    if (offset >= snapshot_size) return 0;
    if (size > snapshot_size - offset) size = snapshot_size - offset;
    memcpy(out, snapshot + offset, size);
    return size;
}

static const char validator[] =
#include "package.inc"
;

static JSValue bytes(JSContext *ctx, uint64_t offset, size_t size, bool text) {
    char *buffer = malloc(size + 1);
    if (!buffer)
        return JS_ThrowOutOfMemory(ctx);
    JSValue result;
    if (package_read(offset, buffer, size) != (int64_t)size) {
        result = JS_ThrowInternalError(ctx, "incomplete package snapshot");
    } else if (!text) {
        result = JS_NewArrayBufferCopy(ctx, (uint8_t *)buffer, size);
    } else {
        // QuickJS replaces malformed sequences. Require lossless UTF-8.
        result = JS_NewStringLen(ctx, buffer, size);
        if (!JS_IsException(result)) {
            size_t n;
            const char *check = JS_ToCStringLen(ctx, &n, result);
            if (!check || n != size || memcmp(check, buffer, size)) {
                JS_FreeValue(ctx, result);
                result = check ? JS_ThrowSyntaxError(ctx, "invalid UTF-8") : JS_EXCEPTION;
            }
            JS_FreeCString(ctx, check);
        }
    }
    free(buffer);
    return result;
}

static JSValue payload(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args,
                       int magic, JSValue *data) {
    uint32_t base, offset, size;
    if (JS_ToUint32(ctx, &base, data[0]) || JS_ToUint32(ctx, &offset, args[0])
        || JS_ToUint32(ctx, &size, args[1]))
        return JS_EXCEPTION;
    uint64_t at = (uint64_t)base + offset;
    if (argc == 2) {
        char byte;
        return JS_NewBool(ctx, !package_read(at, &byte, 1)
            && (!offset || package_read(at - 1, &byte, 1) == 1));
    }
    return bytes(ctx, at, size, JS_ToBool(ctx, args[2]));
}

static JSValue validate(JSContext *ctx) {
    struct { char magic[8]; uint32_t version, length; } header;
    if (package_read(0, &header, sizeof header) != sizeof header
        || memcmp(header.magic, "GULTAPP!", 8))
        return JS_ThrowSyntaxError(ctx, "expected a registered App Studio executable");
    if (header.version != 1)
        return JS_ThrowSyntaxError(ctx, "requires package format %u, available 1", header.version);
    if (!header.length || header.length > 1024 * 1024)
        return JS_ThrowSyntaxError(ctx, "invalid package index length");
    JSValue index = bytes(ctx, sizeof header, header.length, true);
    if (JS_IsException(index))
        return index;
    JSValue base = JS_NewUint32(ctx, sizeof header + header.length);
    JSValue read = JS_NewCFunctionData(ctx, payload, 2, 0, 1, &base);
    JSValue fn = JS_Eval(ctx, validator, sizeof validator - 1, "<package>", JS_EVAL_TYPE_GLOBAL);
    JSValue args[] = {index, read, JS_NewBool(ctx, snapshot != NULL)};
    JSValue result = JS_IsException(fn) || JS_IsException(read) ? JS_EXCEPTION
        : JS_Call(ctx, fn, JS_UNDEFINED, 3, args);
    JS_FreeValue(ctx, fn);
    JS_FreeValue(ctx, read);
    JS_FreeValue(ctx, index);
    return result;
}

typedef struct { JSValue modules; uint32_t loaded; } Loader;

static JSValue compile(JSContext *ctx, const char *name, Loader *loader, bool main) {
    const int flags = JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY;
    JSValue module;
    const char *system = NULL;
    if (debug && !strcmp(name, "/usr/share/typescript/debugger.mjs")) system = name;
    if (!strcmp(name, "gultall/extras")) system = "/usr/share/gultall/extras.js";
    if (!strcmp(name, "gultall/clipboard")) system = "/usr/share/gultall/clipboard.js";
    if (!strcmp(name, "gultall/dialogs")) system = "/usr/share/gultall/dialogs.js";
    if (!strcmp(name, "gultall/ui")) system = "/usr/share/gultall/ui.js";
    if (!strcmp(name, "gultall/forms")) system = "/usr/share/gultall/forms.js";
    if (!strcmp(name, "gultall/graphics")) system = "/usr/share/gultall/graphics.js";
    if (!strcmp(name, "gultall/services")) system = "/usr/share/gultall/services.js";
    if (!strcmp(name, "gultall/layout")) system = "/usr/share/gultall/layout.js";
    if (!strcmp(name, "gultall/palette")) system = "/usr/share/gultall/palette.js";
    if (!strcmp(name, "gultall/widgets")) system = "/usr/share/gultall/widgets.js";
    if (!strcmp(name, "gultall/actions")) system = "/usr/share/gultall/actions.js";
    size_t size;
    if (system) {
        uint8_t *source = js_load_file(ctx, &size, system);
        if (!source)
            return JS_ThrowReferenceError(ctx, "missing system module '%s'", name);
        module = JS_Eval(ctx, (char *)source, size, name, flags);
        js_free(ctx, source);
    } else {
        JSValue source = JS_GetPropertyStr(ctx, loader->modules, name);
        if (!JS_IsString(source))
            return JS_IsException(source) ? JS_EXCEPTION
                : JS_ThrowReferenceError(ctx, "missing package module '%s'", name);
        const char *code = JS_ToCStringLen(ctx, &size, source);
        module = code ? JS_Eval(ctx, code, size, name, flags) : JS_EXCEPTION;
        JS_FreeCString(ctx, code);
        JS_FreeValue(ctx, source);
        loader->loaded++;
    }
    if (!JS_IsException(module) && js_module_set_import_meta(ctx, module, false, main) < 0) {
        JS_FreeValue(ctx, module);
        return JS_EXCEPTION;
    }
    return module;
}

/* Give extensionless TypeScript imports and explicit .js imports the same
 * cache identity, including relative imports between system modules. */
static char *normalize(JSContext *ctx, const char *base, const char *name, void *opaque) {
    const char *slash = strrchr(base, '/');
    size_t prefix = 0;
    if (name[0] == '.') {
        prefix = slash ? (size_t)(slash - base + 1) : 0;
        while (!strncmp(name, "../", 3)) {
            if (!prefix) {
                JS_ThrowReferenceError(ctx, "import escapes package");
                return NULL;
            }
            --prefix;
            while (prefix && base[prefix - 1] != '/')
                --prefix;
            name += 3;
        }
        if (!strncmp(name, "./", 2))
            name += 2;
    }
    size_t length = prefix + strlen(name);
    char *path = js_malloc(ctx, length + 4);
    if (!path)
        return NULL;
    memcpy(path, base, prefix);
    strcpy(path + prefix, name);
    bool extension = length >= 3 && !strcmp(path + length - 3, ".js");
    if (debug && !strcmp(path, "/usr/share/typescript/debugger.mjs")) return path;
    if (!strncmp(path, "gultall/", 8)) {
        if (extension)
            path[length - 3] = 0;
    } else if (!extension && strcmp(path, "std")) {
        strcpy(path + length, ".js");
    }
    return path;
}

static JSModuleDef *load(JSContext *ctx, const char *name, void *opaque) {
    JSValue module = compile(ctx, name, opaque, false);
    if (JS_IsException(module))
        return NULL;
    JSModuleDef *def = JS_VALUE_GET_PTR(module);
    JS_FreeValue(ctx, module); // retained by the module graph
    return def;
}

static int run(JSContext *ctx, JSValue package) {
    Loader loader = {.modules = JS_GetPropertyStr(ctx, package, "modules")};
    JSValue entry = JS_GetPropertyStr(ctx, package, "entry");
    JSValue count = JS_GetPropertyStr(ctx, package, "count");
    uint32_t expected;
    int status = -1;
    JSRuntime *rt = JS_GetRuntime(ctx);
    JS_SetModuleLoaderFunc(rt, normalize, load, &loader);
    const char *name = JS_ToCString(ctx, entry);
    if (name && !JS_ToUint32(ctx, &expected, count)) {
        JSValue module = compile(ctx, name, &loader, true);
        if (!JS_IsException(module)) {
            if (loader.loaded != expected) {
                JS_FreeValue(ctx, module);
                JS_ThrowSyntaxError(ctx, "unreferenced package module");
            } else {
                QJSAppHooks hooks = {.poll = qjs_window_poll,
                                     .preferences = qjs_window_preferences};
                if (qjs_window_init(ctx) < 0)
                    JS_FreeValue(ctx, module);
                else {
                    status = qjs_app_run_debug(ctx, module, &hooks, debug);
                    qjs_window_destroy(ctx);
                }
            }
        }
    }
    JS_SetModuleLoaderFunc(rt, NULL, NULL, NULL);
    JS_FreeCString(ctx, name);
    JS_FreeValue(ctx, count);
    JS_FreeValue(ctx, entry);
    JS_FreeValue(ctx, loader.modules);
    return status;
}

static void report(JSContext *ctx, JSValue package) {
    JSValue error = JS_GetException(ctx);
    JSValue diagnose = JS_GetPropertyStr(ctx, package, "diagnose");
    JSValue message = JS_Call(ctx, diagnose, JS_UNDEFINED, 1, &error);
    const char *text = JS_IsException(message) ? NULL : JS_ToCString(ctx, message);
    fprintf(stderr, "rad-runner: %s\n", text ? text : "application exception");
    JS_FreeCString(ctx, text);
    JS_FreeValue(ctx, message);
    JS_FreeValue(ctx, diagnose);
    JS_FreeValue(ctx, error);
}

int main(int argc, char **argv) {
    /* A desktop launch may have no stdout. mlibc probes even an empty
     * stream on fflush, so remember this before opening any files. Keep
     * writes unbuffered in that case so actual output errors still count. */
    bool no_stdout = fcntl(STDOUT_FILENO, F_GETFD) < 0 && errno == EBADF;
    if (no_stdout && setvbuf(stdout, NULL, _IONBF, 0))
        return 1;
    char first;
    bool debugging = argc == 3 && !strcmp(argv[1], "--studio-debug");
    if (argc == 3 && (debugging || !strcmp(argv[1], "--studio-run")) &&
        gultall_format_read(0, &first, 1) < 0) {
        if (!receive_bytes(&snapshot_size, sizeof snapshot_size) || !snapshot_size ||
            snapshot_size > 65 * 1024 * 1024 + 16 ||
            !(snapshot = malloc(snapshot_size)) || !receive_bytes(snapshot, snapshot_size))
            return 1;
        argc--;
        argv++;
    }
    JSRuntime *rt = JS_NewRuntime();
    if (!rt)
        return 1;
    JS_SetMaxStackSize(rt, 1024 * 1024);
    js_std_init_handlers(rt);
    JSContext *ctx = JS_NewContext(rt);
    int status = -1;
    if (ctx && js_init_module_std(ctx, "std")) {
        JSValue package = validate(ctx);
        if (JS_IsException(package)) {
            js_std_dump_error(ctx);
        } else {
            js_std_add_helpers(ctx, argc - 1, argv + 1);
            if (snapshot && debugging && !(debug = qjs_debug_start(ctx)))
                JS_ThrowInternalError(ctx, "cannot start debugger");
            else
                status = run(ctx, package);
            if (status < 0)
                report(ctx, package);
            JS_FreeValue(ctx, package);
        }
    } else {
        fprintf(stderr, "rad-runner: cannot initialize QuickJS\n");
    }
    if (debug) {
        JS_FreeValue(ctx, debug->site);
        JS_FreeValue(ctx, debug->unhandled);
    }
    js_std_free_handlers(rt);
    if (ctx)
        JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    free(snapshot);
    return status < 0 || (!no_stdout && fflush(stdout)) || ferror(stdout) ? 1 : status;
}
