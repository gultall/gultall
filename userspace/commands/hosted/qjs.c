/* QuickJS shell for the Gultall hosted console and native file streams. */
#include <errno.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include "quickjs-libc.h"
#include "qjs_app.h"
#include "qjs_debug.h"
#include "qjs_window.h"

extern void hosted_line_input(void);
static QJSAppDebug *debug;

static int usage(FILE *out) {
    fprintf(out, "QuickJS " CONFIG_VERSION "\n"
                 "usage: qjs [-m] [--] [file|- [args...]]\n"
                 "       qjs [-m] -e code [args...]\n"
                 "       qjs --app|--debug [--] file [args...]\n"
                 "       qjs --help | --version\n");
    return out == stdout ? 0 : 2;
}

static void display(void *out, const char *bytes, size_t length) {
    fwrite(bytes, 1, length, out);
}

static JSModuleDef *app_loader(JSContext *ctx, const char *name, void *opaque,
                               JSValueConst attributes) {
    if (!strcmp(name, "gultall/services"))
        name = "/usr/share/gultall/services.js";
    else if (!strcmp(name, "gultall/ui"))
        name = "/usr/share/gultall/ui.js";
    else if (!strcmp(name, "gultall/graphics"))
        name = "/usr/share/gultall/graphics.js";
    return js_module_loader(ctx, name, opaque, attributes);
}

static int evaluate(JSContext *ctx, const char *name, const char *code, size_t length,
                    bool module, bool file, bool repl, bool app) {
    JSValue result;
    if (module || JS_DetectModule(code, length)) {
        result = JS_Eval(ctx, code, length, name, JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
        if (!JS_IsException(result)) {
            if (js_module_set_import_meta(ctx, result, file, true) < 0) {
                JS_FreeValue(ctx, result);
                result = JS_EXCEPTION;
            } else if (app) {
                QJSAppHooks hooks = {.poll = qjs_window_poll, .preferences = qjs_window_preferences};
                int status = qjs_app_run_debug(ctx, result, &hooks, debug);
                if (status >= 0)
                    return status;
                result = JS_EXCEPTION;
            } else {
                result = js_std_await(ctx, JS_EvalFunction(ctx, result));
            }
        }
    } else {
        result = JS_Eval(ctx, code, length, name, JS_EVAL_TYPE_GLOBAL);
    }
    if (JS_IsException(result)) {
        js_std_dump_error(ctx);
        return 1;
    }
    if (repl && !JS_IsUndefined(result)) {
        JS_PrintValue(ctx, display, stdout, result, NULL);
        putchar('\n');
    }
    JS_FreeValue(ctx, result);
    js_std_loop(ctx);
    return 0;
}

static int run(JSContext *ctx, const char *expr, const char *path, bool module, bool app) {
    if (expr)
        return evaluate(ctx, "<eval>", expr, strlen(expr), module, false, false, false);
    bool repl = !path && isatty(STDIN_FILENO);
    bool file = path && strcmp(path, "-");
    FILE *input = file ? fopen(path, "rb") : stdin;
    if (!input) {
        perror(path);
        return 1;
    }
    const char *name = file ? path : "<stdin>";
    const char *suffix = file ? strrchr(path, '.') : NULL;
    if (suffix && !strcasecmp(suffix, ".mjs"))
        module = true;

    /* Use counted reads for nonseekable pipes and embedded NULs. Never
       evaluate a prefix after a failed read. */
    int status = 0;
    char *buffer = NULL;
    size_t capacity = 0, length = 0;
    if (repl) {
        for (;;) {
            printf("qjs> ");
            fflush(stdout);
            ssize_t count = getline(&buffer, &capacity, input);
            if (count < 0) {
                putchar('\n');
                if (!feof(input))
                    status = 1;
                break;
            }
            evaluate(ctx, name, buffer, count, module, false, true, false);
        }
    } else {
        for (;;) {
            if (capacity - length < 2) {
                size_t next = capacity ? capacity * 2 : 4096;
                char *grown = next > capacity ? realloc(buffer, next) : NULL;
                if (!grown) {
                    fprintf(stderr, "qjs: %s: out of memory\n", name);
                    status = 1;
                    break;
                }
                buffer = grown;
                capacity = next;
            }
            length += fread(buffer + length, 1, capacity - length - 1, input);
            if (ferror(input)) {
                perror(name);
                status = 1;
                break;
            }
            if (feof(input))
                break;
        }
        if (file && fclose(input)) {
            perror(name);
            status = 1;
        }
        if (!status) {
            buffer[length] = 0;
            status = evaluate(ctx, name, buffer, length, module, file, false, app);
        }
    }
    free(buffer);
    return status;
}

int main(int argc, char **argv) {
    bool module = false, app = false, debugging = false;
    const char *expr = NULL;
    int i = 1;
    for (; i < argc && argv[i][0] == '-' && argv[i][1]; ++i) {
        if (!strcmp(argv[i], "--help") || !strcmp(argv[i], "-h"))
            return usage(stdout);
        if (!strcmp(argv[i], "--version")) {
            puts("QuickJS " CONFIG_VERSION);
            return 0;
        }
        if (!strcmp(argv[i], "--")) {
            ++i;
            break;
        }
        if (!strcmp(argv[i], "-m") || !strcmp(argv[i], "--module"))
            module = true;
        else if (!strcmp(argv[i], "--debug"))
            module = app = debugging = true;
        else if (!strcmp(argv[i], "--app"))
            module = app = true;
        else if ((!strcmp(argv[i], "-e") || !strcmp(argv[i], "--eval")) && i + 1 < argc) {
            expr = argv[i + 1];
            i += 2;
            break;
        } else
            return usage(stderr);
    }

    if (app && (expr || !argv[i] || !strcmp(argv[i], "-")))
        return usage(stderr);
    hosted_line_input();
    JSRuntime *rt = JS_NewRuntime();
    if (!rt) {
        fprintf(stderr, "qjs: cannot initialize runtime\n");
        return 1;
    }
    JS_SetMaxStackSize(rt, 1024 * 1024);
    js_std_init_handlers(rt);
    JSContext *ctx = JS_NewContext(rt);
    int status = 1;
    if (ctx && js_init_module_std(ctx, "std")) {
        JS_SetModuleLoaderFunc2(rt, NULL, app ? app_loader : js_module_loader, js_module_check_attributes, NULL);
        JS_SetHostPromiseRejectionTracker(rt, js_std_promise_rejection_tracker, NULL);
        js_std_add_helpers(ctx, argc - i, argv + i);
        if (debugging && !(debug = qjs_debug_start(ctx)))
            fprintf(stderr, "qjs: debugger startup failed\n");
        else if (app && qjs_window_init(ctx) < 0)
            js_std_dump_error(ctx);
        else {
            status = run(ctx, expr, argv[i], module, app);
            if (app)
                qjs_window_destroy(ctx);
        }
    } else {
        fprintf(stderr, "qjs: cannot initialize context\n");
    }
    if (debug) {
        JS_FreeValue(ctx, debug->site);
        JS_FreeValue(ctx, debug->unhandled);
    }
    js_std_free_handlers(rt);
    if (ctx)
        JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    if (fflush(stdout) || ferror(stdout)) {
        perror("qjs: stdout");
        status = 1;
    }
    return status;
}
