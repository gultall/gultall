/* Single-threaded QuickJS dispatch. Only byte buffers cross worker boundaries. */
#include "qjs_app.h"
#include <errno.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

enum { JOB_BATCH = 32, MAX_TASKS = 256, MAX_IO = 8, MAX_FILE = 4 * 1024 * 1024 };
enum { TIMER, READ, REQUEST, WRITE, LOAD, SAVE };

typedef struct Peer {
    struct Peer *next;
    int32_t id;
    JSValue receiver;
} Peer;

typedef struct {
    int32_t id, peer;
    JSValue callback;
    int kind;
    int64_t deadline;
    /* Initialized before pthread_create. Only the UI thread reads the fields
       above. Worker results below are published via done, then joined. */
    pthread_t worker;
    const QJSAppHooks *hooks;
    const char *input, *value;
    char *home;
    size_t value_length;
    atomic_bool cancelled, done;
    int error;
    char *data;
    size_t length;
} Task;

typedef struct Rejection {
    struct Rejection *next;
    JSValue promise, reason, site;
} Rejection;

typedef struct {
    const QJSAppHooks *hooks;
    QJSAppDebug *debug;
    Peer *peers;
    Rejection *rejections;
    Task *tasks[MAX_TASKS];
    int32_t last_id;
    int io, status;
    bool exiting, lost_rejection;
} App;

static int64_t now_ms(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts))
        return -1;
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static int read_text(Task *task) {
    FILE *file = fopen(task->input, "rb");
    if (!file)
        return errno;
    int error = 0;
    struct stat st;
    if (fstat(fileno(file), &st))
        error = errno;
    else if (!S_ISREG(st.st_mode))
        error = EINVAL;
    else if ((uint64_t)st.st_size > MAX_FILE)
        error = EFBIG;
    else if (!(task->data = malloc(st.st_size + 1)))
        error = ENOMEM;
    else {
        size_t limit = st.st_size + 1;
        while (task->length < limit && !atomic_load(&task->cancelled)) {
            size_t chunk = limit - task->length;
            if (chunk > 16384)
                chunk = 16384;
            size_t n = fread(task->data + task->length, 1, chunk, file);
            task->length += n;
            if (n < chunk) {
                if (ferror(file))
                    error = EIO;
                break;
            }
        }
        if (task->length == limit)
            error = EAGAIN; /* grew during read */
    }
    if (fclose(file) && !error)
        error = EIO;
    return error;
}

static int write_text(Task *task) {
    FILE *file = fopen(task->input, "wb");
    if (!file)
        return errno;
    int error = fwrite(task->value, 1, task->value_length, file) == task->value_length
        ? 0 : EIO;
    if (fclose(file) && !error)
        error = EIO;
    return error;
}

static void *perform(void *arg) {
    Task *task = arg;
    if (task->kind == READ)
        task->error = read_text(task);
    else if (task->kind == WRITE)
        task->error = write_text(task);
    else if (task->kind == LOAD || task->kind == SAVE)
        task->error = task->hooks && task->hooks->preferences
            ? task->hooks->preferences(task->home, task->input, task->value, task->value_length,
                                        &task->data, &task->length) : ENOTSUP;
    else if (task->hooks && task->hooks->request)
        task->error = task->hooks->request(task->hooks->opaque, task->input,
                                          &task->cancelled, &task->data, &task->length);
    else
        task->error = ENOTSUP;
    atomic_store_explicit(&task->done, true, memory_order_release);
    return NULL;
}

static void release(JSContext *ctx, Task *task) {
    JS_FreeValue(ctx, task->callback);
    if (task->input)
        JS_FreeCString(ctx, task->input);
    if (task->value)
        JS_FreeCString(ctx, task->value);
    free(task->home);
    free(task->data);
    free(task);
}

static Peer **lookup(App *app, int32_t id) {
    Peer **p = &app->peers;
    while (*p && (*p)->id != id)
        p = &(*p)->next;
    return p;
}

