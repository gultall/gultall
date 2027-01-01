/* One thread owns the desktop session, QuickJS values and pending input.
 * Paint borrows native pixels synchronously. Everything else crosses a FIFO
 * so script can close a window or recursively pump outside the ABI call. */
#include "qjs_window.h"
#include "image_decode.h"
#include "qjs_canvas.h"
#include "ui.h"
#include <errno.h>
#include <dirent.h>
#include <sys/stat.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

int qjs_window_preferences(const char *home, const char *name, const char *json,
                           size_t length, char **output, size_t *size) {
    if (!home || !*home)
        return EINVAL;
    size_t capacity = json ? 0 : 4 * 1024 * 1024;
    if (capacity && !(*output = malloc(capacity)))
        return ENOMEM;
    int64_t rc = gultall_ui_v2_preferences(
        (gultall_ui_span_v1){(const uint8_t *)home, strlen(home)},
        (gultall_ui_span_v1){(const uint8_t *)name, strlen(name)},
        (gultall_ui_span_v1){(const uint8_t *)json, length}, (uint8_t *)*output, capacity);
    if (rc < 0)
        return -rc;
    *size = rc;
    return 0;
}

typedef struct Window {
    struct Window *next;
    JSContext *ctx;
    uint64_t handle;
    JSValue callback;
    gultall_ui_span_v1 title, lines[9];
    gultall_ui_control_v1 *controls;
    uint64_t *ids;
} Window;

typedef struct Event {
    struct Event *next;
    uint64_t handle;
    uint32_t id;
    JSValue value;
} Event;

static Window *windows;
static Event *first, **tail = &first;
static JSContext *owner;
static int painting;

JSContext *qjs_window_context(void *context) {
    return ((Window *)context)->ctx;
}

static Window **lookup(uint64_t handle) {
    Window **slot = &windows;
    while (*slot && (*slot)->handle != handle)
        slot = &(*slot)->next;
    return slot;
}

static int dispatch(Window *window, uint32_t id, JSValue event) {
    JSContext *ctx = window->ctx;
    /* A nested close can free window during the call. */
    JSValue callback = JS_DupValue(ctx, window->callback);
    JSValue args[] = {JS_NewUint32(ctx, id), event};
    JSValue result = JS_Call(ctx, callback, JS_UNDEFINED, 2, args);
    JS_FreeValue(ctx, callback);
    JS_FreeValue(ctx, result);
    return JS_IsException(result) ? -1 : 0;
}

int64_t qjs_window_event(void *context, uint64_t handle, uint64_t id, JSValue event) {
    Window *w = context;
    JSContext *ctx = w->ctx;
    if (!JS_HasException(ctx)) {
        JSValue type = JS_GetPropertyStr(ctx, event, "type");
        const char *name = JS_IsString(type) ? JS_ToCString(ctx, type) : NULL;
        int paint = name && !strcmp(name, "paint");
        if (name)
            JS_FreeCString(ctx, name);
        JS_FreeValue(ctx, type);
        if (paint) {
            painting = 1;
            dispatch(w, id, event);
            painting = 0;
        } else if (!JS_HasException(ctx)) {
            Event *e = malloc(sizeof(*e));
            if (e) {
                *e = (Event){NULL, handle, id, event};
                *tail = e;
                tail = &e->next;
                return 0;
            }
            JS_ThrowOutOfMemory(ctx);
        }
    }
    JS_FreeValue(ctx, event);
    return JS_HasException(ctx) ? -1 : 0;
}

static int64_t dismiss(void *context, uint64_t window, uint64_t id, uint32_t value,
                       gultall_ui_span_v1 text) {
    JSContext *ctx = qjs_window_context(context);
    JSValue event = JS_NewObjectProto(ctx, JS_NULL);
    if (!JS_IsException(event)) {
        JS_SetPropertyStr(ctx, event, "type", JS_NewString(ctx, "close"));
        JS_SetPropertyStr(ctx, event, "choice", JS_NewUint32(ctx, value));
    }
    return qjs_window_event(context, window, id, event);
}

static void release(Window *w) {
    JSContext *ctx = w->ctx;
    JS_FreeValue(ctx, w->callback);
    if (w->title.data)
        JS_FreeCString(ctx, (const char *)w->title.data);
    for (int i = 0; i < 9 && w->lines[i].data; ++i)
        JS_FreeCString(ctx, (const char *)w->lines[i].data);
    free(w->ids);
    free(w->controls);
    free(w);
}

/* Unlink before any script callback. Discard queued input for this generation
 * without disturbing the order of events for the surviving windows. */
