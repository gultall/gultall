#ifndef GULTALL_QJS_CANVAS_H
#define GULTALL_QJS_CANVAS_H

#include <quickjs.h>
#include "ui.h"

/* The host owns the context and consumes each JS event. Dispatch paint
 * immediately. Input can be queued until the native pump returns. */
JSContext *qjs_window_context(void *context);
int64_t qjs_window_event(void *context, uint64_t window, uint64_t id, JSValue event);
int64_t qjs_canvas_event(void *context, uint64_t window, uint64_t id,
                         const gultall_ui_canvas_event_v2 *event);

#endif
