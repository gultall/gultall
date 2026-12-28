/* Script the public runner protocol from another guest process. */
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

#define check(test) do { if (!(test)) { fprintf(stderr, "debug client line %d: %s\n", \
    __LINE__, #test); exit(1); } } while (0)
static int commands, events;
static pid_t child;
static int sequence;

static void send_line(const char *line) {
    check(write(commands, line, strlen(line)) == (ssize_t)strlen(line));
    check(write(commands, "\n", 1) == 1);
}

static void expect(const char *a, const char *b) {
    char line[1024];
    for (size_t i = 0;; ++i) {
        check(i < sizeof(line));
        check(read(events, line + i, 1) == 1);
        if (line[i] == '\n') {
            line[i] = 0;
            break;
        }
    }
    puts(line);
    fflush(stdout);
    check(strstr(line, a) && strstr(line, b));
}

static void stopped(const char *reason, int line) {
    char where[64];
    snprintf(where, sizeof(where), "\"line\":%d,", line);
    expect(reason, where);
    sequence++;
}

static void launch(char *scenario) {
    int in[2], out[2];
    check(!pipe(in) && !pipe(out));
    posix_spawn_file_actions_t actions;
    check(!posix_spawn_file_actions_init(&actions));
    check(!posix_spawn_file_actions_addclose(&actions, in[1]));
    check(!posix_spawn_file_actions_addclose(&actions, out[0]));
    check(!posix_spawn_file_actions_adddup2(&actions, in[0], 3));
    check(!posix_spawn_file_actions_adddup2(&actions, out[1], 4));
    if (out[1] != 4) check(!posix_spawn_file_actions_addclose(&actions, out[1]));
    char *args[] = {"/bin/qjs", "--debug", "session.js", scenario, NULL};
    char *env[] = {"PATH=/bin", NULL};
    check(!posix_spawn(&child, args[0], &actions, NULL, args, env));
    posix_spawn_file_actions_destroy(&actions);
    close(in[0]);
    close(out[1]);
    commands = in[1];
    events = out[0];
    expect("stopped", "entry");
    sequence = 1;
}

static void finish(int status) {
    int result;
    check(waitpid(child, &result, 0) == child);
    close(events);
    if (commands >= 0) close(commands);
    check(WIFEXITED(result) && WEXITSTATUS(result) == status);
}

static void command(const char *op, const char *expression) {
    char line[512];
    snprintf(line, sizeof(line), "{\"op\":\"%s\",\"stop\":%d,\"expression\":\"%s\"}",
             op, sequence, expression);
    send_line(line);
}

static void breakpoint(int number) {
    char line[128];
    snprintf(line, sizeof(line), "{\"op\":\"break\",\"path\":\"session.ts\",\"line\":%d}", number);
    send_line(line);
    expect("break", "session.ts");
}

int main(void) {
    launch("sync");
    breakpoint(10);
    command("continue", "");
    stopped("breakpoint", 10);
    command("eval", "event.form === this && count === 1 && this.double(count) === 2");
    expect("result", "true");
    command("eval", "count +");
    expect("error", "SyntaxError");
    send_line("{\"op\":\"eval\",\"stop\":1,\"expression\":\"count = 9\"}");
    expect("error", "current stop");
    command("eval", "count = 5");
    expect("result", "\"5\"");
    command("into", "");
    stopped("into", 15);
    command("over", "");
    stopped("over", 16);
    command("out", "");
    stopped("out", 11);
    command("eval", "count");
    expect("result", "\"10\"");
    breakpoint(21);
    send_line("{\"op\":\"break\",\"path\":\"session.ts\",\"line\":999}");
    expect("unmapped", "999");
    command("continue", "");
    expect("output", "value 10");
    stopped("breakpoint", 21);
    send_line("{\"op\":\"clear\",\"path\":\"session.ts\",\"line\":21}");
    expect("clear", "21");
    command("over", "");
    stopped("over", 22);
    command("eval", "n");
    expect("result", "\"2\"");
    command("continue", "");
    expect("output", "2");
    expect("output", "cleaned");
    expect("output", "caught");
    stopped("exception", 31);
    command("eval", "detail");
    expect("result", "original");
    command("continue", "");
    expect("output", "cleaned");
    finish(1);

    launch("async");
    breakpoint(40);
    command("continue", "");
    stopped("breakpoint", 40);
    send_line("{\"op\":\"clear\",\"path\":\"session.ts\",\"line\":40}");
    expect("clear", "40");
    command("over", "");
    expect("output", "interleaved");
    stopped("over", 41);
    command("eval", "crash");
    expect("result", "false");
    command("continue", "");
    expect("output", "suspended:resumed");
    stopped("rejection", 42);
    command("eval", "label");
    expect("result", "suspended:resumed");
    command("continue", "");
    finish(1);

    launch("native");
    command("continue", "");
    stopped("exception", 61);
    command("eval", "local");
    expect("result", "\"1\"");
    command("continue", "");
    finish(1);

    launch("promise");
    command("continue", "");
    expect("output", "caught");
    stopped("rejection", 68);
    command("eval", "local");
    expect("result", "42");
    command("continue", "");
    finish(1);

    launch("propagation");
    command("continue", "");
    expect("output", "handled");
    expect("output", "injected");
    stopped("exception", 93);
    command("continue", "");
    stopped("exception", 96);
    command("continue", "");
    finish(1);

    launch("forward");
    command("continue", "");
    expect("output", "done");
    expect("output", "handled");
    stopped("rejection", 100);
    command("eval", "originalScope");
    expect("result", "91");
    command("continue", "");
    finish(1);

    launch("handled");
    command("continue", "");
    expect("output", "first");
    expect("output", "second");
    finish(0);

    launch("pending");
    command("continue", "");
    stopped("rejection", 115);
    command("eval", "local");
    expect("result", "forwarding");
    command("continue", "");
    finish(1);

    launch("replace");
    command("continue", "");
    stopped("exception", 120);
    command("continue", "");
    stopped("exception", 121);
    command("continue", "");
    finish(1);

    launch("pause");
    command("continue", "");
    expect("output", "ticking");
    send_line("{\"op\":\"pause\"}");
    expect("stopped", "pause");
    sequence++;
    command("eval", "print('evaluating'); while (true) {}");
    expect("output", "evaluating");
    send_line("stop");
    finish(130);

    launch("runaway");
    command("continue", "");
    expect("output", "running");
    send_line("stop");
    finish(130);

    launch("sync");
    close(commands);
    commands = -1;
    finish(130);
    puts("Debugger PASS");
    return 0;
}