static Window *unlink_window(Window **slot) {
    Window *w = *slot;
    *slot = w->next;
    Event **link = &first;
    while (*link) {
        Event *e = *link;
        if (e->handle == w->handle) {
            *link = e->next;
            JS_FreeValue(w->ctx, e->value);
            free(e);
        } else {
            link = &e->next;
        }
    }
    tail = link;
    return w;
}

static JSValue failure(JSContext *ctx, int64_t error) {
    if (JS_HasException(ctx))
        return JS_EXCEPTION;
    return JS_ThrowInternalError(ctx, "desktop window error (%d)", (int)error);
}

int qjs_window_poll(JSContext *ctx, void *opaque) {
    if (!windows)
        return 0;
    if (!first) {
        uint64_t closed;
        int64_t result = gultall_ui_v2_pump(&closed);
        if (result < 0 || closed || JS_HasException(ctx)) {
            failure(ctx, result);
            if (closed) {
                /* Native storage has already gone away. A null event tells
                 * the form to retire its tree outside the native pump. */
                Window **slot = lookup(closed);
                if (*slot) {
                    Window *w = unlink_window(slot);
                    JSValue error = JS_GetException(ctx);
                    if (dispatch(w, 0, JS_NULL) < 0)
                        JS_FreeValue(ctx, JS_GetException(ctx));
                    release(w);
                    JS_Throw(ctx, error);
                }
            }
            return -1;
        }
    }
    /* Drain each native batch before accepting more, including recursively.
     * The bounded pass prevents a busy desktop from starving timer work. */
    for (int i = 0; i < 64 && first; i++) {
        Event *e = first;
        first = e->next;
        if (!first)
            tail = &first;
        Window *w = *lookup(e->handle);
        int rc = w ? dispatch(w, e->id, e->value) : 0;
        JS_FreeValue(ctx, e->value);
        free(e);
        if (rc < 0)
            return -1;
    }
    return windows != NULL;
}

static int number(JSContext *ctx, JSValue value, uint32_t *out) {
    double n;
    if (!JS_IsNumber(value) || JS_ToFloat64(ctx, &n, value) < 0 ||
        !(n >= 0 && n <= UINT32_MAX) || (uint32_t)n != n)
        return -1;
    *out = (uint32_t)n;
    return 0;
}

static int property(JSContext *ctx, JSValue object, const char *key, uint32_t *out) {
    JSValue value = JS_GetPropertyStr(ctx, object, key);
    int result = number(ctx, value, out);
    JS_FreeValue(ctx, value);
    return result;
}

static int string(JSContext *ctx, JSValue value, gultall_ui_span_v1 *span) {
    if (!JS_IsString(value))
        return -1;
    span->data = (const uint8_t *)JS_ToCStringLen(ctx, &span->len, value);
    return span->data ? 0 : -1;
}

static int controls(Window *w, JSValue array, uint32_t count) {
    JSContext *ctx = w->ctx;
    if (!count)
        return 0;
    w->controls = calloc(count, sizeof(*w->controls));
    w->ids = calloc(count, sizeof(*w->ids));
    if (!w->controls || !w->ids) {
        JS_ThrowOutOfMemory(ctx);
        return -1;
    }
    for (uint32_t i = 0; i < count; ++i) {
        JSValue obj = JS_GetPropertyUint32(ctx, array, i);
        gultall_ui_control_v1 *c = &w->controls[i];
        c->kind = PUI_CANVAS;
        uint32_t id;
        int invalid = !JS_IsObject(obj) || property(ctx, obj, "id", &id)
            || property(ctx, obj, "flags", &c->flags)
            || property(ctx, obj, "x", &c->x) || property(ctx, obj, "y", &c->y)
            || property(ctx, obj, "width", &c->width) || property(ctx, obj, "height", &c->height);
        JS_FreeValue(ctx, obj);
        if (invalid)
            return -1;
        w->ids[i] = id;
    }
    return 0;
}

/* open(title,width,height,owner,controls,callback[,tool])
 * An explicit boolean joins a modeless group, omitting it keeps owner modality.
 * message(title,icon,buttons,owner,lines,callback,defaultChoice) */
