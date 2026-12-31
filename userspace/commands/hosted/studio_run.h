#ifndef GULTALL_STUDIO_RUN_H
#define GULTALL_STUDIO_RUN_H

#include "launch.h"
#include "qjs_app.h"
#include <fcntl.h>
#include <stdlib.h>
#include <string.h>
#include <pthread.h>

/* Exactly one outstanding build per IDE. The request completion publishes
 * its private package to the UI thread, which consumes it at most once. */
static char *pending_package;
static uint32_t pending_size;

/* A request worker exclusively owns the build process and both pipe ends.
 * Never enter QuickJS on this thread. Drain output even after the first
 * diagnostic or cancellation so the finite compiler process can exit. */
static int studio_build(void *opaque, const char *root, const atomic_bool *cancelled,
                        char **data, size_t *length) {
    free(pending_package);
    pending_package = NULL;
    bool debug = *root == '\034';
    if (debug) root++;
    if (atomic_load(cancelled)) return ECANCELED;
    int fd[2];
    if (pipe2(fd, O_CLOEXEC)) return errno;
    posix_spawn_file_actions_t actions;
    int error = posix_spawn_file_actions_init(&actions);
    if (!error) {
        error = posix_spawn_file_actions_addclose(&actions, fd[0]);
        if (!error) error = posix_spawn_file_actions_adddup2(&actions, fd[1], STDOUT_FILENO);
        if (!error) error = posix_spawn_file_actions_adddup2(&actions, fd[1], STDERR_FILENO);
        if (!error && fd[1] > STDERR_FILENO)
            error = posix_spawn_file_actions_addclose(&actions, fd[1]);
    } else {
        close(fd[0]);
        close(fd[1]);
        return error;
    }
    char *command[] = {"/bin/rad", debug ? "--studio-debug" : "--studio-build", (char *)root, NULL};
    pid_t pid;
    if (!error) error = posix_spawn(&pid, command[0], &actions, NULL, command, environ);
    posix_spawn_file_actions_destroy(&actions);
    close(fd[1]);
    if (error) {
        close(fd[0]);
        return error;
    }

    // Allow the 65 MiB executable plus JSON-escaped sources and assets.
    const size_t limit = 192 * 1024 * 1024;
    size_t capacity = 8192;
    *data = malloc(capacity);
    size_t used = 1;
    if (!*data) error = ENOMEM;
    char buffer[1024];
    for (;;) {
        ssize_t n = read(fd[0], buffer, sizeof(buffer));
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) error = errno;
        if (n <= 0) break;
        if (!error) {
            if (capacity-used < (size_t)n && capacity < limit) {
                capacity = capacity > limit/2 ? limit : capacity*2;
                char *next = realloc(*data, capacity);
                if (!next) { error = ENOMEM; continue; }
                *data = next;
            }
            size_t count = (size_t)n < capacity-used ? (size_t)n : capacity-used;
            if (count < (size_t)n) error = EFBIG;
            memcpy(*data + used, buffer, count);
            used += count;
        }
    }
    close(fd[0]);
    int status;
    while (waitpid(pid, &status, 0) < 0)
        if (errno != EINTR) return errno;
    if (error) return error;
    (*data)[0] = command_status(status) ? '-' : '+';
    if (!command_status(status)) {
        char *end = memchr(*data+1, '\n', used-1);
        if (!end || end+1 == *data+used) return EINVAL;
        pending_size = (*data+used)-(end+1);
        pending_package = malloc(pending_size);
        if (!pending_package) return ENOMEM;
        memcpy(pending_package, end+1, pending_size);
        used = end-*data;
    }
    *length = used;
    return 0;
}

/* Both directions are blocking. Only the I/O threads touch the pipes.
 * Stop terminates the owned child even while an evaluator or pipe stalls.
 * Reap only on the UI thread, after the threads have finished. */
static struct {
    pid_t pid;
    int input, output, console;
    pthread_t writer, reader, logger;
    pthread_mutex_t lock;
    pthread_cond_t ready;
    bool closing, eof, logged;
    char text[65536];
    size_t received, shown;
    char *package;
    uint32_t size;
    char commands[16][4097], events[512 * 1024];
    size_t head, count, used;
} target = {.lock = PTHREAD_MUTEX_INITIALIZER, .ready = PTHREAD_COND_INITIALIZER};

static bool studio_write(const void *bytes, size_t size) {
    const char *p = bytes;
    while (size) {
        ssize_t n = write(target.input, p, size);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return false;
        p += n;
        size -= n;
    }
    return true;
}