static bool integer(JSValueConst value, int32_t *out) {
    if (JS_VALUE_GET_TAG(value) == JS_TAG_FLOAT64) {
        double n = JS_VALUE_GET_FLOAT64(value);
        if (!(n >= 0 && n <= INT32_MAX))
            return false;
        *out = (int32_t)n;
        return *out == n;
    }
    if (JS_VALUE_GET_TAG(value) != JS_TAG_INT)
        return false;
    *out = JS_VALUE_GET_INT(value);
    return *out >= 0;
}

static JSValue peer(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    App *app = JS_GetContextOpaque(ctx);
    if (!JS_IsObject(argv[0]))
        return JS_ThrowTypeError(ctx, "expected peer receiver");
    if (app->last_id == INT32_MAX)
        return JS_ThrowRangeError(ctx, "application IDs exhausted");
    Peer *p = malloc(sizeof(*p));
    if (!p)
        return JS_ThrowOutOfMemory(ctx);
    *p = (Peer){app->peers, ++app->last_id, JS_DupValue(ctx, argv[0])};
    app->peers = p;
    return JS_NewInt32(ctx, p->id);
}

static JSValue schedule(JSContext *ctx, JSValueConst self, int argc,
                        JSValueConst *argv, int kind) {
    App *app = JS_GetContextOpaque(ctx);
    int32_t id, delay = 0;
    bool sync = kind != TIMER && kind != REQUEST && JS_IsNull(argv[0]);
    id = 0;
    if (!sync && (!integer(argv[0], &id) || !*lookup(app, id) || !JS_IsFunction(ctx, argv[2])))
        return JS_ThrowTypeError(ctx, "expected live peer and callback");
    if (kind == TIMER ? !integer(argv[1], &delay) : !JS_IsString(argv[1]))
        return JS_ThrowTypeError(ctx, "invalid delay or path");
    int slot = 0;
    while (slot < MAX_TASKS && app->tasks[slot])
        ++slot;
    if (app->exiting || (!sync && (slot == MAX_TASKS || (kind != TIMER && app->io == MAX_IO)))
        || app->last_id == INT32_MAX)
        return JS_ThrowRangeError(ctx, "application cannot schedule more work");
    Task *task = calloc(1, sizeof(*task));
    if (!task)
        return JS_ThrowOutOfMemory(ctx);
    task->id = ++app->last_id;
    task->peer = id;
    task->kind = kind;
    task->callback = JS_DupValue(ctx, argv[2]);
    task->hooks = app->hooks;
    atomic_init(&task->cancelled, false);
    atomic_init(&task->done, false);
    if (kind == TIMER) {
        int64_t now = now_ms();
        if (now < 0) {
            release(ctx, task);
            return JS_ThrowInternalError(ctx, "monotonic clock unavailable");
        }
        task->deadline = now + delay;
    } else {
        size_t n;
        task->input = JS_ToCStringLen(ctx, &n, argv[1]);
        if (!task->input) {
            release(ctx, task);
            return JS_EXCEPTION;
        }
        if (!n || memchr(task->input, 0, n)) {
            release(ctx, task);
            return JS_ThrowTypeError(ctx, "empty or NUL-containing path");
        }
        if (kind == LOAD || kind == SAVE) {
            /* Environment mutation belongs to the interpreter thread. */
            const char *home = getenv("HOME");
            if (!home || !*home || !(task->home = strdup(home))) {
                release(ctx, task);
                return home && *home ? JS_ThrowOutOfMemory(ctx)
                                     : JS_ThrowTypeError(ctx, "missing HOME");
            }
        }
        if (kind == WRITE || kind == SAVE) {
            if (!JS_IsString(argv[3])) {
                release(ctx, task);
                return JS_ThrowTypeError(ctx, "expected text");
            }
            task->value = JS_ToCStringLen(ctx, &task->value_length, argv[3]);
            if (!task->value || task->value_length > MAX_FILE) {
                bool large = task->value != NULL;
                release(ctx, task);
                return large ? JS_ThrowRangeError(ctx, "text exceeds 4 MiB") : JS_EXCEPTION;
            }
        }
        if (sync) {
            perform(task);
            JSValue result = task->error
                ? JS_ThrowInternalError(ctx, "%s: I/O error %d", task->input, task->error)
                : task->data ? JS_NewStringLen(ctx, task->data, task->length) : JS_UNDEFINED;
            release(ctx, task);
            return result;
        }
        int err = pthread_create(&task->worker, NULL, perform, task);
        if (err) {
            release(ctx, task);
            return JS_ThrowInternalError(ctx, "cannot start worker (%d)", err);
        }
        ++app->io;
    }
    app->tasks[slot] = task;
    return JS_NewInt32(ctx, task->id);
}

