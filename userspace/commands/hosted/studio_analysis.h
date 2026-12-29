#ifndef GULTALL_STUDIO_ANALYSIS_H
#define GULTALL_STUDIO_ANALYSIS_H

#include <fcntl.h>

/* One language service per App Studio instance. Its descriptors never enter
 * an application or a rad build. Worker threads exchange JSON lines and
 * never touch the UI runtime. qjs_app_run joins all workers before teardown. */
struct analysis_host {
    atomic_bool busy;
    pid_t child;
    int input, output;
};

static void analysis_close(struct analysis_host *host) {
    if (!host->child) return;
    close(host->input);
    close(host->output);
    int status;
    while (waitpid(host->child, &status, 0) < 0 && errno == EINTR) {}
    host->child = 0;
}

static int analysis_open(struct analysis_host *host) {
    int in[2], out[2];
    if (pipe2(in, O_CLOEXEC)) return errno;
    if (pipe2(out, O_CLOEXEC)) {
        int e = errno;
        close(in[0]);
        close(in[1]);
        return e;
    }
    posix_spawn_file_actions_t actions;
    int error = posix_spawn_file_actions_init(&actions);
    if (!error) {
        error = posix_spawn_file_actions_adddup2(&actions, in[0], STDIN_FILENO);
        if (!error) error = posix_spawn_file_actions_adddup2(&actions, out[1], STDOUT_FILENO);
        char *args[] = {"/bin/qjs", "-m", "/usr/share/typescript/studio.mjs", NULL};
        pid_t pid;
        if (!error) error = posix_spawn(&pid, args[0], &actions, NULL, args, environ);
        if (!error) {
            host->child = pid;
            host->input = in[1];
            host->output = out[0];
        }
        posix_spawn_file_actions_destroy(&actions);
    }
    close(in[0]);
    close(out[1]);
    if (error) {
        close(in[1]);
        close(out[0]);
    }
    return error;
}

static int analysis_line(struct analysis_host *host, const char *line,
                         const atomic_bool *cancelled, char **data, size_t *length) {
    // Allow a full 4 MiB editor buffer even with worst-case JSON escaping.
    size_t size = strlen(line);
    if (!size || size > 24 * 1024 * 1024 || line[size-1] != '\n' ||
        memchr(line, '\n', size-1)) return EINVAL;
    if (!host->child) {
        int e = analysis_open(host);
        if (e) return e;
    }
    while (size) {
        if (atomic_load(cancelled)) return ECANCELED;
        ssize_t n = write(host->input, line, size);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return n ? errno : EPIPE;
        line += n;
        size -= n;
    }
    // Return only locations, labels and short completion text to the IDE.
    size_t cap = 4096;
    char *buffer = malloc(cap);
    if (!buffer) return ENOMEM;
    int error = ECANCELED;
    while (!atomic_load(cancelled)) {
        if (size == cap) {
            if (cap >= 1024 * 1024) { error = EFBIG; break; }
            cap *= 2;
            char *next = realloc(buffer, cap);
            if (!next) { error = ENOMEM; break; }
            buffer = next;
        }
        ssize_t n = read(host->output, buffer+size, cap-size);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) { error = n ? errno : EPIPE; break; }
        size += n;
        if (buffer[size-1] == '\n') {
            *data = buffer;
            *length = size-1;
            return 0;
        }
    }
    free(buffer);
    return error;
}

static int studio_request(void *opaque, const char *input, const atomic_bool *cancelled,
                          char **data, size_t *length) {
    if (input[0] == '\035') return preview_request(input+1, cancelled, data, length);
    if (input[0] != '\036') return studio_build(opaque, input, cancelled, data, length);
    struct analysis_host *host = opaque;
    if (atomic_exchange(&host->busy, true)) return EBUSY;
    int error = analysis_line(host, input+1, cancelled, data, length);
    if (error) analysis_close(host);
    atomic_store(&host->busy, false);
    return error;
}

#endif
