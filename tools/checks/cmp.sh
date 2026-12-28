#!/usr/bin/env bash
set -euo pipefail
#!/usr/bin/env bash
set -euo pipefail
test_dir=$(mktemp -d /tmp/gultall-cmp.XXXXXX)
trap 'rm -rf "$test_dir"' EXIT
clang -DGULTALL_SYSCALL_TEST -Dpayload_main=utility_main -g -fsanitize=address,undefined -Wall -Wextra -Werror -c userspace/commands/cmp.c -o "$test_dir/cmp.o"
clang -DGULTALL_SYSCALL_TEST -g -fsanitize=address,undefined -Wall -Wextra -Werror tools/tests/native/cmp_unit.c "$test_dir/cmp.o" -o "$test_dir/cmp_unit"
for case in 0 1 2 3 4 5 6 7 8 9 10 11; do ASAN_OPTIONS=detect_leaks=0 "$test_dir/cmp_unit" "$case"; done
