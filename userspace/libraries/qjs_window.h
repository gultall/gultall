#ifndef GULTALL_QJS_WINDOW_H
#define GULTALL_QJS_WINDOW_H

#include <quickjs.h>

/* One app context per process. Initialize before qjs_app_run, supply poll
 * in QJSAppHooks, destroy after run before releasing the context. */
int qjs_window_init(JSContext *ctx);
int qjs_window_poll(JSContext *ctx, void *opaque);
void qjs_window_destroy(JSContext *ctx);

int qjs_window_preferences(const char *home, const char *name, const char *json,
                           size_t length, char **output, size_t *size);

/* Canvas bridge. Consumes event, including on failure. */
JSContext *qjs_window_context(void *context);
int64_t qjs_window_event(void *context, uint64_t window, uint64_t id, JSValue event);
#endif