static void *studio_writer(void *unused) {
    bool ok = studio_write(&target.size, sizeof(target.size)) &&
              studio_write(target.package, target.size);
    free(target.package);
    while (ok) {
        char command[4097];
        pthread_mutex_lock(&target.lock);
        while (!target.closing && !target.count)
            pthread_cond_wait(&target.ready, &target.lock);
        if (target.closing) {
            pthread_mutex_unlock(&target.lock);
            break;
        }
        strcpy(command, target.commands[target.head]);
        target.head = (target.head+1)%16;
        target.count--;
        pthread_mutex_unlock(&target.lock);
        ok = studio_write(command, strlen(command)) && studio_write("\n", 1);
    }
    close(target.input);
    return NULL;
}

static void *studio_reader(void *unused) {
    char buffer[4096];
    for (;;) {
        ssize_t n = read(target.output, buffer, sizeof(buffer));
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) break;
        pthread_mutex_lock(&target.lock);
        while (!target.closing && sizeof(target.events)-target.used < (size_t)n)
            pthread_cond_wait(&target.ready, &target.lock);
        if (!target.closing) {
            memcpy(target.events+target.used, buffer, n);
            target.used += n;
        }
        pthread_mutex_unlock(&target.lock);
    }
    close(target.output);
    pthread_mutex_lock(&target.lock);
    target.eof = true;
    pthread_mutex_unlock(&target.lock);
    return NULL;
}

/* Never parse application stdout or stderr as debugger events. Continue
 * draining after the 64 KiB display budget so noisy children can exit. */
static void *studio_logger(void *unused) {
    char buffer[4096];
    for (;;) {
        ssize_t n = read(target.console, buffer, sizeof(buffer));
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) break;
        pthread_mutex_lock(&target.lock);
        size_t room = sizeof(target.text) - target.received;
        size_t take = (size_t)n < room ? (size_t)n : room;
        memcpy(target.text + target.received, buffer, take);
        target.received += take;
        pthread_mutex_unlock(&target.lock);
    }
    close(target.console);
    pthread_mutex_lock(&target.lock);
    target.logged = true;
    pthread_mutex_unlock(&target.lock);
    return NULL;
}

static int studio_finish(bool terminate) {
    if (!target.pid) return 0;
    if (terminate) gultall_process_terminate(target.pid);
    pthread_mutex_lock(&target.lock);
    target.closing = true;
    pthread_cond_broadcast(&target.ready);
    pthread_mutex_unlock(&target.lock);
    pthread_join(target.writer, NULL);
    pthread_join(target.reader, NULL);
    pthread_join(target.logger, NULL);
    int status = 0;
    while (waitpid(target.pid, &status, 0) < 0 && errno == EINTR) {}
    target.pid = 0;
    return command_status(status);
}

static JSValue studio_start(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    if (target.pid || !pending_package) return JS_ThrowInternalError(ctx, "No pending launch");
    const char *path = JS_ToCString(ctx, argv[0]);
    if (!path) return JS_EXCEPTION;
    bool debug = JS_ToBool(ctx, argv[1]);
    int in[2], out[2], log[2];
    int error = pipe2(in, O_CLOEXEC) ? errno : 0;
    if (!error && pipe2(out, O_CLOEXEC)) {
        error = errno;
        close(in[0]);
        close(in[1]);
    }
    if (!error && pipe2(log, O_CLOEXEC)) {
        error = errno;
        close(in[0]);
        close(in[1]);
        close(out[0]);
        close(out[1]);
    }
    if (error) goto done;
    posix_spawn_file_actions_t actions;
    error = posix_spawn_file_actions_init(&actions);
    if (!error) {
        // Keep sources above the child destinations even without stdio.
        int input = fcntl(in[0], F_DUPFD_CLOEXEC, 5);
        int output = fcntl(out[1], F_DUPFD_CLOEXEC, 5);
        int console = fcntl(log[1], F_DUPFD_CLOEXEC, 5);
        if (input < 0 || output < 0 || console < 0) error = errno;
        if (!error) error = posix_spawn_file_actions_adddup2(&actions, input, 3);
        if (!error) error = posix_spawn_file_actions_adddup2(&actions, output, 4);
        if (!error) error = posix_spawn_file_actions_adddup2(&actions, console, 1);
        if (!error) error = posix_spawn_file_actions_adddup2(&actions, console, 2);
        char *args[] = {"/bin/rad-runner", debug ? "--studio-debug" : "--studio-run", (char *)path, NULL};
        pid_t child;
        if (!error) error = posix_spawn(&child, args[0], &actions, NULL, args, environ);
        if (!error) target.pid = child;
        if (input >= 0) close(input);
        if (output >= 0) close(output);
        if (console >= 0) close(console);
        posix_spawn_file_actions_destroy(&actions);
    }
    close(in[0]);
    close(out[1]);
    close(log[1]);
    if (!error) {
        target.input = in[1];
        target.output = out[0];
        target.console = log[0];
        target.received = target.shown = 0;
        target.logged = false;
        target.package = pending_package;
        target.size = pending_size;
        target.closing = target.eof = false;
        target.head = target.count = target.used = 0;
        error = pthread_create(&target.reader, NULL, studio_reader, NULL);
        if (!error) {
            out[0] = -1;
            error = pthread_create(&target.logger, NULL, studio_logger, NULL);
        }
        if (!error) {
            log[0] = -1;
            error = pthread_create(&target.writer, NULL, studio_writer, NULL);
        }
        if (!error) pending_package = NULL;
        else {
            gultall_process_terminate(target.pid);
            if (out[0] < 0) pthread_join(target.reader, NULL);
            if (log[0] < 0) pthread_join(target.logger, NULL);
            int status;
            while (waitpid(target.pid, &status, 0) < 0 && errno == EINTR) {}
            target.pid = 0;
        }
    }
    if (error) {
        close(in[1]);
        if (out[0] >= 0) close(out[0]);
        if (log[0] >= 0) close(log[0]);
    }
done:
    JS_FreeCString(ctx, path);
    if (error) return JS_ThrowInternalError(ctx, "Launch failed (%d)", error);
    return JS_NewInt32(ctx, target.pid);
}

