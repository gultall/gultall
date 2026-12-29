#ifndef GULTALL_STUDIO_PREVIEW_H
#define GULTALL_STUDIO_PREVIEW_H

#include <time.h>
#include <pthread.h>

/* One disposable process per explicit preview. Only JSON and a standalone
 * function cross the pipe. No libc JS bindings, module loader, UI or project
 * directory is installed here. Keep a second deadline in the parent for
 * non-interruptible native calls and crashes. */
enum { preview_input = 128 * 1024, preview_output = 32 * 1024 };

static int64_t preview_time(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now)) return -1;
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}

static int expired(JSRuntime *rt, void *opaque) {
    int64_t now = preview_time();
    return now < 0 || now >= *(int64_t *)opaque;
}

static int preview_child(void) {
    char *line = malloc(preview_input + 1);
    if (!line) return 1;
    size_t used = 0;
    while (used < preview_input) {
        ssize_t n = read(0, line + used, preview_input - used);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) return 1;
        if (!n) break;
        used += n;
    }
    line[used] = 0;
    JSRuntime *rt = JS_NewRuntime();
    if (!rt) return 1;
    JS_SetMemoryLimit(rt, 16 * 1024 * 1024);
    JS_SetMaxStackSize(rt, 512 * 1024);
    int64_t until = preview_time() + 250;
    JS_SetInterruptHandler(rt, expired, &until);
    JSContext *ctx = JS_NewContext(rt);
    if (!ctx) return 1;
    JSValue input = JS_ParseJSON(ctx, line, used, "preview");
    if (JS_IsException(input)) return 1;
    JSValue source = JS_GetPropertyStr(ctx, input, "script");
    JSValue model = JS_GetPropertyStr(ctx, input, "model");
    if (!JS_IsString(source) || !JS_IsObject(model)) return 1;
    size_t size;
    const char *code = JS_ToCStringLen(ctx, &size, source);
    if (!code) return 1;
    JSValue fun = JS_Eval(ctx, code, size, "render", JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_STRICT);
    if (!JS_IsFunction(ctx, fun)) return 1;
    JSValue result = JS_Call(ctx, fun, JS_UNDEFINED, 1, &model);
    if (JS_IsException(result)) return 1;
    JSValue json = JS_JSONStringify(ctx, result, JS_UNDEFINED, JS_UNDEFINED);
    if (!JS_IsString(json)) return 1;
    const char *bytes = JS_ToCStringLen(ctx, &size, json);
    if (!bytes || size > preview_output) return 1;
    while (size) {
        ssize_t n = write(1, bytes, size);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return 1;
        size -= n;
        bytes += n;
    }
    /* The one-shot process exits directly. Do not pump user jobs on exit. */
    return 0;
}

/* Gultall pipes currently support blocking I/O. Bound both directions
 * by retiring this private child on cancellation or deadline. Join the
 * watchdog before reaping, so its PID cannot be confused with another job. */
struct preview_watch {
    pid_t child;
    const atomic_bool *cancelled;
    atomic_bool done;
    int error;
};

static void *watch_preview(void *opaque) {
    struct preview_watch *watch = opaque;
    int64_t until = preview_time() + 2000;
    while (!atomic_load(&watch->done)) {
        if (atomic_load(watch->cancelled) || expired(NULL, &until)) {
            watch->error = atomic_load(watch->cancelled) ? ECANCELED : ETIMEDOUT;
            gultall_process_terminate(watch->child);
            break;
        }
        struct timespec delay = {0, 10000000};
        nanosleep(&delay, NULL);
    }
    return NULL;
}

static int preview_request(const char *input, const atomic_bool *cancelled,
                           char **data, size_t *length) {
    size_t size = strlen(input);
    if (!size || size >= preview_input) return EFBIG;
    int in[2], out[2];
    if (pipe2(in, O_CLOEXEC)) return errno;
    if (pipe2(out, O_CLOEXEC)) {
        int error = errno;
        close(in[0]);
        close(in[1]);
        return error;
    }
    pid_t pid;
    posix_spawn_file_actions_t actions;
    int error = posix_spawn_file_actions_init(&actions);
    if (!error) {
        error = posix_spawn_file_actions_adddup2(&actions, in[0], STDIN_FILENO);
        if (!error) error = posix_spawn_file_actions_adddup2(&actions, out[1], STDOUT_FILENO);
        char *args[] = {"/bin/app-studio", "--design-host", NULL};
        if (!error) error = posix_spawn(&pid, args[0], &actions, NULL, args, environ);
        posix_spawn_file_actions_destroy(&actions);
    }
    close(in[0]);
    close(out[1]);
    if (error) goto done;
    struct preview_watch watch = {.child = pid, .cancelled = cancelled};
    pthread_t guard;
    error = pthread_create(&guard, NULL, watch_preview, &watch);
    char *buffer = NULL;
    size_t used = 0;
    if (!error) {
        buffer = malloc(preview_output + 1);
        if (!buffer) error = ENOMEM;
        while (!error && size) {
            ssize_t n = write(in[1], input, size);
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) { error = n ? errno : EIO; break; }
            input += n;
            size -= n;
        }
        close(in[1]);
        in[1] = -1;
        while (!error) {
            ssize_t n = read(out[0], buffer + used, preview_output + 1 - used);
            if (n < 0 && errno == EINTR) continue;
            if (n < 0) error = errno;
            if (n <= 0) break;
            if ((used += n) > preview_output) error = EFBIG;
        }
        atomic_store(&watch.done, true);
        pthread_join(guard, NULL);
        if (watch.error) error = watch.error;
    }
    if (error) gultall_process_terminate(pid);
    int status;
    pid_t rc;
    do rc = waitpid(pid, &status, 0); while (rc < 0 && errno == EINTR);
    if (!error && (rc < 0 || command_status(status) || !used)) error = EIO;
    if (error) free(buffer);
    else { *data = buffer; *length = used; }
done:
    if (in[1] >= 0) close(in[1]);
    close(out[0]);
    return error;
}

#endif