static JSValue cancel(JSContext *ctx, JSValueConst self, int argc,
                      JSValueConst *argv, int dispose) {
    App *app = JS_GetContextOpaque(ctx);
    int32_t id;
    if (!integer(argv[0], &id))
        return JS_ThrowTypeError(ctx, "expected ID");
    bool found = false;
    if (dispose) {
        Peer **link = lookup(app, id);
        Peer *p = *link;
        if (!p)
            return JS_FALSE;
        *link = p->next;
        JS_FreeValue(ctx, p->receiver);
        free(p);
        found = true;
    }
    for (int i = 0; i < MAX_TASKS; ++i) {
        Task *task = app->tasks[i];
        if (!task || (dispose ? task->peer : task->id) != id)
            continue;
        if (!atomic_exchange(&task->cancelled, true))
            found = true;
        if (task->kind == TIMER) {
            app->tasks[i] = NULL;
            release(ctx, task);
        }
    }
    return JS_NewBool(ctx, found);
}

static JSValue app_exit(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    App *app = JS_GetContextOpaque(ctx);
    int32_t status = 0;
    if (argc && (!integer(argv[0], &status) || status > 255))
        return JS_ThrowRangeError(ctx, "expected exit status 0..255");
    if (!app->exiting) {
        app->exiting = true;
        app->status = status;
    }
    return JS_UNDEFINED;
}

enum { MAIN, PROCESS, WAIT };
static int pump(JSContext *ctx, App *app, JSValue entry, int mode);

static JSValue process_events(JSContext *ctx, JSValueConst self, int argc,
                              JSValueConst *argv, int mode) {
    App *app = JS_GetContextOpaque(ctx);
    int result = pump(ctx, app, JS_UNDEFINED, mode);
    return result < 0 ? JS_EXCEPTION : JS_NewBool(ctx, !app->exiting);
}

static const JSCFunctionListEntry methods[] = {
    JS_CFUNC_DEF("peer", 1, peer),
    JS_CFUNC_MAGIC_DEF("timer", 3, schedule, TIMER),
    JS_CFUNC_MAGIC_DEF("readText", 3, schedule, READ),
    JS_CFUNC_MAGIC_DEF("writeText", 4, schedule, WRITE),
    JS_CFUNC_MAGIC_DEF("loadPreferences", 3, schedule, LOAD),
    JS_CFUNC_MAGIC_DEF("savePreferences", 4, schedule, SAVE),
    JS_CFUNC_MAGIC_DEF("request", 3, schedule, REQUEST),
    JS_CFUNC_MAGIC_DEF("cancel", 1, cancel, 0),
    JS_CFUNC_MAGIC_DEF("dispose", 1, cancel, 1),
    JS_CFUNC_DEF("exit", 1, app_exit),
    JS_CFUNC_MAGIC_DEF("processEvents", 0, process_events, PROCESS),
    JS_CFUNC_MAGIC_DEF("_wait", 0, process_events, WAIT),
};

int qjs_app_dispatch(JSContext *ctx, int32_t id, JSValueConst callback,
                     int argc, JSValueConst *argv) {
    App *app = JS_GetContextOpaque(ctx);
    if (!app || app->exiting)
        return 0;
    Peer *p = *lookup(app, id);
    if (!p)
        return 0;
    /* The callback can dispose its own peer. */
    JSValue receiver = JS_DupValue(ctx, p->receiver);
    JSValue result = JS_Call(ctx, callback, receiver, argc, argv);
    JS_FreeValue(ctx, receiver);
    JS_FreeValue(ctx, result);
    return JS_IsException(result) ? -1 : 1;
}

