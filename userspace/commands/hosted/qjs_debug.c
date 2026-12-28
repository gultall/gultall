/* One process per session. Only the main thread touches QuickJS. The
 * independent reader must be able to abort a blocked write or an infinite
 * loop, including in Immediate. All its storage lives until process exit. */
#include "qjs_debug.h"
#include <pthread.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

enum { COMMANDS = 3, EVENTS = 4, SLOTS = 16, LIMIT = 4096 };
static struct {
    pthread_mutex_t lock;
    pthread_cond_t ready;
    unsigned head, count;
    char lines[SLOTS][LIMIT];
    size_t sizes[SLOTS];
} queue = {.lock = PTHREAD_MUTEX_INITIALIZER, .ready = PTHREAD_COND_INITIALIZER};
static QJSAppDebug state;

static void *reader(void *unused) {
    char bytes[512], line[LIMIT];
    size_t length = 0;
    for (;;) {
        ssize_t n = read(COMMANDS, bytes, sizeof(bytes));
        if (n <= 0)
            _Exit(130);
        for (ssize_t i = 0; i < n; ++i) {
            if (bytes[i] != '\n') {
                if (length == LIMIT)
                    _Exit(2);
                line[length++] = bytes[i];
                continue;
            }
            if (length == 4 && !memcmp(line, "stop", 4))
                _Exit(130);
            pthread_mutex_lock(&queue.lock);
            // Never backpressure Stop behind a stalled evaluator.
            if (queue.count == SLOTS)
                _Exit(2);
            unsigned index = (queue.head + queue.count++) % SLOTS;
            memcpy(queue.lines[index], line, length);
            queue.sizes[index] = length;
            pthread_cond_signal(&queue.ready);
            pthread_mutex_unlock(&queue.lock);
            length = 0;
        }
    }
}

static JSValue receive(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    bool wait = JS_ToBool(ctx, argv[0]);
    char line[LIMIT];
    pthread_mutex_lock(&queue.lock);
    while (!queue.count) {
        if (!wait) {
            pthread_mutex_unlock(&queue.lock);
            return JS_UNDEFINED;
        }
        pthread_cond_wait(&queue.ready, &queue.lock);
    }
    size_t n = queue.sizes[queue.head];
    memcpy(line, queue.lines[queue.head], n);
    queue.head = (queue.head + 1) % SLOTS;
    --queue.count;
    pthread_mutex_unlock(&queue.lock);
    return JS_NewStringLen(ctx, line, n);
}

static JSValue emit(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    size_t length;
    const char *bytes = JS_ToCStringLen(ctx, &length, argv[0]);
    if (!bytes)
        return JS_EXCEPTION;
    for (size_t sent = 0; sent < length;) {
        ssize_t n = write(EVENTS, bytes + sent, length - sent);
        if (n <= 0)
            _Exit(130);
        sent += n;
    }
    JS_FreeCString(ctx, bytes);
    if (write(EVENTS, "\n", 1) != 1)
        _Exit(130);
    return JS_UNDEFINED;
}

static JSValue capture(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv, int hook) {
    JSValue *slot = hook ? &state.unhandled : &state.site;
    JSValue old = *slot;
    *slot = JS_DupValue(ctx, argv[0]);
    JS_FreeValue(ctx, old);
    return JS_UNDEFINED;
}

static JSValue origin(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    return JS_DupValue(ctx, qjs_app_rejection_site(ctx, argv[0]));
}

static JSValue job(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    return JS_NewBool(ctx, state.job);
}

QJSAppDebug *qjs_debug_start(JSContext *ctx) {
    static const JSCFunctionListEntry methods[] = {
        JS_CFUNC_DEF("read", 1, receive),
        JS_CFUNC_DEF("send", 1, emit),
        JS_CFUNC_DEF("job", 0, job),
        JS_CFUNC_DEF("origin", 1, origin),
        JS_CFUNC_MAGIC_DEF("capture", 1, capture, 0),
        JS_CFUNC_MAGIC_DEF("onFailure", 1, capture, 1),
    };
    state.site = state.unhandled = JS_UNDEFINED;
    JSValue api = JS_NewObject(ctx);
    if (JS_IsException(api) ||
        JS_SetPropertyFunctionList(ctx, api, methods, sizeof(methods) / sizeof(*methods)) < 0) {
        JS_FreeValue(ctx, api);
        return NULL;
    }
    JSValue global = JS_GetGlobalObject(ctx);
    int status = JS_SetPropertyStr(ctx, global, "__gultallDebugger", api);
    JS_FreeValue(ctx, global);
    pthread_t thread;
    if (status < 0 || pthread_create(&thread, NULL, reader, NULL))
        return NULL;
    pthread_detach(thread);
    return &state;
}