static JSValue create(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args, int message) {
    uint32_t a, b, parent, count, choice;
    if (painting || argc < 6 + message || !JS_IsFunction(ctx, args[5])
        || number(ctx, args[1], &a) || number(ctx, args[2], &b) || number(ctx, args[3], &parent)
        || (message && number(ctx, args[6], &choice))
        || JS_IsArray(ctx, args[4]) != 1 || property(ctx, args[4], "length", &count)
        /* Bound quadratic native ID checks. Stock messages have at most
           eight body lines plus an optional custom caption. */
        || count > (message ? 9 : 4096))
        return failure(ctx, -22);
    bool grouped = !message && argc >= 7 && !JS_IsUndefined(args[6]);
    if (!message && (argc > 8 || (argc == 8 && !JS_IsBool(args[7]))
                     || (grouped && (!parent || !JS_IsBool(args[6])))))
        return failure(ctx, -22);
    uint32_t flags = grouped ? (JS_ToBool(ctx, args[6]) ? PUI_TOOL : 0)
                             : (parent ? PUI_MODAL : 0);
    if (!message && argc == 8 && JS_ToBool(ctx, args[7])) flags |= PUI_NO_MENU;
    Window *w = calloc(1, sizeof(*w));
    if (!w)
        return JS_ThrowOutOfMemory(ctx);
    w->ctx = ctx;
    w->callback = JS_DupValue(ctx, args[5]);
    int64_t result = -22;
    if (string(ctx, args[0], &w->title))
        goto failed;
    if (message) {
        for (uint32_t i = 0; i < count; ++i) {
            JSValue line = JS_GetPropertyUint32(ctx, args[4], i);
            int invalid = string(ctx, line, &w->lines[i]);
            JS_FreeValue(ctx, line);
            if (invalid)
                goto failed;
        }
        gultall_ui_message_config_v1 config = {
            sizeof(config), w->title, {w->lines, count}, a, b, choice, 0
        };
        result = gultall_ui_v2_message(parent, &config, dismiss, w, &w->handle);
    } else {
        if (controls(w, args[4], count))
            goto failed;
        gultall_ui_form_v2 form = {
            .size = sizeof(form), .title = w->title, .width = a, .height = b,
            .controls = w->controls, .ids = w->ids, .count = count, .group = parent,
            .flags = PUI_DEFER_CLOSE | flags,
            .event = dismiss, .context = w, .canvas = qjs_canvas_event
        };
        result = gultall_ui_v2_open(&form, &w->handle);
    }
    if (result < 0)
        goto failed;
    if (w->handle > UINT32_MAX) {
        gultall_ui_v2_close(w->handle);
        result = -75;
        goto failed;
    }
    w->next = windows;
    windows = w;
    return JS_NewUint32(ctx, w->handle);
failed:
    release(w);
    return failure(ctx, result);
}

enum { CLOSE, INVALIDATE, FOCUS, CAPTURE, DISPLAY };
static JSValue operation(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args, int op) {
    uint32_t handle, id;
    if (painting)
        return JS_ThrowTypeError(ctx, "window operation during paint");
    if (op == DISPLAY) {
        int64_t rc = windows ? gultall_ui_v2_update_display() : 0;
        return rc < 0 || JS_HasException(ctx) ? failure(ctx, rc) : JS_UNDEFINED;
    }
    if (number(ctx, args[0], &handle)
        || (op >= FOCUS && number(ctx, args[1], &id))
        || (op == CAPTURE && !JS_IsBool(args[2])))
        return failure(ctx, -22);
    Window **slot = lookup(handle);
    if (!*slot)
        return failure(ctx, -116);
    int64_t rc;
    if (op == CLOSE) {
        rc = gultall_ui_v2_close(handle);
        if (!rc)
            release(unlink_window(slot));
    } else if (op == INVALIDATE)
        rc = gultall_ui_v2_invalidate(handle);
    else if (op == FOCUS)
        rc = gultall_ui_v2_focus(handle, id);
    else
        rc = gultall_ui_v2_capture_pointer(handle, id, JS_ToBool(ctx, args[2]));
    return rc < 0 ? failure(ctx, rc) : JS_UNDEFINED;
}

static JSValue placement(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    uint32_t handle, rect[4] = {0};
    if (painting || (argc != 1 && argc != 5) || number(ctx, args[0], &handle))
        return failure(ctx, -22);
    for (int i = 1; i < argc; ++i)
        if (number(ctx, args[i], &rect[i - 1]))
            return failure(ctx, -22);
    int64_t rc = gultall_ui_v2_placement(handle, argc == 5, rect);
    if (rc < 0)
        return failure(ctx, rc);
    if (argc == 5)
        return JS_UNDEFINED;
    JSValue array = JS_NewArray(ctx);
    if (JS_IsException(array))
        return array;
    for (int i = 0; i < 4; ++i)
        if (JS_SetPropertyUint32(ctx, array, i, JS_NewUint32(ctx, rect[i])) < 0) {
            JS_FreeValue(ctx, array);
            return JS_EXCEPTION;
        }
    return array;
}

