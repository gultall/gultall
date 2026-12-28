/* A window adapter and a delayed transport using the public embedding API. */
#include <qjs_app.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static int request(void *opaque, const char *url, const atomic_bool *cancelled,
                   char **data, size_t *length) {
    if (strcmp(url, "test:answer"))
        return EINVAL;
    struct timespec wait = {0, 10000000};
    nanosleep(&wait, NULL);
    if (atomic_load(cancelled))
        return ECANCELED;
    *data = strdup("42");
    *length = 2;
    return *data ? 0 : ENOMEM;
}

typedef struct {
    int count, limit;
} Events;

static int poll_ui(JSContext *ctx, void *opaque) {
    Events *events = opaque;
    if (events->count >= events->limit)
        return 0;
    JSValue global = JS_GetGlobalObject(ctx);
    JSValue callback = JS_GetPropertyStr(ctx, global, "click");
    JSValue token = JS_GetPropertyStr(ctx, global, "token");
    int32_t id;
    int rc = JS_ToInt32(ctx, &id, token) < 0 ? -1 :
        qjs_app_dispatch(ctx, id, callback, 0, NULL);
    JS_FreeValue(ctx, global);
    JS_FreeValue(ctx, token);
    JS_FreeValue(ctx, callback);
    if (rc < 0)
        return -1;
    if (rc != (1 - events->count)) {
        JS_ThrowTypeError(ctx, "stale event");
        return -1;
    }
    return ++events->count < events->limit;
}

static int run(const char *source, int limit, bool expect_error) {
    JSRuntime *rt = JS_NewRuntime();
    if (!rt)
        return 1;
    JSContext *ctx = JS_NewContext(rt);
    int failed = 1;
    Events events = {0, limit};
    if (ctx) {
        QJSAppHooks hooks = {&events, poll_ui, request};
        JSValue entry = JS_Eval(ctx, source, strlen(source), "adapter.js",
                                JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
        if (!JS_IsException(entry)) {
            int status = qjs_app_run(ctx, entry, &hooks);
            failed = events.count != limit || status != (expect_error ? -1 : 0);
            if (expect_error && !failed) {
                JSValue error = JS_GetException(ctx);
                JSValue stack = JS_GetPropertyStr(ctx, error, "stack");
                const char *message = JS_ToCString(ctx, error);
                const char *trace = JS_ToCString(ctx, stack);
                failed = !message || strcmp(message, "Error: last click")
                    || !trace || !strstr(trace, "adapter.js");
                JS_FreeCString(ctx, trace);
                JS_FreeCString(ctx, message);
                JS_FreeValue(ctx, stack);
                JS_FreeValue(ctx, error);
            }
        }
        JS_FreeContext(ctx);
    }
    JS_FreeRuntime(rt);
    return failed;
}

int main(void) {
    const char source[] =
        "let hits = 0; globalThis.token = Application.peer({});"
        "globalThis.click = () => { hits++; Application.dispose(token); };"
        "let p = Application.peer({});"
        "let result = await new Promise(resolve => Application.request(p, 'test:answer',"
        "  (err, value) => resolve(err || value)));"
        "if (hits !== 1 || result !== '42') throw Error('dispatch');";
    const char rejected[] =
        "globalThis.token = Application.peer({});"
        "globalThis.click = async () => { throw Error('last click'); };";
    const char caught[] =
        "globalThis.token = Application.peer({});"
        "globalThis.click = () => {"
        "  const p = Promise.reject(Error('handled'));"
        "  Promise.resolve().then(() => p.catch(() => {}));"
        "};";
    return run(source, 2, false) || run(caught, 1, false) || run(rejected, 1, true);
}
