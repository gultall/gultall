#ifndef GULTALL_STUDIO_RUN_H
#define GULTALL_STUDIO_RUN_H

#include "launch.h"
#include "qjs_app.h"
#include <fcntl.h>
#include <stdlib.h>
#include <string.h>

/* A request worker exclusively owns the build process and both pipe ends.
 * Never enter QuickJS on this thread. Drain output even after the first
 * diagnostic or cancellation so the finite compiler process can exit. */
static int studio_build(void *opaque, const char *root, const atomic_bool *cancelled,
                        char **data, size_t *length) {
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
    char *command[] = {"/bin/rad", "--studio-build", (char *)root, NULL};
    pid_t pid;
    if (!error) error = posix_spawn(&pid, command[0], &actions, NULL, command, environ);
    posix_spawn_file_actions_destroy(&actions);
    close(fd[1]);
    if (error) {
        close(fd[0]);
        return error;
    }

    /* Same 1 MiB ceiling as the editor analysis worker, plus status.
     * Continue draining oversized replies so rad cannot block on its pipe. */
    const size_t capacity = 1 + 1024 * 1024;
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
    *length = used;
    return 0;
}

static JSValue studio_start(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    size_t length;
    const char *path = JS_ToCStringLen(ctx, &length, argv[0]);
    if (!path) return JS_EXCEPTION;
    char *command[] = {(char *)path, NULL};
    pid_t pid;
    int error = memchr(path, 0, length) ? EINVAL :
        posix_spawn(&pid, path, NULL, NULL, command, environ);
    JS_FreeCString(ctx, path);
    if (error) return JS_ThrowInternalError(ctx, "Launch failed (%d)", error);
    return JS_NewInt32(ctx, pid);
}

static JSValue studio_poll(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    int32_t pid;
    if (JS_ToInt32(ctx, &pid, argv[0])) return JS_EXCEPTION;
    if (pid < 1) return JS_ThrowRangeError(ctx, "invalid child");
    int status;
    pid_t rc = waitpid(pid, &status, WNOHANG);
    if (rc < 0) return JS_ThrowInternalError(ctx, "Wait failed (%d)", errno);
    return rc ? JS_NewInt32(ctx, command_status(status)) : JS_NULL;
}

static int install_studio_run(JSContext *ctx) {
    static const JSCFunctionListEntry methods[] = {
        JS_CFUNC_DEF("start", 1, studio_start),
        JS_CFUNC_DEF("poll", 1, studio_poll),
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