static int deliver(JSContext *ctx, Task *task) {
    if (atomic_load(&task->cancelled))
        return 0;
    if (task->kind == TIMER)
        return qjs_app_dispatch(ctx, task->peer, task->callback, 0, NULL);
    JSValue args[] = {JS_NewInt32(ctx, task->error), JS_UNDEFINED};
    if (!task->error && task->data) {
        args[1] = JS_NewStringLen(ctx, task->data, task->length);
        if (JS_IsException(args[1]))
            return -1;
    }
    int result = qjs_app_dispatch(ctx, task->peer, task->callback, 2, args);
    JS_FreeValue(ctx, args[1]);
    return result;
}

/* Delay reporting until the job queue drains so a later catch in this
 * checkpoint can handle the rejection. Never exit from inside QuickJS. */
static void rejection(JSContext *ctx, JSValueConst promise, JSValueConst reason,
                      JS_BOOL handled, void *opaque) {
    App *app = opaque;
    if (!handled) {
        Rejection *r = malloc(sizeof(*r));
        if (!r) {
            app->lost_rejection = true;
            return;
        }
        *r = (Rejection){app->rejections, JS_DupValue(ctx, promise), JS_DupValue(ctx, reason),
                         app->debug ? JS_DupValue(ctx, app->debug->site) : JS_UNDEFINED};
        app->rejections = r;
        return;
    }
    for (Rejection **link = &app->rejections; *link; link = &(*link)->next) {
        Rejection *r = *link;
        if (JS_SameValue(ctx, r->promise, promise)) {
            *link = r->next;
            JS_FreeValue(ctx, r->promise);
            JS_FreeValue(ctx, r->reason);
            JS_FreeValue(ctx, r->site);
            free(r);
            return;
        }
    }
}

JSValueConst qjs_app_rejection_site(JSContext *ctx, JSValueConst promise) {
    App *app = JS_GetContextOpaque(ctx);
    for (Rejection *r = app ? app->rejections : NULL; r; r = r->next)
        if (JS_SameValue(ctx, r->promise, promise))
            return r->site;
    return JS_UNDEFINED;
}

static int unhandled(JSContext *ctx, App *app, JSValue reason, JSValueConst site) {
    if (app->debug && JS_IsFunction(ctx, app->debug->unhandled)) {
        // The callback can itself handle the promise and retire its record.
        JSValue args[] = {JS_DupValue(ctx, site), reason};
        JSValue result = JS_Call(ctx, app->debug->unhandled, JS_UNDEFINED, 2, args);
        JS_FreeValue(ctx, args[0]);
        if (JS_IsException(result))
            JS_FreeValue(ctx, JS_GetException(ctx));
        JS_FreeValue(ctx, result);
    }
    JS_Throw(ctx, reason);
    return -1;
}

