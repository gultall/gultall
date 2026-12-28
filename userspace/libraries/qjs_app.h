#ifndef GULTALL_QJS_APP_H
#define GULTALL_QJS_APP_H

#include <quickjs.h>
#include <stdbool.h>
#include <stdatomic.h>

/* Optional adapters live through qjs_app_run. poll is a nonblocking, bounded
 * UI-thread batch. Return positive while a window/event source is live,
 * zero when idle and closed, negative on error (with a pending JS exception).
 * request runs off-thread, must observe cancellation, and returns errno or
 * zero with a malloc'd UTF-8 buffer. Never enter QuickJS from request. */
typedef struct {
    void *opaque;
    int (*poll)(JSContext *, void *);
    int (*request)(void *, const char *url, const atomic_bool *cancelled,
                   char **data, size_t *length);
    /* Like request, may also run synchronously. NULL json loads a snapshot.
     * A non-NULL json updates the personal layer. Return positive errno. */
    int (*preferences)(const char *home, const char *name, const char *json,
                           size_t length, char **output, size_t *size);
} QJSAppHooks;

/* One fresh context and runtime per app. Consumes the compiled entry module.
 * Reserves the context opaque and runtime rejection tracker. Destroy the
 * context/runtime after return. All JS values passed to dispatch are borrowed.
 * A positive peer ID comes from Application.peer. Dispatch returns 0 for a
 * stale peer, 1 after delivery or -1 with a pending exception. */
int qjs_app_run(JSContext *ctx, JSValue module, const QJSAppHooks *hooks);
int qjs_app_dispatch(JSContext *ctx, int32_t peer, JSValueConst callback,
                     int argc, JSValueConst *argv);

/* Optional debugger state owned by the runner on the UI thread. Initialize
 * both values to JS_UNDEFINED and release them after the run. Each pending
 * rejection retains its own site until it is handled or reported. */
typedef struct {
    JSValue site, unhandled;
    bool job;
} QJSAppDebug;
/* Borrowed until the promise is handled or the run ends. */
JSValueConst qjs_app_rejection_site(JSContext *ctx, JSValueConst promise);
int qjs_app_run_debug(JSContext *ctx, JSValue module, const QJSAppHooks *hooks,
                      QJSAppDebug *debug);

#endif