static JSValue studio_send(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    size_t size;
    const char *line = JS_ToCStringLen(ctx, &size, argv[0]);
    if (!line) return JS_EXCEPTION;
    pthread_mutex_lock(&target.lock);
    bool ok = target.pid && !target.eof && size <= 4096 && target.count < 16;
    if (ok) {
        strcpy(target.commands[(target.head+target.count++)%16], line);
        pthread_cond_broadcast(&target.ready);
    }
    pthread_mutex_unlock(&target.lock);
    JS_FreeCString(ctx, line);
    if (!ok) return JS_ThrowRangeError(ctx, "Debugger busy or command exceeds 4096 bytes");
    return JS_UNDEFINED;
}

static JSValue studio_console(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    pthread_mutex_lock(&target.lock);
    size_t end = target.received;
    if (!target.logged && end < sizeof(target.text))
        while (end > target.shown && target.text[end-1] != '\n') end--;
    JSValue result = end > target.shown ?
        JS_NewStringLen(ctx, target.text + target.shown, end - target.shown) : JS_NULL;
    target.shown = end;
    pthread_mutex_unlock(&target.lock);
    return result;
}

static JSValue studio_poll(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    if (!target.pid) return JS_NULL;
    pthread_mutex_lock(&target.lock);
    size_t n = target.used;
    while (n && target.events[n-1] != '\n') n--;
    if (!n && (target.eof || target.used > sizeof(target.events)-4096)) n = target.used;
    bool done = target.eof && !n && target.logged && target.shown == target.received;
    JSValue result = JS_NULL;
    if (n) {
        result = JS_NewStringLen(ctx, target.events, n);
        target.used -= n;
        memmove(target.events, target.events+n, target.used);
        pthread_cond_broadcast(&target.ready);
    }
    pthread_mutex_unlock(&target.lock);
    return done ? JS_NewInt32(ctx, studio_finish(false)) : result;
}

static JSValue studio_stop(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    studio_finish(true);
    return JS_UNDEFINED;
}

static int install_studio_run(JSContext *ctx) {
    static const JSCFunctionListEntry methods[] = {
        JS_CFUNC_DEF("start", 2, studio_start),
        JS_CFUNC_DEF("console", 0, studio_console),
        JS_CFUNC_DEF("poll", 0, studio_poll),
        JS_CFUNC_DEF("send", 1, studio_send),
        JS_CFUNC_DEF("stop", 0, studio_stop),
    };
    JSValue api = JS_NewObject(ctx);
    if (JS_IsException(api) ||
        JS_SetPropertyFunctionList(ctx, api, methods, sizeof(methods)/sizeof(*methods)) < 0) {
        JS_FreeValue(ctx, api);
        return -1;
    }
    JSValue global = JS_GetGlobalObject(ctx);
    int rc = JS_SetPropertyStr(ctx, global, "StudioRun", api);
    JS_FreeValue(ctx, global);
    return rc;
}

#endif
