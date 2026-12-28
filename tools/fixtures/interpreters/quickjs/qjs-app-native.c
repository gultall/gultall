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

static int poll_ui(JSContext *ctx, void *opaque) {
    int *count = opaque;
    if (*count >= 2)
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
    if (rc != (1 - *count)) {
        JS_ThrowTypeError(ctx, "stale event");
        return -1;
    }
    return ++*count < 2;
}

int main(void) {
    const char source[] =
        "let hits = 0; globalThis.token = Application.peer({});"
        "globalThis.click = () => { hits++; Application.dispose(token); };"
        "let p = Application.peer({});"
        "let result = await new Promise(resolve => Application.request(p, 'test:answer',"
        "  (err, value) => resolve(err || value)));"
        "if (hits !== 1 || result !== '42') throw Error('dispatch');";
    JSRuntime *rt = JS_NewRuntime();
    if (!rt)
        return 1;
    JSContext *ctx = JS_NewContext(rt);
    int failed = 1, count = 0;
    if (ctx) {
        QJSAppHooks hooks = {&count, poll_ui, request};
        JSValue entry = JS_Eval(ctx, source, sizeof(source) - 1, "adapter.js",
                                JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
        failed = JS_IsException(entry) || qjs_app_run(ctx, entry, &hooks) || count != 2;
        JS_FreeContext(ctx);
    }
    JS_FreeRuntime(rt);
    return failed;
}