static JSValue clipboard(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    if (painting)
        return failure(ctx, -EINVAL);
    size_t len = 0, capacity = argc ? 0 : 4 * 1024 * 1024;
    const char *input = argc ? JS_ToCStringLen(ctx, &len, args[0]) : NULL;
    if (argc && !input)
        return JS_EXCEPTION;
    uint8_t *output = capacity ? js_malloc(ctx, capacity) : NULL;
    if (capacity && !output)
        return JS_EXCEPTION;
    int64_t rc = gultall_ui_v2_clipboard(
        (gultall_ui_span_v1){(const uint8_t *)input, len}, output, capacity);
    JSValue result = rc < 0 ? failure(ctx, rc) :
        argc ? JS_UNDEFINED : JS_NewStringLen(ctx, (const char *)output, rc);
    JS_FreeCString(ctx, input);
    js_free(ctx, output);
    return result;
}

static JSValue home_directory(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    const char *home = getenv("HOME");
    return JS_NewString(ctx, home && *home ? home : "/");
}

static JSValue list_directory(JSContext *ctx, const char *path) {
    DIR *dir = opendir(path);
    if (!dir)
        return failure(ctx, -errno);
    JSValue result = JS_NewArray(ctx);
    uint32_t index = 0;
    while (!JS_IsException(result)) {
        errno = 0;
        struct dirent *entry = readdir(dir);
        if (!entry) {
            if (errno) {
                JS_FreeValue(ctx, result);
                result = failure(ctx, -errno);
            }
            break;
        }
        const char *name = entry->d_name;
        if (!strcmp(name, ".") || !strcmp(name, ".."))
            continue;
        if (index >= 16384) {
            JS_FreeValue(ctx, result);
            result = failure(ctx, -EOVERFLOW);
            break;
        }
        /* The hosted stat adapter supports absolute paths and AT_FDCWD,
         * not a relative path against dirfd. Enumeration already gives the
         * native kind. Follow links only for display, then recheck on Open. */
        bool folder = entry->d_type == DT_DIR;
        size_t length = strlen(name);
        if (entry->d_type == DT_LNK || entry->d_type == DT_UNKNOWN) {
            size_t base = strlen(path);
            char *full = js_malloc(ctx, base + length + 2);
            if (!full) {
                JS_FreeValue(ctx, result);
                result = JS_EXCEPTION;
                break;
            }
            memcpy(full, path, base);
            full[base] = '/';
            memcpy(full + base + 1, name, length + 1);
            struct stat st;
            int status = stat(full, &st);
            js_free(ctx, full);
            if (status < 0) continue;
            folder = S_ISDIR(st.st_mode);
        }
        char *item = js_malloc(ctx, length + 1);
        if (!item) {
            JS_FreeValue(ctx, result);
            result = JS_EXCEPTION;
            break;
        }
        memcpy(item, name, length);
        if (folder)
            item[length++] = '/';
        JSValue value = JS_NewStringLen(ctx, item, length);
        js_free(ctx, item);
        if (JS_IsException(value) || JS_SetPropertyUint32(ctx, result, index++, value) < 0) {
            JS_FreeValue(ctx, result);
            result = JS_EXCEPTION;
        }
    }
    closedir(dir);
    return result;
}

static JSValue dialog_path(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args,
                           int list) {
    if (painting || !argc)
        return failure(ctx, -EINVAL);
    size_t len;
    const char *path = JS_ToCStringLen(ctx, &len, args[0]);
    if (!path)
        return JS_EXCEPTION;
    JSValue result;
    if (*path != '/' || strlen(path) != len)
        result = failure(ctx, -EINVAL);
    else if (list)
        result = list_directory(ctx, path);
    else {
        struct stat st;
        int kind = stat(path, &st) < 0 ? (errno == ENOENT ? 0 : -1) :
            S_ISDIR(st.st_mode) ? 2 : S_ISREG(st.st_mode) ? 1 : -1;
        result = JS_NewInt32(ctx, kind);
    }
    JS_FreeCString(ctx, path);
    return result;
}

/* The packaged application and the inert design preview share one bounded,
 * in-memory decoder. Keep the caller's input borrowed only until close. */
