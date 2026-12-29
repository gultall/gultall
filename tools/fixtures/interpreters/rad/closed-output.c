/* Match launching a graphical project from App Studio without a terminal. */
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

static int check(posix_spawn_file_actions_t *actions, char *arg, int expected) {
    char *argv[] = {"build/My Blank", arg, NULL};
    pid_t pid;
    int status;
    return !posix_spawn(&pid, argv[0], actions, NULL, argv, environ)
        && waitpid(pid, &status, 0) == pid && WIFEXITED(status)
        && WEXITSTATUS(status) == expected;
}

int main(void) {
    posix_spawn_file_actions_t actions;
    if (posix_spawn_file_actions_init(&actions))
        return 1;
    int ok = !posix_spawn_file_actions_addclose(&actions, STDOUT_FILENO)
        && check(&actions, "silent", 23) && check(&actions, "print", 1);
    posix_spawn_file_actions_destroy(&actions);
    return !ok;
}