static int pump(JSContext *ctx, App *app, JSValue entry, int mode) {
    JSRuntime *rt = JS_GetRuntime(ctx);
    for (;;) {
        for (int i = 0; !app->exiting && i < JOB_BATCH; ++i) {
            bool previous = app->debug && app->debug->job;
            if (app->debug)
                app->debug->job = true;
            int ran = JS_ExecutePendingJob(rt, NULL);
            if (app->debug)
                app->debug->job = previous;
            if (ran < 0)
                return -1;
            if (!ran)
                break;
        }
        if (mode == MAIN && JS_PromiseState(ctx, entry) == JS_PROMISE_REJECTED) {
            JSValue site = app->debug ? app->debug->site : JS_UNDEFINED;
            for (Rejection *r = app->rejections; r; r = r->next)
                if (JS_SameValue(ctx, r->promise, entry))
                    site = r->site;
            return unhandled(ctx, app, JS_PromiseResult(ctx, entry), site);
        }
        if (app->lost_rejection) {
            JS_ThrowOutOfMemory(ctx);
            return -1;
        }
        if (mode == MAIN && app->rejections && (!JS_IsJobPending(rt) || app->exiting)) {
            Rejection *r = app->rejections;
            return unhandled(ctx, app, JS_DupValue(ctx, r->reason), r->site);
        }
        if (app->exiting)
            return app->status;

        int windows = 0;
        if (app->hooks && app->hooks->poll) {
            windows = app->hooks->poll(ctx, app->hooks->opaque);
            if (windows < 0)
                return -1;
        }
        int64_t now = now_ms();
        if (now < 0) {
            JS_ThrowInternalError(ctx, "monotonic clock unavailable");
            return -1;
        }
        bool progressed = false, pending = false;
        int64_t sleep_ms = (windows || app->io) ? 4 : INT32_MAX;
        for (int i = 0; !app->exiting && i < MAX_TASKS; ++i) {
            Task *task = app->tasks[i];
            if (!task)
                continue;
            if (task->kind != TIMER) {
                if (!atomic_load_explicit(&task->done, memory_order_acquire)) {
                    pending = true;
                    continue;
                }
                pthread_join(task->worker, NULL);
                --app->io;
            } else if (task->deadline > now) {
                if (sleep_ms > task->deadline - now)
                    sleep_ms = task->deadline - now;
                pending = true;
                continue;
            }
            app->tasks[i] = NULL;
            int rc = deliver(ctx, task);
            release(ctx, task);
            if (rc < 0)
                return -1;
            progressed = true;
        }
        /* A nested turn returns to the caller for a fresh liveness check.
         * Only the outermost turn decides entry state and unhandled errors. */
        if (mode == PROCESS || (mode == WAIT &&
            (progressed || !windows || app->exiting || JS_IsJobPending(rt))))
            return 0;
        /* A final UI poll can reject a promise without queuing a job. */
        if (progressed || app->exiting || JS_IsJobPending(rt)
            || (mode == MAIN && app->rejections) || app->lost_rejection)
            continue;
        if (!windows && !pending) {
            if (JS_PromiseState(ctx, entry) != JS_PROMISE_PENDING)
                return 0;
            JS_ThrowTypeError(ctx, "pending module has no runnable jobs");
            return -1;
        }
        struct timespec delay = {sleep_ms / 1000, (sleep_ms % 1000) * 1000000};
        if (nanosleep(&delay, NULL) && errno != EINTR) {
            JS_ThrowInternalError(ctx, "application wait failed");
            return -1;
        }
        if (mode == WAIT)
            return 0;
    }
}

int qjs_app_run(JSContext *ctx, JSValue module, const QJSAppHooks *hooks) {
    return qjs_app_run_debug(ctx, module, hooks, NULL);
}

int qjs_app_run_debug(JSContext *ctx, JSValue module, const QJSAppHooks *hooks,
                      QJSAppDebug *debug) {
    App app = {.hooks = hooks, .debug = debug};
    JSRuntime *rt = JS_GetRuntime(ctx);
    JS_SetContextOpaque(ctx, &app);
    JS_SetHostPromiseRejectionTracker(rt, rejection, &app);
    JSValue global = JS_GetGlobalObject(ctx);
    JSValue api = JS_NewObject(ctx);
    int status = -1;
    if (JS_IsException(api)
        || JS_SetPropertyFunctionList(ctx, api, methods, sizeof(methods) / sizeof(*methods)) < 0) {
        JS_FreeValue(ctx, api);
        JS_FreeValue(ctx, module);
    } else if (JS_SetPropertyStr(ctx, global, "Application", api) < 0) {
        JS_FreeValue(ctx, module);
    } else {
        JSValue entry = JS_EvalFunction(ctx, module);
        if (!JS_IsException(entry))
            status = pump(ctx, &app, entry, MAIN);
        JS_FreeValue(ctx, entry);
    }
    JS_FreeValue(ctx, global);
    JS_SetHostPromiseRejectionTracker(rt, NULL, NULL);
    JS_SetContextOpaque(ctx, NULL);
    for (int i = 0; i < MAX_TASKS; ++i)
        if (app.tasks[i])
            atomic_store(&app.tasks[i]->cancelled, true);
    for (int i = 0; i < MAX_TASKS; ++i) {
        Task *task = app.tasks[i];
        if (task) {
            if (task->kind != TIMER)
                pthread_join(task->worker, NULL);
            release(ctx, task);
        }
    }
    while (app.peers) {
        Peer *p = app.peers;
        app.peers = p->next;
        JS_FreeValue(ctx, p->receiver);
        free(p);
    }
    while (app.rejections) {
        Rejection *r = app.rejections;
        app.rejections = r->next;
        JS_FreeValue(ctx, r->promise);
        JS_FreeValue(ctx, r->reason);
            JS_FreeValue(ctx, r->site);
        free(r);
    }
    return status;
}
