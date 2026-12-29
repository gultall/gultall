#include "qjs_canvas.h"

/* Capture only the generation. Retaining this closure cannot retain the
 * frame, and native validation rejects old generations during later paints. */
static JSValue draw(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv,
                    int magic, JSValue *data) {
    (void)self;
    (void)magic;
    uint32_t lo, hi;
    if (JS_ToUint32(ctx, &lo, data[0]) || JS_ToUint32(ctx, &hi, data[1]))
        return JS_EXCEPTION;
    int32_t args[10];
    if (argc != 11) return JS_ThrowTypeError(ctx, "invalid drawing arguments");
    for (int i = 0; i < 10; ++i) {
        double n;
        if (!JS_IsNumber(argv[i]) || JS_ToFloat64(ctx, &n, argv[i]) ||
            !(n >= INT32_MIN && n <= INT32_MAX) || (int32_t)n != n)
            return JS_ThrowRangeError(ctx, "expected signed pixel integer");
        args[i] = (int32_t)n;
    }
    gultall_ui_draw_v2 cmd = {
        args[0], args[1], args[2], args[3], args[4], args[5],
        args[6], args[7], args[8], args[9], {0}
    };
    const char *text = NULL;
    if (cmd.op == PUI_IMAGE) {
        cmd.data.data = JS_GetArrayBuffer(ctx, &cmd.data.len, argv[10]);
        if (!cmd.data.data) return JS_EXCEPTION;
    } else if (cmd.op == PUI_DRAW_TEXT || cmd.op == PUI_MEASURE ||
               cmd.op == PUI_SIZED_TEXT || cmd.op == PUI_SIZED_MEASURE ||
               cmd.op == PUI_CELL_TEXT || cmd.op == PUI_DRAW_BUTTON) {
        if (!JS_IsString(argv[10])) return JS_ThrowTypeError(ctx, "expected UTF-8 text");
        text = JS_ToCStringLen(ctx, &cmd.data.len, argv[10]);
        if (!text) return JS_EXCEPTION;
        cmd.data.data = (const uint8_t *)text;
    }
    int64_t result = gultall_ui_v2_draw(((uint64_t)hi << 32) | lo, &cmd);
    JS_FreeCString(ctx, text);
    if (result == -116) return JS_ThrowReferenceError(ctx, "paint has ended");
    if (result < 0) return JS_ThrowRangeError(ctx, "draw failed (%ld)", (long)result);
    return JS_NewInt64(ctx, result);
}

static int put(JSContext *ctx, JSValue obj, const char *key, JSValue value) {
    return JS_IsException(value) ||
        JS_DefinePropertyValueStr(ctx, obj, key, value, JS_PROP_C_W_E) < 0;
}

int64_t qjs_canvas_event(void *context, uint64_t window, uint64_t id,
                         const gultall_ui_canvas_event_v2 *e) {
    static const char *const names[] = {
        "paint", "pointerDown", "pointerUp", "pointerMove", "pointerCancel", "keyDown", "keyUp", "wheel"
    };
    JSContext *ctx = qjs_window_context(context);
    if (e->type > PUI_WHEEL) return -22;
    JSValue obj = JS_NewObject(ctx);
    if (JS_IsException(obj)) return -1;
    if (put(ctx, obj, "type", JS_NewString(ctx, names[e->type])) ||
        put(ctx, obj, "width", JS_NewUint32(ctx, e->width)) ||
        put(ctx, obj, "height", JS_NewUint32(ctx, e->height)) ||
        put(ctx, obj, "focused", JS_NewBool(ctx, e->focused)) ||
        put(ctx, obj, "code", e->type == PUI_WHEEL ? JS_NewInt32(ctx, (int32_t)e->code)
                                                   : JS_NewUint32(ctx, e->code)) ||
        put(ctx, obj, "character", JS_NewInt32(ctx, e->x)) ||
        put(ctx, obj, "shift", JS_NewBool(ctx, e->shift)) ||
        put(ctx, obj, "ctrl", JS_NewBool(ctx, e->ctrl)) ||
        put(ctx, obj, "repeat", JS_NewBool(ctx, e->repeat)) ||
        put(ctx, obj, "x", JS_NewInt32(ctx, e->x)) ||
        put(ctx, obj, "y", JS_NewInt32(ctx, e->y))) goto failed;
    if (e->type == PUI_PAINT) {
        JSValue token[] = {JS_NewUint32(ctx, e->paint), JS_NewUint32(ctx, e->paint >> 32)};
        if (put(ctx, obj, "draw", JS_NewCFunctionData(ctx, draw, 11, 0, 2, token))) goto failed;
    }
    return qjs_window_event(context, window, id, obj);
failed:
    JS_FreeValue(ctx, obj);
    return -1;
}