static JSValue decode_image(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    size_t size;
    uint8_t *data = JS_GetArrayBuffer(ctx, &size, args[0]);
    if (!data) return JS_EXCEPTION;
    ImageDecoder *decoder;
    ImageFrame frame;
    if (image_open_bounded(data, size, false, 2048, &decoder, &frame))
        return JS_ThrowTypeError(ctx, "unsupported or invalid image (maximum 2048 x 2048)");
    size_t count = frame.width * frame.height;
    JSValue pixels = JS_NewArrayBufferCopy(ctx, (const uint8_t *)frame.pixels, count * 4);
    image_close(decoder);
    if (JS_IsException(pixels)) return pixels;
    uint8_t *out = JS_GetArrayBuffer(ctx, &size, pixels);
    for (size_t i = 0; i < count; i++, out += 4) {
        /* Premultiplied BGRA to straight RGBA, as required by Graphics.image. */
        unsigned a = out[3], b = out[0];
        if (!a) continue;
        out[0] = (out[2] * 255 + a / 2) / a;
        out[1] = (out[1] * 255 + a / 2) / a;
        out[2] = (b * 255 + a / 2) / a;
    }
    JSValue result = JS_NewObject(ctx);
    if (JS_IsException(result)) JS_FreeValue(ctx, pixels);
    else {
        JS_SetPropertyStr(ctx, result, "pixels", pixels);
        JS_SetPropertyStr(ctx, result, "width", JS_NewUint32(ctx, frame.width));
        JS_SetPropertyStr(ctx, result, "height", JS_NewUint32(ctx, frame.height));
    }
    return result;
}

static JSValue open_file(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    uint32_t handle;
    gultall_ui_span_v1 title, initial;
    if (painting || argc != 3 || number(ctx, args[0], &handle) || !*lookup(handle)
        || string(ctx, args[1], &title))
        return failure(ctx, -EINVAL);
    if (string(ctx, args[2], &initial)) {
        JS_FreeCString(ctx, (const char *)title.data);
        return failure(ctx, -EINVAL);
    }
    const char *home = getenv("HOME");
    if (!home || !*home) home = "/";
    uint8_t path[4096];
    int64_t rc = gultall_ui_v2_open_file(handle, title,
        (gultall_ui_span_v1){(const uint8_t *)home, strlen(home)}, initial, path, sizeof path);
    JS_FreeCString(ctx, (const char *)initial.data);
    JS_FreeCString(ctx, (const char *)title.data);
    if (rc < 0) return failure(ctx, rc);
    return rc ? JS_NewStringLen(ctx, (const char *)path, rc) : JS_UNDEFINED;
}

static const JSCFunctionListEntry methods[] = {
    JS_CFUNC_DEF("openFile", 3, open_file),
    JS_CFUNC_DEF("decodeImage", 1, decode_image),
    JS_CFUNC_DEF("clipboard", 0, clipboard),
    JS_CFUNC_DEF("home", 0, home_directory),
    JS_CFUNC_MAGIC_DEF("directory", 1, dialog_path, 1),
    JS_CFUNC_MAGIC_DEF("pathKind", 1, dialog_path, 0),
    JS_CFUNC_DEF("placement", 1, placement),
    JS_CFUNC_MAGIC_DEF("open", 6, create, 0),
    JS_CFUNC_MAGIC_DEF("message", 7, create, 1),
    JS_CFUNC_MAGIC_DEF("close", 1, operation, CLOSE),
    JS_CFUNC_MAGIC_DEF("invalidate", 1, operation, INVALIDATE),
    JS_CFUNC_MAGIC_DEF("focus", 2, operation, FOCUS),
    JS_CFUNC_MAGIC_DEF("capturePointer", 3, operation, CAPTURE),
    JS_CFUNC_MAGIC_DEF("updateDisplay", 0, operation, DISPLAY),
};

int qjs_window_init(JSContext *ctx) {
    if (owner) {
        JS_ThrowTypeError(ctx, "desktop already active");
        return -1;
    }
    JSValue api = JS_NewObject(ctx);
    if (JS_IsException(api)
        || JS_SetPropertyFunctionList(ctx, api, methods, sizeof(methods) / sizeof(*methods)) < 0) {
        JS_FreeValue(ctx, api);
        return -1;
    }
    JSValue global = JS_GetGlobalObject(ctx);
    int result = JS_SetPropertyStr(ctx, global, "NativeWindow", api);
    JS_FreeValue(ctx, global);
    if (result < 0)
        return -1;
    owner = ctx;
    return 0;
}

void qjs_window_destroy(JSContext *ctx) {
    if (ctx != owner)
        return;
    while (windows) {
        Window *w = windows;
        windows = w->next;
        gultall_ui_v2_close(w->handle);
        release(w);
    }
    while (first) {
        Event *e = first;
        first = e->next;
        JS_FreeValue(ctx, e->value);
        free(e);
    }
    tail = &first;
    owner = NULL;
}
